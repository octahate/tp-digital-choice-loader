#!/usr/bin/env python3
"""
Trivial Pursuit: Digital Choice (2008) — Linux Direct USB Flasher
Zero external dependencies (Python 3 standard library only).

Why this exists:
  Chromium/Chrome/Vivaldi blocks WebUSB claimInterface() on USB Mass Storage
  (class 0x08) devices by spec. On Linux, the kernel already attaches the
  handheld (VID 3078 / PID c081) as a standard block device (/dev/sdX), so we
  can send the exact Sitronix SCSI READ(10)/WRITE(10) commands directly via
  Linux SG_IO (ioctl 0x2285) with zero driver changes and zero page-cache issues.

Protocol (reverse-engineered from TPCDesktop.exe):
  - LBA 0x00 (1 sector):   Boot sector ("SITRONIXTM" at offset 0x2B..0x34)
  - LBA 0x31 (1 sector):   Sitronix command block [cmd, be32(p1), be32(p2), 0...]
      0x80 = begin flash session
      0x2A = prepare write (param1 = sector_num 0..34, param2 = sector_size)
      0x28 = prepare read  (param1 = 512B page index,  param2 = 0x2000)
      0x81 = commit / end flash session
  - LBA 0x33 (16 sectors): 8 KB flash write data window
  - LBA 0x58 (16 sectors): 8 KB flash read data window (+4 byte BE length header)

Usage:
  sudo python3 tp_flash.py probe
  sudo python3 tp_flash.py backup --out backup_2mb.bin
  sudo python3 tp_flash.py flash tp_custom_en-US_2mb.bin
"""

import argparse
import ctypes
import fcntl
import glob
import os
import struct
import sys
import time

VENDOR_ID = "3078"
PRODUCT_ID = "c081"

LBA_BOOT = 0x00
LBA_CMD = 0x31
LBA_WRITE_DATA = 0x33
LBA_READ_DATA = 0x58

CMD_BEGIN = 0x80
CMD_WRITE = 0x2A
CMD_READ = 0x28
CMD_END = 0x81

CHUNK_BYTES = 0x2000      # 8 KB
CHUNK_SECTORS = 16        # 16 * 512 bytes

SG_IO = 0x2285
SG_DXFER_NONE = -1
SG_DXFER_TO_DEV = -2
SG_DXFER_FROM_DEV = -3

SECTOR_SIZES = [
    0x004000,  # 0: 16 KB (Bootloader - untouched)
    0x002000,  # 1:  8 KB (Question usage bitmasks)
    0x002000,  # 2:  8 KB (Device ID 6000h-7FFFh - untouched)
    0x008000,  # 3: 32 KB (Firmware - untouched)
] + [0x010000] * 31  # 4..34: 64 KB each (total 2,097,152 bytes)

SECTOR_OFFSETS = []
_off = 0
for _sz in SECTOR_SIZES:
    SECTOR_OFFSETS.append(_off)
    _off += _sz


class SgIoHdr(ctypes.Structure):
    """Linux <scsi/sg.h> sg_io_hdr_t (portable across 32-bit and 64-bit)."""
    _fields_ = [
        ("interface_id", ctypes.c_int),
        ("dxfer_direction", ctypes.c_int),
        ("cmd_len", ctypes.c_ubyte),
        ("mx_sb_len", ctypes.c_ubyte),
        ("iovec_count", ctypes.c_ushort),
        ("dxfer_len", ctypes.c_uint),
        ("dxferp", ctypes.c_void_p),
        ("cmdp", ctypes.c_void_p),
        ("sbp", ctypes.c_void_p),
        ("timeout", ctypes.c_uint),
        ("flags", ctypes.c_uint),
        ("pack_id", ctypes.c_int),
        ("usr_ptr", ctypes.c_void_p),
        ("status", ctypes.c_ubyte),
        ("masked_status", ctypes.c_ubyte),
        ("msg_status", ctypes.c_ubyte),
        ("sb_len_wr", ctypes.c_ubyte),
        ("host_status", ctypes.c_ushort),
        ("driver_status", ctypes.c_ushort),
        ("resid", ctypes.c_int),
        ("duration", ctypes.c_uint),
        ("info", ctypes.c_uint),
    ]


