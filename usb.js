/*
 * Trivial Pursuit: Digital Choice — WebUSB + WASM Sitronix Driver
 *
 * Implements Bulk-Only Mass Storage (BBB) SCSI READ(10)/WRITE(10) and the
 * Sitronix 6502 flash protocol reverse-engineered from TPCDesktop.exe:
 *   - VID 0x3078, PID 0xC081 (USB Mass Storage Bulk-Only)
 *   - LBA 0x00: Boot sector ("SITRONIXTM" at 0x2B..0x34)
 *   - LBA 0x31: 512-byte Sitronix command block [cmd, be32(p1), be32(p2)]
 *   - LBA 0x33: 16-sector (8 KB) flash write data window
 *   - LBA 0x58: 16-sector (8 KB) flash read data window
 */

const TP_USB = {
  VENDOR_ID: 0x3078,
  PRODUCT_ID: 0xc081,
  LBA_BOOT: 0x00,
  LBA_CMD: 0x31,
  LBA_WRITE_DATA: 0x33,
  LBA_READ_DATA: 0x58,
  CMD_BEGIN: 0x80,
  CMD_WRITE: 0x2a,
  CMD_READ: 0x28,
  CMD_END: 0x81,
  CHUNK_BYTES: 0x2000,   // 8 KB = 16 * 512 bytes
  CHUNK_SECTORS: 16,
};

export const LOCALES = {
  "hu-HU": {
    label: "Magyar (HU)",
    masters: [
      { name: "Sport &^Szabadidő", color: 1 },
      { name: "Földrajz &^Emberek", color: 2 },
      { name: "Történelem", color: 3 },
      { name: "Szórakozás", color: 4 },
      { name: "Tudomány &^Természet", color: 5 },
      { name: "Vegyes", color: 6 },
    ],
  },
  "en-US": {
    label: "English (US)",
    masters: [
      { name: "Wild", color: 6 },
      { name: "People & Places", color: 2 },
      { name: "History", color: 3 },
      { name: "Entertainment", color: 4 },
      { name: "Science & Nature", color: 5 },
      { name: "Sports & Leisure", color: 1 },
    ],
  },
  "en-GB": {
    label: "English (UK)",
    masters: [
      { name: "Sports & Leisure", color: 1 },
      { name: "People & Places", color: 2 },
      { name: "History", color: 3 },
      { name: "Entertainment", color: 4 },
      { name: "Science & Nature", color: 5 },
      { name: "Wild", color: 6 },
    ],
  },
  "en-AU": {
    label: "English (Australia)",
    masters: [
      { name: "Sports & Leisure", color: 1 },
      { name: "People & Places", color: 2 },
      { name: "History", color: 3 },
      { name: "Entertainment", color: 4 },
      { name: "Science & Nature", color: 5 },
      { name: "Wild", color: 6 },
    ],
  },
  "en-CA": {
    label: "English (Canada)",
    masters: [
      { name: "Wild", color: 6 },
      { name: "People & Places", color: 2 },
      { name: "History", color: 3 },
      { name: "Entertainment", color: 4 },
      { name: "Science & Nature", color: 5 },
      { name: "Sports & Leisure", color: 1 },
    ],
  },
};

export function makeLngLines(localeCode = "hu-HU") {
  if (localeCode === "hu-HU") {
    return [
      "Custom HU, V28, 22 December 2026",
      "hu-HU",
      "Azonnali játék",
      "Kedvencek",
      "Válassz",
      "Folytatás",
      "Új játék",
      "További",
      "kategóriákhoz",
      "látogasd meg",
      "az oldalt:",
      "tp-choice-loader",
      "JÁTÉKRA KÉSZ",
      "Időmérő nélkül?",
      "Időmérővel?",
      "Könnyű",
      "Nehéz",
      "IDŐMÉRŐ",
      "Játék indítása",
      "Minden kérdés volt már",
      "Újra játszod?",
      "Másik ^kategória?",
      "Játék ^vége",
      "Játék ^folytatása",
      "Játék vége",
      "Biztos vagy benne?",
      "IGEN",
      "NEM",
    ];
  }
  return [
    "Pre-production, V28, 20 February 2008",
    localeCode,
    "Instant Play",
    "Favorites",
    "Choose & Play",
    "Continue Game",
    "New Game",
    "To get",
    "Choose & Play",
    "mini-categories",
    "visit",
    "www.mytpchoice.com",
    "READY TO PLAY",
    "Play without Timer?",
    "Play with Timer?",
    "Easy",
    "Hard",
    "TIMER",
    "Play Game",
    "All questions have been used",
    "Re-use?",
    "Select another ^category?",
    "End Game",
    "Continue ^Game",
    "End Game",
    "Are you sure?",
    "YES",
    "NO",
  ];
}

