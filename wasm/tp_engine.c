/*
 * Trivial Pursuit: Digital Choice (2008) — Clean-Room WebAssembly Engine
 *
 * Implements the hardware-exact Sitronix 6502 2 MB NOR flash image builder
 * and USB Mass Storage Bulk-Only (BBB) packet encoder/decoder reverse-engineered
 * from TPCDesktop.exe.
 *
 * Build:
 *   clang --target=wasm32 -O2 -nostdlib \
 *     -Wl,--no-entry -Wl,--export-all -Wl,--initial-memory=4194304 \
 *     -o tp_engine.wasm wasm/tp_engine.c
 */

#include <stdint.h>

/* --- Flash Geometry (verified from TPCDesktop.exe VA 0x4a4ae0) --- */
#define FLASH_SIZE          0x200000u /* 2,097,152 bytes (35 sectors, 0..34) */
#define SEC_COUNT           35u
#define SEC1_OFFSET         0x004000u /* 8 KB: question usage bitmasks */
#define SEC7_OFFSET         0x040000u /* 64 KB: strings, menu tree, 96-cat ptrs */
#define SEC7_PRESERVE_START 0x04221eu /* Instant Play region inside Sector 7 */
#define QA_START_OFFSET     0x083d18u /* Start of custom/downloaded Q&A blocks */
#define SEC34_OFFSET        0x1f0000u /* Final 64 KB sector (tail magic A5 5A 54 50) */
#define FLASH_PTR_BASE      0x400000u /* 24-bit flash base OR'd with 0x400000 */

#define MAX_LNG_LINES       28u
#define MAX_MASTERS         6u
#define MAX_SUBS_PER_MASTER 16u
#define MAX_MICROS          96u
#define MAX_QS_PER_MICRO    50u
#define MAX_FAVS            16u
#define MAX_MICROS_PER_FAV  6u
#define MAX_STR_LEN         64u

#define DELIM_GS            0x1du
#define LINEBREAK_US        0x1fu

static const uint32_t SECTOR_SIZES[SEC_COUNT] = {
  0x004000u, /* 0:  16 KB */
  0x002000u, /* 1:   8 KB */
  0x002000u, /* 2:   8 KB (Device ID 6000h-7FFFh) */
  0x008000u, /* 3:  32 KB */
  0x010000u, 0x010000u, 0x010000u, 0x010000u, /* 4..7 */
  0x010000u, 0x010000u, 0x010000u, 0x010000u, /* 8..11 */
  0x010000u, 0x010000u, 0x010000u, 0x010000u, /* 12..15 */
  0x010000u, 0x010000u, 0x010000u, 0x010000u, /* 16..19 */
  0x010000u, 0x010000u, 0x010000u, 0x010000u, /* 20..23 */
  0x010000u, 0x010000u, 0x010000u, 0x010000u, /* 24..27 */
  0x010000u, 0x010000u, 0x010000u, 0x010000u, /* 28..31 */
  0x010000u, 0x010000u, 0x010000u             /* 32..34 */
};

/* Static buffers in WASM linear memory */
static uint8_t  g_flash[FLASH_SIZE];
static uint8_t  g_scratch[8192];
static uint8_t  g_cbw[32];
static uint8_t  g_cmd_sector[512];

/* Builder state */
static uint8_t  g_lng_lines[MAX_LNG_LINES][MAX_STR_LEN];
static uint8_t  g_master_names[MAX_MASTERS][MAX_STR_LEN];
static uint8_t  g_master_colors[MAX_MASTERS];

static uint8_t  g_sub_names[MAX_MASTERS][MAX_SUBS_PER_MASTER][MAX_STR_LEN];
static uint32_t g_sub_counts[MAX_MASTERS];

static uint8_t  g_micro_names[MAX_MICROS][MAX_STR_LEN];
static uint32_t g_micro_master[MAX_MICROS];
static uint32_t g_micro_sub[MAX_MICROS];
static uint32_t g_micro_count = 0;