def find_handheld_block_device():
    """Locate /dev/sdX matching USB VID 3078 / PID c081 via sysfs."""
    matches = []
    for sys_block in sorted(glob.glob("/sys/block/sd*")):
        dev_name = os.path.basename(sys_block)
        dev_link = os.path.realpath(os.path.join(sys_block, "device"))
        # Walk up parent USB device directories to find idVendor & idProduct
        cur = dev_link
        for _ in range(10):
            vid_path = os.path.join(cur, "idVendor")
            pid_path = os.path.join(cur, "idProduct")
            if os.path.exists(vid_path) and os.path.exists(pid_path):
                vid = open(vid_path).read().strip().lower()
                pid = open(pid_path).read().strip().lower()
                if vid == VENDOR_ID and pid == PRODUCT_ID:
                    matches.append(f"/dev/{dev_name}")
                break
            parent = os.path.dirname(cur)
            if parent == cur:
                break
            cur = parent
    return matches


class SitronixScsiDevice:
    def __init__(self, dev_path):
        self.dev_path = dev_path
        self.fd = os.open(dev_path, os.O_RDWR | os.O_NONBLOCK)

    def close(self):
        if self.fd >= 0:
            os.close(self.fd)
            self.fd = -1

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    def _sg_io(self, cdb: bytes, direction: int, data_buf=None, timeout_ms=10000):
        cdb_arr = (ctypes.c_ubyte * len(cdb)).from_buffer_copy(cdb)
        sense_buf = (ctypes.c_ubyte * 64)()

        hdr = SgIoHdr()
        hdr.interface_id = ord("S")
        hdr.dxfer_direction = direction
        hdr.cmd_len = len(cdb)
        hdr.mx_sb_len = len(sense_buf)
        hdr.cmdp = ctypes.addressof(cdb_arr)
        hdr.sbp = ctypes.addressof(sense_buf)
        hdr.timeout = timeout_ms

        if data_buf is not None:
            hdr.dxfer_len = len(data_buf)
            hdr.dxferp = ctypes.addressof(data_buf)

        fcntl.ioctl(self.fd, SG_IO, hdr)

        if (hdr.status != 0) or (hdr.host_status != 0) or (hdr.driver_status != 0):
            sense_hex = bytes(sense_buf[:hdr.sb_len_wr]).hex(" ")
            raise IOError(
                f"SCSI error on {self.dev_path}: status=0x{hdr.status:02x} "
                f"host=0x{hdr.host_status:04x} driver=0x{hdr.driver_status:04x} "
                f"sense=[{sense_hex}]"
            )

    def read_blocks(self, lba: int, sector_count: int) -> bytes:
        cdb = struct.pack(">BBIBHB", 0x28, 0, lba, 0, sector_count, 0)
        buf = (ctypes.c_ubyte * (sector_count * 512))()
        self._sg_io(cdb, SG_DXFER_FROM_DEV, buf)
        return bytes(buf)

    def write_blocks(self, lba: int, payload: bytes):
        assert len(payload) % 512 == 0, "Payload must be multiple of 512 bytes"
        sector_count = len(payload) // 512
        cdb = struct.pack(">BBIBHB", 0x2A, 0, lba, 0, sector_count, 0)
        buf = (ctypes.c_ubyte * len(payload)).from_buffer_copy(payload)
        self._sg_io(cdb, SG_DXFER_TO_DEV, buf)

    def send_cmd(self, cmd: int, param1: int, param2: int):
        block = bytearray(512)
        block[0] = cmd & 0xFF
        struct.pack_into(">II", block, 1, param1, param2)
        self.write_blocks(LBA_CMD, bytes(block))

    def verify_sitronix(self):
        boot = self.read_blocks(LBA_BOOT, 1)
        sig = boot[0x2B:0x35]
        fs = boot[0x36:0x3B]
        if sig != b"SITRONIXTM":
            raise RuntimeError(
                f"{self.dev_path} LBA 0 signature mismatch: got {sig!r}, expected b'SITRONIXTM'"
            )
        return sig.decode("ascii"), fs.decode("ascii", errors="replace")

    def read_flash_range(self, flash_offset: int, total_bytes: int, label="Reading"):
        out = bytearray(total_bytes)
        page_idx = flash_offset >> 9
        written = 0

        while written < total_bytes:
            self.send_cmd(CMD_BEGIN, 0, 0)
            self.send_cmd(CMD_READ, page_idx, CHUNK_BYTES)

            raw = None
            last_err = None
            for _ in range(16):
                try:
                    raw = self.read_blocks(LBA_READ_DATA, CHUNK_SECTORS)
                    if len(raw) == CHUNK_BYTES:
                        break
                except Exception as e:
                    last_err = e
                    time.sleep(0.02)
            self.send_cmd(CMD_END, 0, 0)

            if raw is None:
                raise IOError(f"Flash read failed at page {page_idx}: {last_err}")

            chunk_len = 0x0800 if ((page_idx + 4) & 0x3F) == 0 else 0x1E00
            to_copy = min(chunk_len, total_bytes - written)
            out[written:written + to_copy] = raw[4:4 + to_copy]
            written += to_copy
            page_idx += chunk_len >> 9

            pct = written * 100 // total_bytes
            print(f"\r  {label}: {written // 1024}/{total_bytes // 1024} KB ({pct}%)", end="", flush=True)

        print()
        return bytes(out)

    def write_flash_sector(self, sec_num: int, data: bytes):
        sec_size = SECTOR_SIZES[sec_num]
        if len(data) != sec_size:
            raise ValueError(f"Sector {sec_num} expects {sec_size} bytes, got {len(data)}")

        self.send_cmd(CMD_BEGIN, 0, 0)
        self.send_cmd(CMD_WRITE, sec_num, sec_size)
        for off in range(0, sec_size, CHUNK_BYTES):
            self.write_blocks(LBA_WRITE_DATA, data[off:off + CHUNK_BYTES])
        self.send_cmd(CMD_END, 0, 0)