export function makeEnglishLngLines(localeCode = "en-US") {
  return makeLngLines(localeCode);
}

/**
 * Encode a JS string into the Sitronix 6502 built-in ISO-8859-1 (Latin-1) ROM font.
 * Native ROM glyphs include á é í ó ö ú ü (Á É Í Ó Ö Ú Ü).
 * The two Hungarian double-acute letters missing from Latin-1 map cleanly:
 *   ő -> ö (0xF6), Ő -> Ö (0xD6), ű -> ü (0xFC), Ű -> Ü (0xDC).
 */
export function toLatin1Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    let code = str.charCodeAt(i);

    if (ch === "\u0151") code = 0xf6;      // ő -> ö
    else if (ch === "\u0150") code = 0xd6; // Ő -> Ö
    else if (ch === "\u0171") code = 0xfc; // ű -> ü
    else if (ch === "\u0170") code = 0xdc; // Ű -> Ü
    else if (ch === "\u2018" || ch === "\u2019" || ch === "\u201a") code = 0x27;
    else if (ch === "\u201c" || ch === "\u201d" || ch === "\u201e" || ch === "\u00ab" || ch === "\u00bb") code = 0x22;
    else if (ch === "\u2013" || ch === "\u2014") code = 0x2d;
    else if (ch === "\u00a0") code = 0x20;
    else if (ch === "\u2026") {
      out.push(0x2e, 0x2e, 0x2e);
      continue;
    } else if (code > 0xff || (code >= 0x80 && code < 0xa0)) {
      const norm = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      code = norm.length > 0 && norm.charCodeAt(0) < 0x100 ? norm.charCodeAt(0) : 0x3f;
    }

    if (code === 0x1d || code === 0x00 || code === 0x0a || code === 0x0d) code = 0x20;
    out.push(code);
  }
  return new Uint8Array(out);
}

export function toAsciiBytes(str) {
  return toLatin1Bytes(str);
}

/** Wrapper around the compiled tp_engine.wasm binary */
export class TPWasmEngine {
  constructor(instance) {
    this.instance = instance;
    this.ex = instance.exports;
    this.mem = new Uint8Array(this.ex.memory.buffer);
  }