static uint8_t  g_fav_names[MAX_FAVS][MAX_STR_LEN];
static uint32_t g_fav_micros[MAX_FAVS][MAX_MICROS_PER_FAV];
static uint32_t g_fav_micro_counts[MAX_FAVS];
static uint32_t g_fav_count = 0;

static uint32_t g_qa_cursor = QA_START_OFFSET;
static uint32_t g_cur_micro_idx = 0;
static uint32_t g_cur_micro_base = 0;
static uint32_t g_cur_micro_qcount = 0;
static uint8_t  g_cur_q_ptrs[MAX_QS_PER_MICRO * 3u];
static uint8_t  g_micro_ptrs[MAX_MICROS * 3u];

/* --- Minimal libc replacements --- */
static void mem_fill(uint8_t *dst, uint8_t val, uint32_t n) {
  for (uint32_t i = 0; i < n; i++) dst[i] = val;
}

static void mem_copy(uint8_t *dst, const uint8_t *src, uint32_t n) {
  for (uint32_t i = 0; i < n; i++) dst[i] = src[i];
}

static uint32_t cstr_len(const uint8_t *s) {
  uint32_t n = 0;
  while (s[n] != 0) n++;
  return n;
}

static int cstr_eq(const uint8_t *a, const uint8_t *b) {
  uint32_t i = 0;
  while (a[i] && b[i]) {
    if (a[i] != b[i]) return 0;
    i++;
  }
  return a[i] == b[i];
}

static void copy_sanitized_str(uint8_t *dst, const uint8_t *src, uint32_t len, uint32_t max_len, int convert_caret) {
  uint32_t out = 0;
  for (uint32_t i = 0; i < len && out + 1 < max_len; i++) {
    uint8_t c = src[i];
    if (c == '\r' || c == '\n' || c == 0) continue;
    if (c == DELIM_GS) c = ' ';
    if (convert_caret && c == '^') c = LINEBREAK_US;
    dst[out++] = c;
  }
  dst[out] = 0;
}

static void write_u16_le(uint8_t *p, uint16_t v) {
  p[0] = (uint8_t)(v & 0xffu);
  p[1] = (uint8_t)((v >> 8) & 0xffu);
}

static void write_u32_le(uint8_t *p, uint32_t v) {
  p[0] = (uint8_t)(v & 0xffu);
  p[1] = (uint8_t)((v >> 8) & 0xffu);
  p[2] = (uint8_t)((v >> 16) & 0xffu);
  p[3] = (uint8_t)((v >> 24) & 0xffu);
}

static void write_u32_be(uint8_t *p, uint32_t v) {
  p[0] = (uint8_t)((v >> 24) & 0xffu);
  p[1] = (uint8_t)((v >> 16) & 0xffu);
  p[2] = (uint8_t)((v >> 8) & 0xffu);
  p[3] = (uint8_t)(v & 0xffu);
}

static void write_ptr24(uint8_t *p, uint32_t flash_off) {
  p[0] = (uint8_t)(flash_off & 0xffu);
  p[1] = (uint8_t)((flash_off >> 8) & 0xffu);
  p[2] = (uint8_t)(((flash_off >> 16) & 0x3fu) | 0x40u);
}

/* --- Exported Buffer Accessors --- */
uint32_t get_flash_ptr(void)      { return (uint32_t)(uintptr_t)g_flash; }
uint32_t get_flash_size(void)     { return FLASH_SIZE; }
uint32_t get_scratch_ptr(void)    { return (uint32_t)(uintptr_t)g_scratch; }
uint32_t get_cbw_ptr(void)        { return (uint32_t)(uintptr_t)g_cbw; }
uint32_t get_cmd_sector_ptr(void) { return (uint32_t)(uintptr_t)g_cmd_sector; }

uint32_t get_sector_count(void) { return SEC_COUNT; }

uint32_t get_sector_size(uint32_t sec) {
  if (sec >= SEC_COUNT) return 0;
  return SECTOR_SIZES[sec];
}