def resolve_device(explicit_dev):
    if explicit_dev:
        return explicit_dev
    found = find_handheld_block_device()
    if not found:
        print(
            "ERROR: No Trivial Pursuit Digital Choice block device (3078:c081) found in /sys/block/sd*.\n"
            "Make sure the handheld is plugged in, powered ON, and check `lsblk` / `dmesg | tail`.",
            file=sys.stderr,
        )
        sys.exit(1)
    return found[0]


def cmd_probe(args):
    dev_path = resolve_device(args.device)
    print(f"Found handheld block device: {dev_path}")
    with SitronixScsiDevice(dev_path) as dev:
        sig, fs = dev.verify_sitronix()
        print(f"Verified LBA 0 boot signature: {sig} (FS={fs})")
        sec7 = dev.read_flash_range(0x040000, 0x10000, "Reading Sector 7")
        # Read string 1 (locale code) from Sector 7 if present
        if sec7[0:3] != b"\xff\xff\xff":
            off = sec7[3] | (sec7[4] << 8)
            end = sec7.find(b"\x1d", off)
            locale = sec7[off:end].decode("ascii", errors="replace") if end > off else "(unknown)"
            active = 0
            for i in range(96):
                p = sec7[0x2000 + i * 3:0x2000 + i * 3 + 3]
                if p not in (b"\x00\x00\x40", b"\xff\xff\xff", b"\x00\x00\x00"):
                    active += 1
            print(f"Current handheld language: {locale}")
            print(f"Active mini-categories:    {active}")
        else:
            print("Sector 7 header is blank (0xFF) — device has no custom categories loaded.")


def cmd_backup(args):
    dev_path = resolve_device(args.device)
    size = 0x10000 if args.sector7_only else 0x200000
    offset = 0x040000 if args.sector7_only else 0x000000
    print(f"Backing up {dev_path} ({size // 1024} KB from 0x{offset:06x}) -> {args.out}")
    with SitronixScsiDevice(dev_path) as dev:
        sig, fs = dev.verify_sitronix()
        print(f"Verified device: {sig} ({fs})")
        data = dev.read_flash_range(offset, size, "Backing up")
    with open(args.out, "wb") as f:
        f.write(data)
    print(f"Saved {len(data):,} bytes to {args.out}")