  static async load(url = "./tp_engine.wasm") {
    let result;
    if (typeof WebAssembly.instantiateStreaming === "function") {
      try {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`Failed to fetch ${url} (HTTP ${resp.status})`);
        result = await WebAssembly.instantiateStreaming(resp, {});
      } catch {
        const resp = await fetch(url);
        const buf = await resp.arrayBuffer();
        result = await WebAssembly.instantiate(buf, {});
      }
    } else {
      const resp = await fetch(url);
      const buf = await resp.arrayBuffer();
      result = await WebAssembly.instantiate(buf, {});
    }
    return new TPWasmEngine(result.instance);
  }

  get flashView() {
    const ptr = this.ex.get_flash_ptr();
    const size = this.ex.get_flash_size();
    return this.mem.subarray(ptr, ptr + size);
  }

  get scratchView() {
    const ptr = this.ex.get_scratch_ptr();
    return this.mem.subarray(ptr, ptr + 8192);
  }

  get cbwView() {
    const ptr = this.ex.get_cbw_ptr();
    return this.mem.subarray(ptr, ptr + 31);
  }

  get cmdSectorView() {
    const ptr = this.ex.get_cmd_sector_ptr();
    return this.mem.subarray(ptr, ptr + 512);
  }

  writeScratch(bytes, offset = 0) {
    this.scratchView.set(bytes, offset);
  }

  getSectorSize(sec) {
    return this.ex.get_sector_size(sec);
  }

  getSectorOffset(sec) {
    return this.ex.get_sector_offset(sec);
  }

  getSectorSlice(sec) {
    const off = this.getSectorOffset(sec);
    const sz = this.getSectorSize(sec);
    return this.flashView.subarray(off, off + sz);
  }

  loadBaseImage(bytes) {
    this.ex.flash_clear_all();
    const copyLen = Math.min(bytes.length, this.flashView.length);
    this.flashView.set(bytes.subarray(0, copyLen), 0);
  }

  /**
   * Build the exact 2 MB Sitronix flash image inside WASM linear memory.
   * Preserves firmware (0x000000..0x03FFFF) & Instant Play region (0x04221E..0x083D17)
   * already present in g_flash.
   * Also populates Favorites (Kedvencek) 6-color preset bundles automatically when
   * every one of the 6 master categories has at least one mini-category.
   * Returns { lastQaSector, qaEndOffset, totalQs, activeMicros, favoritesCount, magicOk }.
   */
  buildFlashImage(categories, localeCode = "hu-HU", customFavorites = null) {
    const locale = LOCALES[localeCode] || LOCALES["en-US"];
    if (categories.length < 6 || categories.length > 96) {
      throw new Error(`Handheld requires 6–96 mini-categories (currently ${categories.length}).`);
    }

    this.ex.flash_begin_build();

    // 1. Write 28 UI strings (.lng)
    const lngLines = makeLngLines(localeCode);
    for (let i = 0; i < lngLines.length; i++) {
      const b = toLatin1Bytes(lngLines[i]);
      this.writeScratch(b, 0);
      const rc = this.ex.flash_set_lng_line(i, b.length);
      if (rc < 0) throw new Error(`Failed setting language line ${i} (rc=${rc})`);
    }

    // 2. Write 6 Master Categories & color ID map (0x040ff0..0x040ff5)
    const colorToSlot = new Map();
    locale.masters.forEach((m, slot) => {
      colorToSlot.set(m.color, slot);
      const b = toLatin1Bytes(m.name);
      this.writeScratch(b, 0);
      const rc = this.ex.flash_set_master(slot, m.color, b.length);
      if (rc < 0) throw new Error(`Failed setting master ${slot} (rc=${rc})`);
    });

    // 3. Write each mini-category and its Q/A pairs (starting at 0x083d18)
    let totalQs = 0;
    const microsBySlot = [[], [], [], [], [], []];
    for (const cat of categories) {
      if (!cat.questions || cat.questions.length === 0) {
        throw new Error(`Category "${cat.name}" has no questions.`);
      }
      if (cat.questions.length > 50) {
        throw new Error(`Category "${cat.name}" has ${cat.questions.length} questions (max 50).`);
      }
      const masterSlot = colorToSlot.has(Number(cat.master)) ? colorToSlot.get(Number(cat.master)) : 0;
      const subBytes = toLatin1Bytes((cat.sub || "Alap").trim() || "Alap");
      const nameBytes = toLatin1Bytes(cat.name.trim());
      this.writeScratch(subBytes, 0);
      this.writeScratch(nameBytes, subBytes.length);

      const mi = this.ex.flash_begin_micro(masterSlot, subBytes.length, nameBytes.length);
      if (mi < 0) throw new Error(`Failed starting category "${cat.name}" (rc=${mi})`);

      for (const item of cat.questions) {
        const qb = toLatin1Bytes((item.q || "").trim());
        const ab = toLatin1Bytes((item.a || "").trim());
        if (!qb.length || !ab.length) {
          throw new Error(`Empty question or answer in "${cat.name}".`);
        }
        if (qb.length + ab.length > 160) {
          throw new Error(`Q+A exceeds 160 chars in "${cat.name}": "${item.q.slice(0, 32)}..."`);
        }
        this.writeScratch(qb, 0);
        this.writeScratch(ab, qb.length);
        const rc = this.ex.flash_add_qa(qb.length, ab.length);
        if (rc < 0) throw new Error(`Failed adding Q&A in "${cat.name}" (rc=${rc})`);
        totalQs++;
      }

      const endRc = this.ex.flash_end_micro();
      if (endRc < 0) throw new Error(`Failed committing "${cat.name}" (rc=${endRc})`);
      microsBySlot[masterSlot].push(mi);
    }

    // 4. Write Favorites (Kedvencek) 6-deck preset bundles
    let favList = customFavorites;
    if (!favList) {
      const minPerSlot = Math.min(...microsBySlot.map((arr) => arr.length));
      if (minPerSlot >= 1) {
        favList = [];
        const maxBundles = Math.min(minPerSlot, 6);
        for (let b = 0; b < maxBundles; b++) {
          favList.push({
            name: localeCode === "hu-HU" ? `${b + 1}. Pakli` : `Game ${b + 1}`,
            microIndices: microsBySlot.map((arr) => arr[b]),
          });
        }
      }
    }

    let favoritesCount = 0;
    if (Array.isArray(favList) && typeof this.ex.flash_add_favorite === "function") {
      for (const fav of favList) {
        if (!fav || !fav.name || !Array.isArray(fav.microIndices) || fav.microIndices.length === 0) continue;
        const nb = toLatin1Bytes(fav.name.trim());
        const idxs = new Uint8Array(fav.microIndices.slice(0, 6));
        this.writeScratch(nb, 0);
        this.writeScratch(idxs, nb.length);
        const rc = this.ex.flash_add_favorite(nb.length, idxs.length);
        if (rc < 0) throw new Error(`Failed adding favorite "${fav.name}" (rc=${rc})`);
        favoritesCount++;
      }
    }

    const lastQaSector = this.ex.flash_finalize();
    if (lastQaSector < 0) throw new Error(`flash_finalize failed (rc=${lastQaSector})`);

    return {
      lastQaSector,
      qaEndOffset: this.ex.get_qa_end_offset(),
      totalQs,
      activeMicros: this.ex.inspect_active_micros(),
      favoritesCount,
      magicOk: this.ex.inspect_flash_magic() === 1,
    };
  }
}