uint32_t get_sector_offset(uint32_t sec) {
  if (sec >= SEC_COUNT) return 0;
  uint32_t off = 0;
  for (uint32_t i = 0; i < sec; i++) off += SECTOR_SIZES[i];
  return off;
}

/* --- USB Mass Storage Bulk-Only (BBB) & Sitronix Protocol Helpers --- */
uint32_t build_cbw_tur(uint32_t tag) {
  mem_fill(g_cbw, 0, 31);
  write_u32_le(&g_cbw[0], 0x43425355u); /* "USBC" */
  write_u32_le(&g_cbw[4], tag);
  write_u32_le(&g_cbw[8], 0);
  g_cbw[12] = 0x00;
  g_cbw[13] = 0x00;
  g_cbw[14] = 6;
  g_cbw[15] = 0x00; /* TEST UNIT READY */
  return 31;
}

uint32_t build_cbw_inquiry(uint32_t tag) {
  mem_fill(g_cbw, 0, 31);
  write_u32_le(&g_cbw[0], 0x43425355u);
  write_u32_le(&g_cbw[4], tag);
  write_u32_le(&g_cbw[8], 36);
  g_cbw[12] = 0x80; /* Data-In */
  g_cbw[13] = 0x00;
  g_cbw[14] = 6;
  g_cbw[15] = 0x12; /* INQUIRY */
  g_cbw[19] = 36;
  return 31;
}

uint32_t build_cbw_read10(uint32_t tag, uint32_t lba, uint32_t sector_count) {
  mem_fill(g_cbw, 0, 31);
  write_u32_le(&g_cbw[0], 0x43425355u);
  write_u32_le(&g_cbw[4], tag);
  write_u32_le(&g_cbw[8], sector_count * 512u);
  g_cbw[12] = 0x80; /* Data-In */
  g_cbw[13] = 0x00;
  g_cbw[14] = 10;
  g_cbw[15] = 0x28; /* READ(10) */
  write_u32_be(&g_cbw[17], lba);
  g_cbw[22] = (uint8_t)((sector_count >> 8) & 0xffu);
  g_cbw[23] = (uint8_t)(sector_count & 0xffu);
  return 31;
}

uint32_t build_cbw_write10(uint32_t tag, uint32_t lba, uint32_t sector_count) {
  mem_fill(g_cbw, 0, 31);
  write_u32_le(&g_cbw[0], 0x43425355u);
  write_u32_le(&g_cbw[4], tag);
  write_u32_le(&g_cbw[8], sector_count * 512u);
  g_cbw[12] = 0x00; /* Data-Out */
  g_cbw[13] = 0x00;
  g_cbw[14] = 10;
  g_cbw[15] = 0x2a; /* WRITE(10) */
  write_u32_be(&g_cbw[17], lba);
  g_cbw[22] = (uint8_t)((sector_count >> 8) & 0xffu);
  g_cbw[23] = (uint8_t)(sector_count & 0xffu);
  return 31;
}

/* Exact match to TPCDesktop.exe 0x430770 */
uint32_t build_sitronix_cmd(uint32_t cmd_byte, uint32_t param1, uint32_t param2) {
  mem_fill(g_cmd_sector, 0, 512);
  g_cmd_sector[0] = (uint8_t)(cmd_byte & 0xffu);
  write_u32_be(&g_cmd_sector[1], param1);
  write_u32_be(&g_cmd_sector[5], param2);
  return 512;
}

/* Validate 13-byte USB Mass Storage CSW in g_scratch[0..12] */
int32_t verify_csw(uint32_t expected_tag) {
  if (g_scratch[0] != 'U' || g_scratch[1] != 'S' || g_scratch[2] != 'B' || g_scratch[3] != 'S') {
    return -1;
  }
  uint32_t tag = (uint32_t)g_scratch[4]
               | ((uint32_t)g_scratch[5] << 8)
               | ((uint32_t)g_scratch[6] << 16)
               | ((uint32_t)g_scratch[7] << 24);
  if (tag != expected_tag) return -2;
  return (int32_t)g_scratch[12]; /* 0 = Command Passed */
}