def cmd_flash(args):
    with open(args.binfile, "rb") as f:
        img = bytearray(f.read())
    if len(img) != 0x200000:
        raise SystemExit(f"ERROR: Expected 2,097,152-byte (2 MB) .bin built by the web app, got {len(img):,} bytes.")
    if img[0x1FFFFC:0x200000] != b"\xa5\x5a\x54\x50":
        raise SystemExit("ERROR: Missing Sector 34 tail magic (A5 5A 54 50) at 0x1FFFFC.")

    # Find highest non-FF Q&A sector in 11..33
    last_qa_sec = 11
    for sec in range(11, 34):
        s_off = SECTOR_OFFSETS[sec]
        s_len = SECTOR_SIZES[sec]
        if any(b != 0xFF for b in img[s_off:s_off + s_len]):
            last_qa_sec = sec
    qa_end_sec = min(33, last_qa_sec + 1)

    dev_path = resolve_device(args.device)
    print(f"Target handheld: {dev_path}")
    with SitronixScsiDevice(dev_path) as dev:
        sig, fs = dev.verify_sitronix()
        print(f"Verified device: {sig} ({fs})")

        # 1. Read & backup current Sector 7 to preserve 0x04221E..0x04FFFF (Instant Play)
        print("Step 1/3: Reading existing Sector 7 to preserve Instant Play bytes (0x04221E..0x04FFFF)...")
        orig_sec7 = dev.read_flash_range(0x040000, 0x10000, "Reading Sector 7")
        if not args.no_backup:
            bak_name = f"tp_sector7_backup_{int(time.time())}.bin"
            with open(bak_name, "wb") as bf:
                bf.write(orig_sec7)
            print(f"  Auto-saved backup: {bak_name}")

        # Merge preserved 0x04221E..0x04FFFF from handheld into img's Sector 7
        # (only if img's 0x04221E..0x04FFFF is blank 0xFF)
        if all(b == 0xFF for b in img[0x04221E:0x050000]):
            img[0x04221E:0x050000] = orig_sec7[0x221E:0x10000]
            print("  Preserved handheld's existing Instant Play region (0x04221E..0x04FFFF).")

        # 2. Flash safe Q&A + English sectors ONLY (exact match to TPCDesktop.exe 0x430e70)
        sectors = [1, 7] + list(range(11, qa_end_sec + 1)) + [34]
        print(f"Step 2/3: Flashing {len(sectors)} safe sectors {sectors} (Bootloader/ID/Firmware untouched)...")
        for i, sec in enumerate(sectors, 1):
            s_off = SECTOR_OFFSETS[sec]
            s_len = SECTOR_SIZES[sec]
            print(f"  [{i}/{len(sectors)}] Writing Sector {sec:2d} ({s_len // 1024:2d} KB @ 0x{s_off:06x})...", end=" ", flush=True)
            dev.write_flash_sector(sec, bytes(img[s_off:s_off + s_len]))
            print("OK")

        print("Step 3/3: Done! Safely unplug USB and power-cycle your Trivial Pursuit handheld.")


def main():
    p = argparse.ArgumentParser(description="Trivial Pursuit: Digital Choice Linux USB Flasher (3078:c081)")
    p.add_argument("-d", "--device", help="Explicit block device path (e.g. /dev/sdb). Auto-detected if omitted.")
    sub = p.add_subparsers(dest="cmd", required=True)

    sp_probe = sub.add_parser("probe", help="Detect handheld and read current language & category count")
    sp_probe.set_defaults(func=cmd_probe)

    sp_bak = sub.add_parser("backup", help="Backup handheld flash to a .bin file")
    sp_bak.add_argument("--out", default="tp_handheld_backup.bin", help="Output filename")
    sp_bak.add_argument("--sector7-only", action="store_true", help="Backup only Sector 7 (64 KB) instead of full 2 MB")
    sp_bak.set_defaults(func=cmd_backup)

    sp_fl = sub.add_parser("flash", help="Flash a 2 MB English .bin file generated by the web app")
    sp_fl.add_argument("binfile", help="Path to tp_custom_en-US_2mb.bin")
    sp_fl.add_argument("--no-backup", action="store_true", help="Skip auto-saving Sector 7 backup before flashing")
    sp_fl.set_defaults(func=cmd_flash)

    args = p.parse_args()
    try:
        args.func(args)
    except PermissionError:
        print("ERROR: Permission denied. Run with `sudo python3 tp_flash.py ...`", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