/** Chrome WebUSB Mass Storage Bulk-Only (BBB) Driver for VID 0x3078 / PID 0xC081 */
export class TPUsbDevice {
  constructor(wasm, onLog = () => {}) {
    this.wasm = wasm;
    this.onLog = onLog;
    this.device = null;
    this.ifaceNum = 0;
    this.epIn = 0;
    this.epOut = 0;
    this.tag = 1;
    this.deviceType = 0; // 1 = FAT12, 2 = non-FAT12 Sitronix
    this.inquiryText = "";
  }

  static isSupported() {
    return typeof navigator !== "undefined" && !!navigator.usb;
  }

  get connected() {
    return !!this.device && this.device.opened;
  }

  async connect(allowAnyMassStorage = false) {
    if (!TPUsbDevice.isSupported()) {
      throw new Error("WebUSB is not available in this browser. Use Chrome or Edge on desktop/Android over HTTPS.");
    }

    const filters = allowAnyMassStorage
      ? [
          { vendorId: TP_USB.VENDOR_ID, productId: TP_USB.PRODUCT_ID },
          { classCode: 0x08, protocolCode: 0x50 },
        ]
      : [{ vendorId: TP_USB.VENDOR_ID, productId: TP_USB.PRODUCT_ID }];

    this.onLog(`Requesting USB device (VID 0x3078 / PID 0xC081)...`);
    const dev = await navigator.usb.requestDevice({ filters });
    await this._openDevice(dev);
    return dev;
  }