/* Exact match to TPCDesktop.exe 0x430660: checks LBA 0 boot sector in g_scratch[0..511] */
int32_t verify_boot_sector(void) {
  static const uint8_t SIG_SITRONIX[10] = { 'S','I','T','R','O','N','I','X','T','M' };
  static const uint8_t SIG_FAT12[5]     = { 'F','A','T','1','2' };
  for (uint32_t i = 0; i < 10; i++) {
    if (g_scratch[0x2bu + i] != SIG_SITRONIX[i]) return 0;
  }
  int is_fat12 = 1;
  for (uint32_t i = 0; i < 5; i++) {
    if (g_scratch[0x36u + i] != SIG_FAT12[i]) { is_fat12 = 0; break; }
  }
  return is_fat12 ? 1 : 2;
}

/* --- 2 MB Flash Image Builder (Exact match to TPCDesktop.exe 0x4338e0..0x434f50) --- */
void flash_clear_all(void) {
  mem_fill(g_flash, 0xffu, FLASH_SIZE);
}

void flash_begin_build(void) {
  g_micro_count = 0;
  g_fav_count = 0;
  g_qa_cursor = QA_START_OFFSET;
  for (uint32_t m = 0; m < MAX_MASTERS; m++) {
    g_sub_counts[m] = 0;
    g_master_colors[m] = (uint8_t)(m + 1);
    g_master_names[m][0] = 0;
  }
  for (uint32_t i = 0; i < MAX_LNG_LINES; i++) g_lng_lines[i][0] = 0;
  /* Init 96 micro pointers to [00, 00, 40] (0x400000) per 0x433900 */
  for (uint32_t i = 0; i < MAX_MICROS; i++) {
    g_micro_ptrs[i * 3u + 0u] = 0x00u;
    g_micro_ptrs[i * 3u + 1u] = 0x00u;
    g_micro_ptrs[i * 3u + 2u] = 0x40u;
  }
  /* Clear Sector 1 (usage flags) */
  mem_fill(&g_flash[SEC1_OFFSET], 0xffu, SECTOR_SIZES[1]);
  /* Clear Sector 7 header/strings/menu/ptr-table (0x040000..0x04221d), preserving 0x04221e+ */
  mem_fill(&g_flash[SEC7_OFFSET], 0xffu, SEC7_PRESERVE_START - SEC7_OFFSET);
  /* Clear Sectors 11..34 (0x080000..0x1fffff) — keep 0x080000..0x083d17 untouched if preserved, clear Q&A onwards */
  mem_fill(&g_flash[QA_START_OFFSET], 0xffu, FLASH_SIZE - QA_START_OFFSET);
}

/* Set one of the 28 UI strings from en-US.lng (passed in g_scratch[0..len-1]) */
int32_t flash_set_lng_line(uint32_t idx, uint32_t len) {
  if (idx >= MAX_LNG_LINES || len >= MAX_STR_LEN) return -1;
  copy_sanitized_str(g_lng_lines[idx], g_scratch, len, MAX_STR_LEN, 1);
  return 0;
}

/* Set one of the 6 Master Categories (slot 0..5, color_id 1..6, name in g_scratch[0..len-1]) */
int32_t flash_set_master(uint32_t slot, uint32_t color_id, uint32_t len) {
  if (slot >= MAX_MASTERS || len >= MAX_STR_LEN) return -1;
  g_master_colors[slot] = (uint8_t)(color_id & 0xffu);
  copy_sanitized_str(g_master_names[slot], g_scratch, len, MAX_STR_LEN, 1);
  return 0;
}

static int32_t find_or_add_sub(uint32_t master_slot, const uint8_t *sub_name) {
  for (uint32_t s = 0; s < g_sub_counts[master_slot]; s++) {
    if (cstr_eq(g_sub_names[master_slot][s], sub_name)) return (int32_t)s;
  }
  if (g_sub_counts[master_slot] >= MAX_SUBS_PER_MASTER) return -1;
  uint32_t idx = g_sub_counts[master_slot]++;
  uint32_t slen = cstr_len(sub_name);
  mem_copy(g_sub_names[master_slot][idx], sub_name, slen + 1u);
  return (int32_t)idx;
}