  async tryReconnectAuthorized() {
    if (!TPUsbDevice.isSupported()) return null;
    const devices = await navigator.usb.getDevices();
    const match = devices.find(
      (d) => d.vendorId === TP_USB.VENDOR_ID && d.productId === TP_USB.PRODUCT_ID
    );
    if (!match) return null;
    await this._openDevice(match);
    return match;
  }

  async _openDevice(dev) {
    this.device = dev;
    if (!dev.opened) await dev.open();
    if (!dev.configuration) await dev.selectConfiguration(1);

    // Find Mass Storage Bulk-Only interface (or first interface with Bulk IN + OUT)
    let chosenIface = null;
    for (const iface of dev.configuration.interfaces) {
      const alt = iface.alternates[0];
      const hasIn = alt.endpoints.find((e) => e.direction === "in" && e.type === "bulk");
      const hasOut = alt.endpoints.find((e) => e.direction === "out" && e.type === "bulk");
      if (hasIn && hasOut) {
        chosenIface = { iface, alt, hasIn, hasOut };
        if (alt.interfaceClass === 0x08) break;
      }
    }
    if (!chosenIface) {
      throw new Error("No Bulk-IN / Bulk-OUT endpoints found on this USB device.");
    }

    this.ifaceNum = chosenIface.iface.interfaceNumber;
    this.epIn = chosenIface.hasIn.endpointNumber;
    this.epOut = chosenIface.hasOut.endpointNumber;

    try {
      await dev.claimInterface(this.ifaceNum);
    } catch (err) {
      throw new Error(
        `Could not claim USB interface #${this.ifaceNum} (${err.message}). ` +
        `Your OS mass-storage driver is currently holding the device. ` +
        `On Windows, install WinUSB for VID 3078 / PID C081 with Zadig (see setup note below); ` +
        `on Linux, unbind usb-storage for this device.`
      );
    }

    this.onLog(
      `Claimed interface #${this.ifaceNum} (Bulk OUT=EP${this.epOut}, Bulk IN=EP${this.epIn})`
    );

    // Probe with INQUIRY + Boot Sector (LBA 0)
    try {
      const inq = await this.scsiInquiry();
      this.inquiryText = new TextDecoder("ascii").decode(inq.subarray(8, 36)).trim();
      this.onLog(`SCSI INQUIRY: "${this.inquiryText}"`);
    } catch (e) {
      this.onLog(`SCSI INQUIRY skipped (${e.message})`);
    }

    const boot = await this.readBlocks(TP_USB.LBA_BOOT, 1);
    this.wasm.writeScratch(boot, 0);
    this.deviceType = this.wasm.ex.verify_boot_sector();
    if (this.deviceType === 0) {
      const asciiSig = new TextDecoder("ascii").decode(boot.subarray(0x2b, 0x3b));
      this.onLog(`Warning: LBA 0 offset 0x2B = "${asciiSig}" (expected "SITRONIXTM")`);
    } else {
      this.onLog(`Verified Sitronix handheld! (SITRONIXTM signature OK, type=${this.deviceType})`);
    }
  }

  async disconnect() {
    if (this.device) {
      try {
        await this.device.releaseInterface(this.ifaceNum);
      } catch {
        // ignore
      }
      try {
        await this.device.close();
      } catch {
        // ignore
      }
    }
    this.device = null;
    this.deviceType = 0;
  }

  async _sendCbwAndReadCsw(tag, direction, dataOrLen) {
    if (!this.connected) throw new Error("USB device is not connected.");
    const cbw = new Uint8Array(this.wasm.cbwView); // copy 31 bytes
    const outRes = await this.device.transferOut(this.epOut, cbw);
    if (outRes.status !== "ok") throw new Error(`CBW transferOut failed: ${outRes.status}`);

    let dataOut = null;
    if (direction === "in" && dataOrLen > 0) {
      const inRes = await this.device.transferIn(this.epIn, dataOrLen);
      if (inRes.status === "stall") {
        await this.device.clearHalt("in", this.epIn);
        throw new Error("Bulk-IN stalled during data phase");
      }
      dataOut = new Uint8Array(inRes.data.buffer, inRes.data.byteOffset, inRes.data.byteLength);
    } else if (direction === "out" && dataOrLen && dataOrLen.byteLength > 0) {
      const wrRes = await this.device.transferOut(this.epOut, dataOrLen);
      if (wrRes.status === "stall") {
        await this.device.clearHalt("out", this.epOut);
        throw new Error("Bulk-OUT stalled during data phase");
      }
    }

    const cswRes = await this.device.transferIn(this.epIn, 13);
    if (cswRes.status === "stall") {
      await this.device.clearHalt("in", this.epIn);
      const retry = await this.device.transferIn(this.epIn, 13);
      if (retry.status !== "ok") throw new Error(`CSW read failed after clearHalt: ${retry.status}`);
      this.wasm.writeScratch(new Uint8Array(retry.data.buffer, retry.data.byteOffset, retry.data.byteLength), 0);
    } else {
      this.wasm.writeScratch(new Uint8Array(cswRes.data.buffer, cswRes.data.byteOffset, cswRes.data.byteLength), 0);
    }

    const status = this.wasm.ex.verify_csw(tag);
    if (status !== 0) {
      throw new Error(`SCSI CSW error (status=${status}, tag=${tag})`);
    }
    return dataOut;
  }

  async scsiInquiry() {
    const tag = this.tag++;
    this.wasm.ex.build_cbw_inquiry(tag);
    return this._sendCbwAndReadCsw(tag, "in", 36);
  }

  async readBlocks(lba, sectorCount) {
    const tag = this.tag++;
    this.wasm.ex.build_cbw_read10(tag, lba, sectorCount);
    return this._sendCbwAndReadCsw(tag, "in", sectorCount * 512);
  }

  async writeBlocks(lba, dataBytes) {
    if (dataBytes.byteLength % 512 !== 0) {
      throw new Error("writeBlocks length must be a multiple of 512 bytes");
    }
    const sectorCount = dataBytes.byteLength / 512;
    const tag = this.tag++;
    this.wasm.ex.build_cbw_write10(tag, lba, sectorCount);
    await this._sendCbwAndReadCsw(tag, "out", dataBytes);
  }

  /** Exact match to TPCDesktop.exe 0x430770 */
  async sendSitronixCmd(cmdByte, param1, param2) {
    this.wasm.ex.build_sitronix_cmd(cmdByte, param1, param2);
    const cmdBuf = new Uint8Array(this.wasm.cmdSectorView);
    await this.writeBlocks(TP_USB.LBA_CMD, cmdBuf);
  }

  /**
   * Read flash bytes starting at `flashOffset` (must be 512-byte page aligned).
   * Exact match to TPCDesktop.exe 0x430060 + 0x432fe0 (15-page / 4-page stride).
   */
  async readFlashRange(flashOffset, totalBytes, onProgress = () => {}) {
    const out = new Uint8Array(totalBytes);
    let pageIdx = flashOffset >>> 9;
    let written = 0;

    while (written < totalBytes) {
      await this.sendSitronixCmd(TP_USB.CMD_BEGIN, 0, 0);
      await this.sendSitronixCmd(TP_USB.CMD_READ, pageIdx, TP_USB.CHUNK_BYTES);

      let raw = null;
      for (let attempt = 0; attempt < 16; attempt++) {
        try {
          raw = await this.readBlocks(TP_USB.LBA_READ_DATA, TP_USB.CHUNK_SECTORS);
          if (raw && raw.byteLength === TP_USB.CHUNK_BYTES) break;
        } catch {
          // retry per 0x4300df..0x430116
        }
      }
      await this.sendSitronixCmd(TP_USB.CMD_END, 0, 0);

      if (!raw) throw new Error(`Flash read timed out at page ${pageIdx}`);

      // Per 0x430128..0x43016a: payload starts at +4; chunk size is 0x0800 at 32KB boundary else 0x1e00
      const chunkLen = ((pageIdx + 4) & 0x3f) === 0 ? 0x0800 : 0x1e00;
      const toCopy = Math.min(chunkLen, totalBytes - written);
      out.set(raw.subarray(4, 4 + toCopy), written);

      written += toCopy;
      pageIdx += chunkLen >>> 9;
      onProgress(written, totalBytes);
    }
    return out;
  }