/* Begin a mini-category.
 * g_scratch[0..sub_len-1] = sub-category name
 * g_scratch[sub_len..sub_len+name_len-1] = mini-category name
 */
int32_t flash_begin_micro(uint32_t master_slot, uint32_t sub_len, uint32_t name_len) {
  if (master_slot >= MAX_MASTERS) return -1;
  if (g_micro_count >= MAX_MICROS) return -2;
  if (sub_len >= MAX_STR_LEN || name_len >= MAX_STR_LEN) return -3;

  uint8_t sub_buf[MAX_STR_LEN];
  copy_sanitized_str(sub_buf, &g_scratch[0], sub_len, MAX_STR_LEN, 1);
  int32_t sub_idx = find_or_add_sub(master_slot, sub_buf);
  if (sub_idx < 0) return -4;

  uint32_t mi = g_micro_count;
  copy_sanitized_str(g_micro_names[mi], &g_scratch[sub_len], name_len, MAX_STR_LEN, 1);
  g_micro_master[mi] = master_slot;
  g_micro_sub[mi] = (uint32_t)sub_idx;

  /* Exact 64 KB sector boundary check for 151-byte header (0x434aa7..0x434b2c) */
  uint32_t cur_sec_end = (g_qa_cursor & ~0xffffu) + 0x10000u;
  if (g_qa_cursor + 0x97u > cur_sec_end) {
    g_qa_cursor = cur_sec_end;
  }
  if (g_qa_cursor + 0x97u >= SEC34_OFFSET) return -5;

  g_cur_micro_idx = mi;
  g_cur_micro_base = g_qa_cursor;
  g_cur_micro_qcount = 0;
  mem_fill(g_cur_q_ptrs, 0, sizeof(g_cur_q_ptrs));

  /* Record 3-byte pointer to this micro-category header in 0x042000 table */
  write_ptr24(&g_micro_ptrs[mi * 3u], g_cur_micro_base);

  /* Advance Q&A cursor past 1-byte count + 150-byte (50 * 3) pointer block */
  g_qa_cursor = g_cur_micro_base + 1u + (MAX_QS_PER_MICRO * 3u);
  return (int32_t)mi;
}

/* Add one Q&A pair to current mini-category.
 * g_scratch[0..q_len-1] = question ASCII
 * g_scratch[q_len..q_len+a_len-1] = answer ASCII
 */
int32_t flash_add_qa(uint32_t q_len, uint32_t a_len) {
  if (g_cur_micro_qcount >= MAX_QS_PER_MICRO) return -1;
  if (q_len == 0 || a_len == 0 || (q_len + a_len) > 160u) return -2;

  uint32_t need = q_len + 1u + a_len + 1u;
  if (g_qa_cursor + need >= SEC34_OFFSET) return -3;

  write_ptr24(&g_cur_q_ptrs[g_cur_micro_qcount * 3u], g_qa_cursor);

  for (uint32_t i = 0; i < q_len; i++) {
    uint8_t c = g_scratch[i];
    g_flash[g_qa_cursor++] = (c == DELIM_GS || c == 0) ? (uint8_t)' ' : c;
  }
  g_flash[g_qa_cursor++] = DELIM_GS;

  for (uint32_t i = 0; i < a_len; i++) {
    uint8_t c = g_scratch[q_len + i];
    g_flash[g_qa_cursor++] = (c == DELIM_GS || c == 0) ? (uint8_t)' ' : c;
  }
  g_flash[g_qa_cursor++] = DELIM_GS;

  g_cur_micro_qcount++;
  return (int32_t)g_cur_micro_qcount;
}