  /**
   * Write a single flash sector (secNum = 0..34) from WASM g_flash.
   * Exact match to TPCDesktop.exe 0x42fea0 + 0x4328f7.
   */
  async writeFlashSector(secNum, onChunk = () => {}) {
    const secSize = this.wasm.getSectorSize(secNum);
    const data = this.wasm.getSectorSlice(secNum);
    if (!secSize) throw new Error(`Invalid sector number ${secNum}`);

    await this.sendSitronixCmd(TP_USB.CMD_BEGIN, 0, 0);
    await this.sendSitronixCmd(TP_USB.CMD_WRITE, secNum, secSize);

    for (let off = 0; off < secSize; off += TP_USB.CHUNK_BYTES) {
      const chunk = new Uint8Array(data.subarray(off, off + TP_USB.CHUNK_BYTES));
      await this.writeBlocks(TP_USB.LBA_WRITE_DATA, chunk);
      onChunk(off + TP_USB.CHUNK_BYTES, secSize);
    }

    await this.sendSitronixCmd(TP_USB.CMD_END, 0, 0);
  }

  /**
   * Safe Q&A + English Flash Sequence (exact match to TPCDesktop.exe 0x430e70):
   * 1. Reads Sector 7 from device first so bytes 0x04221E..0x04FFFF are preserved.
   * 2. Builds Sector 1, Sector 7, Sectors 11..N, and Sector 34 in WASM.
   * 3. Flashes ONLY Sector 1, Sector 7, Sectors 11..N (+ blank terminator), and Sector 34.
   *    Never touches Sector 0 (bootloader), Sector 2 (Device ID), or Sectors 3–6 (firmware).
   */
  async uploadQuestionsAndEnglish(categories, localeCode = "en-US", onProgress = () => {}) {
    this.onLog(`Step 1/4: Reading existing Sector 7 (0x040000) to preserve Instant Play data...`);
    onProgress(5, "Reading existing Sector 7...");
    const origSec7 = await this.readFlashRange(0x040000, 0x10000);
    this.wasm.flashView.set(origSec7, 0x040000);

    this.onLog(`Step 2/4: Building 2 MB English (${localeCode}) flash layout in WebAssembly...`);
    onProgress(15, "Building image in WASM...");
    const build = this.wasm.buildFlashImage(categories, localeCode);
    this.onLog(
      `WASM build OK: ${build.activeMicros} mini-categories, ${build.totalQs} questions, ` +
      `Q&A ends at 0x${build.qaEndOffset.toString(16)} (Sector ${build.lastQaSector}), magic A55A5450=${build.magicOk}`
    );

    // Sector list matching TPCDesktop.exe 0x430e70: Sector 1, Sector 7, Sectors 11..lastQaSector (+1 blank if <33), Sector 34
    const sectorsToWrite = [1, 7];
    const qaEndSec = Math.min(33, build.lastQaSector + 1);
    for (let s = 11; s <= qaEndSec; s++) sectorsToWrite.push(s);
    sectorsToWrite.push(34);

    this.onLog(`Step 3/4: Flashing ${sectorsToWrite.length} sectors [${sectorsToWrite.join(", ")}] (Firmware & ID sectors untouched)...`);

    let done = 0;
    for (const sec of sectorsToWrite) {
      const pct = Math.round(20 + (done / sectorsToWrite.length) * 75);
      onProgress(pct, `Flashing Sector ${sec} (${this.wasm.getSectorSize(sec) / 1024} KB)...`);
      await this.writeFlashSector(sec);
      done++;
      this.onLog(`  Sector ${sec} written OK (${done}/${sectorsToWrite.length})`);
    }

    onProgress(100, "Upload complete!");
    this.onLog(`Step 4/4: Done! Safely unplug and power-cycle your handheld — it is now set to ${localeCode}.`);
    return { ...build, sectorsWritten: sectorsToWrite };
  }
}