/* Commit current mini-category header & usage flags (0x434db4..0x434de8, 0x433963) */
int32_t flash_end_micro(void) {
  if (g_cur_micro_qcount == 0) return -1;
  g_flash[g_cur_micro_base] = (uint8_t)(g_cur_micro_qcount & 0xffu);
  mem_copy(&g_flash[g_cur_micro_base + 1u], g_cur_q_ptrs, MAX_QS_PER_MICRO * 3u);

  /* Write 7 unused-flag bytes (0xFF) to Sector 1 at 0x004000 + mi * 7 */
  mem_fill(&g_flash[SEC1_OFFSET + g_cur_micro_idx * 7u], 0xffu, 7u);

  g_micro_count++;
  return (int32_t)g_micro_count;
}

/* Add a named Favorites preset bundle (up to 6 mini-category indices).
 * g_scratch[0..name_len-1] = favorite bundle name (Latin-1)
 * g_scratch[name_len..name_len+count-1] = uint8_t mini-category indices (0..g_micro_count-1)
 */
int32_t flash_add_favorite(uint32_t name_len, uint32_t count) {
  if (g_fav_count >= MAX_FAVS) return -1;
  if (name_len == 0 || name_len >= MAX_STR_LEN) return -2;
  if (count == 0 || count > MAX_MICROS_PER_FAV) return -3;

  uint32_t fi = g_fav_count;
  copy_sanitized_str(g_fav_names[fi], &g_scratch[0], name_len, MAX_STR_LEN, 1);
  for (uint32_t i = 0; i < count; i++) {
    uint32_t mi = (uint32_t)g_scratch[name_len + i];
    if (mi >= g_micro_count) return -4;
    g_fav_micros[fi][i] = mi;
  }
  g_fav_micro_counts[fi] = count;
  g_fav_count++;
  return (int32_t)fi;
}

/* Compute Sector 7 menu tree size (exact match to TPCDesktop.exe 0x4343d0) */
static uint32_t compute_menu_tree_size(void) {
  uint32_t size = 0x19u; /* 1 + 6 * 4 */
  for (uint32_t m = 0; m < MAX_MASTERS; m++) {
    uint32_t sc = g_sub_counts[m];
    size += 1u + sc * 4u;
    for (uint32_t s = 0; s < sc; s++) {
      uint32_t mc = 0;
      for (uint32_t i = 0; i < g_micro_count; i++) {
        if (g_micro_master[i] == m && g_micro_sub[i] == s) mc++;
      }
      size += 1u + mc * 4u;
    }
  }
  /* Favorites section per 0x434432..0x434454 */
  size += 1u + g_fav_count * 4u;
  for (uint32_t f = 0; f < g_fav_count; f++) {
    size += 1u + g_fav_micro_counts[f] * 4u;
  }
  return size;
}

static void write_sec7_str(uint8_t *sec7, uint32_t *ptr_off, uint32_t *str_off, const uint8_t *s) {
  uint16_t off16 = (uint16_t)(*str_off & 0xffffu);
  sec7[*ptr_off + 0u] = (uint8_t)(off16 & 0xffu);
  sec7[*ptr_off + 1u] = (uint8_t)((off16 >> 8) & 0xffu);
  sec7[*ptr_off + 2u] = 0x00u;
  *ptr_off += 3u;

  uint32_t len = cstr_len(s);
  mem_copy(&sec7[*str_off], s, len);
  sec7[*str_off + len] = DELIM_GS;
  *str_off += len + 1u;
}

/* Finalize Sector 7 + Sector 34 tail magic.
 * Returns the highest Q&A sector index used (11..33), or negative on error.
 */
int32_t flash_finalize(void) {
  if (g_micro_count == 0) return -1;

  uint8_t *sec7 = &g_flash[SEC7_OFFSET];

  /* 1. Copy 96-entry micro-category pointer table to 0x042000 (0x120 bytes) */
  mem_copy(&sec7[0x2000u], g_micro_ptrs, MAX_MICROS * 3u);

  /* 2. Build Sector 7 String Table (exact match to 0x434070) */
  uint32_t ptr_off = 0;
  uint32_t menu_size = compute_menu_tree_size();
  uint32_t str_start = 0x1010u + menu_size;
  uint32_t str_off = str_start;
  uint32_t str_id = 0;

  /* 28 UI language strings (IDs 0..27) */
  for (uint32_t i = 0; i < MAX_LNG_LINES; i++) {
    write_sec7_str(sec7, &ptr_off, &str_off, g_lng_lines[i]);
    str_id++;
  }

  /* 6 Master Category names (IDs 28..33) */
  uint16_t master_base_id = (uint16_t)str_id; /* 0x1c = 28 */
  for (uint32_t m = 0; m < MAX_MASTERS; m++) {
    write_sec7_str(sec7, &ptr_off, &str_off, g_master_names[m]);
    str_id++;
  }

  /* Sub-category names for each master */
  uint16_t sub_base_id[MAX_MASTERS];
  for (uint32_t m = 0; m < MAX_MASTERS; m++) {
    sub_base_id[m] = (uint16_t)str_id;
    for (uint32_t s = 0; s < g_sub_counts[m]; s++) {
      write_sec7_str(sec7, &ptr_off, &str_off, g_sub_names[m][s]);
      str_id++;
    }
  }

  /* Favorite preset names (0x4a3ad4, right before mini-categories per 0x434287) */
  uint16_t fav_base_id = (uint16_t)str_id;
  for (uint32_t f = 0; f < g_fav_count; f++) {
    write_sec7_str(sec7, &ptr_off, &str_off, g_fav_names[f]);
    str_id++;
  }

  /* Mini-category names (0x4a3ad8) */
  uint16_t micro_base_id = (uint16_t)str_id;
  for (uint32_t mi = 0; mi < g_micro_count; mi++) {
    write_sec7_str(sec7, &ptr_off, &str_off, g_micro_names[mi]);
    str_id++;
  }

  if (ptr_off > 0x0ff0u || str_off > 0x2000u) return -2;

  /* 3. Build Sector 7 Menu Navigation Tree at 0x1000 (exact match to 0x434460) */
  sec7[0x1000u] = (uint8_t)MAX_MASTERS;
  uint32_t root_pos = 0x1001u;
  uint32_t sub_node_off = 0x101du; /* 0x1000 + 1 + 6*4 + 4 */

  uint16_t master_sub_offsets[MAX_MASTERS];
  for (uint32_t m = 0; m < MAX_MASTERS; m++) {
    master_sub_offsets[m] = (uint16_t)sub_node_off;
    write_u16_le(&sec7[root_pos], (uint16_t)(master_base_id + m));
    write_u16_le(&sec7[root_pos + 2u], (uint16_t)sub_node_off);
    root_pos += 4u;
    sub_node_off += 1u + g_sub_counts[m] * 4u;
  }

  /* Favorites entry at 0x1019..0x101c (exact match to 0x4344be..0x4344f9) */
  uint32_t fav_list_off = 0;
  uint32_t micro_list_off = sub_node_off;
  if (g_fav_count > 0) {
    fav_list_off = sub_node_off;
    write_u16_le(&sec7[0x1019u], 3u); /* string ID 3 = "Favorites" / "Kedvencek" */
    write_u16_le(&sec7[0x101bu], (uint16_t)fav_list_off);
    micro_list_off = fav_list_off + 1u + g_fav_count * 4u;
  } else {
    sec7[0x1019u] = 0;
    sec7[0x101au] = 0;
    sec7[0x101bu] = 0;
    sec7[0x101cu] = 0;
  }

  /* Sub-category nodes & micro-category lists */
  for (uint32_t m = 0; m < MAX_MASTERS; m++) {
    uint32_t pos = master_sub_offsets[m];
    sec7[pos++] = (uint8_t)g_sub_counts[m];
    for (uint32_t s = 0; s < g_sub_counts[m]; s++) {
      write_u16_le(&sec7[pos], (uint16_t)(sub_base_id[m] + s));
      write_u16_le(&sec7[pos + 2u], (uint16_t)micro_list_off);
      pos += 4u;

      /* Write micro-category list at micro_list_off */
      uint32_t count = 0;
      for (uint32_t mi = 0; mi < g_micro_count; mi++) {
        if (g_micro_master[mi] == m && g_micro_sub[mi] == s) count++;
      }
      sec7[micro_list_off++] = (uint8_t)count;
      for (uint32_t mi = 0; mi < g_micro_count; mi++) {
        if (g_micro_master[mi] == m && g_micro_sub[mi] == s) {
          write_u16_le(&sec7[micro_list_off], (uint16_t)(micro_base_id + mi));
          write_u16_le(&sec7[micro_list_off + 2u], (uint16_t)mi);
          micro_list_off += 4u;
        }
      }
    }
  }

  /* Favorites list node & per-favorite mini-category lists (0x4345e8..0x434819) */
  if (g_fav_count > 0) {
    uint32_t fpos = fav_list_off;
    sec7[fpos++] = (uint8_t)g_fav_count;
    for (uint32_t f = 0; f < g_fav_count; f++) {
      write_u16_le(&sec7[fpos], (uint16_t)(fav_base_id + f));
      write_u16_le(&sec7[fpos + 2u], (uint16_t)micro_list_off);
      fpos += 4u;

      uint32_t cnt = g_fav_micro_counts[f];
      sec7[micro_list_off++] = (uint8_t)cnt;
      for (uint32_t k = 0; k < cnt; k++) {
        uint32_t mi = g_fav_micros[f][k];
        write_u16_le(&sec7[micro_list_off], (uint16_t)(micro_base_id + mi));
        write_u16_le(&sec7[micro_list_off + 2u], (uint16_t)mi);
        micro_list_off += 4u;
      }
    }
  }

  if (micro_list_off > str_start) return -3;

  /* 4. Master Category color/ID bytes at 0x040ff0..0x040ff5 (0x433a08) */
  for (uint32_t m = 0; m < MAX_MASTERS; m++) {
    sec7[0x0ff0u + m] = g_master_colors[m];
  }

  /* 5. Sector 34 tail signature A5 5A 54 50 at 0x1ffffc (0x433a98..0x433ab0) */
  g_flash[0x1ffffcu] = 0xa5u;
  g_flash[0x1ffffdu] = 0x5au;
  g_flash[0x1ffffeu] = 0x54u; /* 'T' */
  g_flash[0x1fffffu] = 0x50u; /* 'P' */

  /* Compute highest Q&A sector index (Sector 11 = 0x080000, +1 per 64 KB) */
  uint32_t last_byte = (g_qa_cursor > QA_START_OFFSET) ? (g_qa_cursor - 1u) : QA_START_OFFSET;
  uint32_t last_sec = 11u + ((last_byte - 0x080000u) >> 16);
  if (last_sec > 33u) last_sec = 33u;
  return (int32_t)last_sec;
}

uint32_t get_qa_end_offset(void) {
  return g_qa_cursor;
}

/* Inspect Sector 7 & Sector 34 in g_flash (after reading from device) */
uint32_t inspect_flash_magic(void) {
  return (g_flash[0x1ffffcu] == 0xa5u &&
          g_flash[0x1ffffdu] == 0x5au &&
          g_flash[0x1ffffeu] == 0x54u &&
          g_flash[0x1fffffu] == 0x50u) ? 1u : 0u;
}

uint32_t inspect_active_micros(void) {
  uint32_t count = 0;
  for (uint32_t i = 0; i < MAX_MICROS; i++) {
    uint32_t off = SEC7_OFFSET + 0x2000u + i * 3u;
    uint32_t p = (uint32_t)g_flash[off]
               | ((uint32_t)g_flash[off + 1u] << 8)
               | ((uint32_t)g_flash[off + 2u] << 16);
    if (p != 0x400000u && p != 0xffffffu && p != 0x000000u) count++;
  }
  return count;
}
