#!/usr/bin/env python3
"""
Trivial Pursuit: Digital Choice (2008) — Live Local USB Bridge for Chrome/Vivaldi

Bridges https://octahate.github.io/tp-digital-choice-loader/ to the plugged-in
Sitronix handheld (USB VID 3078 / PID c081) over localhost (127.0.0.1:47307).

Why a tiny localhost bridge?
  Chromium browsers (Chrome, Vivaldi, Edge, Brave) hard-block WebUSB access to
  USB Mass Storage (class 0x08) devices. This zero-dependency Python 3 bridge
  exposes ONLY safe Sitronix flash endpoints on 127.0.0.1:47307 so the webpage
  can auto-detect, back up, set English, and flash questions directly in browser.

Safety locks enforced by this bridge:
  - Listens on 127.0.0.1 ONLY (never reachable from your network)
  - CORS restricted to https://octahate.github.io and localhost
  - Verifies USB VID 3078 / PID c081 AND LBA 0 "SITRONIXTM" before any write
  - Refuses writes to Sector 0 (bootloader), Sector 2 (Device ID), and Sectors 3-6 (firmware)

Run on Linux:
  curl -fsSLO https://octahate.github.io/tp-digital-choice-loader/tp_bridge.py && sudo python3 tp_bridge.py
"""

import ctypes
import fcntl
import glob
import json
import os
import platform
import struct
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

HOST = "127.0.0.1"
PORT = 47307
BRIDGE_VERSION = "1.0.0"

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

CHUNK_BYTES = 0x2000
CHUNK_SECTORS = 16

SG_IO = 0x2285
SG_DXFER_TO_DEV = -2
SG_DXFER_FROM_DEV = -3

SECTOR_SIZES = [
    0x004000,  # 0: 16 KB (Bootloader - PROTECTED)
    0x002000,  # 1:  8 KB (Usage bitmasks)
    0x002000,  # 2:  8 KB (Device ID 6000h-7FFFh - PROTECTED)
    0x008000,  # 3: 32 KB (Firmware - PROTECTED)
] + [0x010000] * 31  # 4..34: 64 KB each

# Hard safety allowlist: ONLY Q&A + English UI + Flags + Sector 34 magic!
SAFE_WRITE_SECTORS = {1, 7, 34} | set(range(11, 34))

ALLOWED_ORIGINS = {
    "https://octahate.github.io",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "http://localhost:8080",
    "http://127.0.0.1:8080",
}


class SgIoHdr(ctypes.Structure):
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


def usb_device_present_linux():
    for devdir in glob.glob("/sys/bus/usb/devices/*"):
        vp = os.path.join(devdir, "idVendor")
        pp = os.path.join(devdir, "idProduct")
        if os.path.exists(vp) and os.path.exists(pp):
            try:
                if open(vp).read().strip().lower() == VENDOR_ID and open(pp).read().strip().lower() == PRODUCT_ID:
                    return True
            except OSError:
                pass
    return False


def find_handheld_block_linux():
    for sys_block in sorted(glob.glob("/sys/block/sd*")):
        dev_name = os.path.basename(sys_block)
        cur = os.path.realpath(os.path.join(sys_block, "device"))
        for _ in range(10):
            vp = os.path.join(cur, "idVendor")
            pp = os.path.join(cur, "idProduct")
            if os.path.exists(vp) and os.path.exists(pp):
                try:
                    if open(vp).read().strip().lower() == VENDOR_ID and open(pp).read().strip().lower() == PRODUCT_ID:
                        return f"/dev/{dev_name}"
                except OSError:
                    pass
                break
            parent = os.path.dirname(cur)
            if parent == cur:
                break
            cur = parent
    return None


class LinuxSitronixDevice:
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
                f"SCSI error: status=0x{hdr.status:02x} host=0x{hdr.host_status:04x} "
                f"driver=0x{hdr.driver_status:04x} sense=[{sense_hex}]"
            )

    def read_blocks(self, lba: int, sector_count: int) -> bytes:
        cdb = struct.pack(">BBIBHB", 0x28, 0, lba, 0, sector_count, 0)
        buf = (ctypes.c_ubyte * (sector_count * 512))()
        self._sg_io(cdb, SG_DXFER_FROM_DEV, buf)
        return bytes(buf)

    def write_blocks(self, lba: int, payload: bytes):
        if len(payload) % 512 != 0:
            raise ValueError("Payload must be a multiple of 512 bytes")
        cdb = struct.pack(">BBIBHB", 0x2A, 0, lba, 0, len(payload) // 512, 0)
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
            raise RuntimeError(f"LBA 0 signature mismatch: {sig!r} (expected b'SITRONIXTM')")
        return sig.decode("ascii"), fs.decode("ascii", errors="replace")

    def read_flash_range(self, flash_offset: int, total_bytes: int) -> bytes:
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
        return bytes(out)

    def write_flash_sector(self, sec_num: int, data: bytes):
        if sec_num not in SAFE_WRITE_SECTORS:
            raise PermissionError(f"Sector {sec_num} is write-protected (bootloader/ID/firmware).")
        sec_size = SECTOR_SIZES[sec_num]
        if len(data) != sec_size:
            raise ValueError(f"Sector {sec_num} requires {sec_size} bytes, got {len(data)}")
        self.send_cmd(CMD_BEGIN, 0, 0)
        self.send_cmd(CMD_WRITE, sec_num, sec_size)
        for off in range(0, sec_size, CHUNK_BYTES):
            self.write_blocks(LBA_WRITE_DATA, data[off:off + CHUNK_BYTES])
        self.send_cmd(CMD_END, 0, 0)


class BridgeState:
    def __init__(self):
        self.lock = threading.Lock()
        self.cached_dev = None
        self.cached_info = None

    def invalidate(self):
        self.cached_dev = None
        self.cached_info = None

    def get_status(self, force_refresh=False):
        with self.lock:
            is_linux = platform.system().lower() == "linux"
            if not is_linux:
                return {
                    "bridge": "ok",
                    "version": BRIDGE_VERSION,
                    "platform": platform.system(),
                    "connected": False,
                    "usb_present": False,
                    "error": "This bridge currently targets Linux (/dev/sdX SG_IO). On Windows, run TPCDesktop.exe or use the Offline .bin Builder.",
                }

            usb_present = usb_device_present_linux()
            dev_path = find_handheld_block_linux()

            if not dev_path:
                self.invalidate()
                err = None
                if usb_present:
                    err = "USB 3078:c081 detected, waiting for Linux block device (/dev/sdX). Make sure the handheld is powered ON."
                return {
                    "bridge": "ok",
                    "version": BRIDGE_VERSION,
                    "platform": "linux",
                    "connected": False,
                    "usb_present": usb_present,
                    "device": None,
                    "sitronix_verified": False,
                    "locale": None,
                    "active_micros": None,
                    "error": err,
                }

            if not force_refresh and self.cached_dev == dev_path and self.cached_info is not None:
                return self.cached_info

            try:
                with LinuxSitronixDevice(dev_path) as dev:
                    sig, fs = dev.verify_sitronix()
                    sec7 = dev.read_flash_range(0x040000, 0x10000)
                    locale = "(blank)"
                    active = 0
                    if sec7[0:3] != b"\xff\xff\xff":
                        off = sec7[3] | (sec7[4] << 8)
                        end = sec7.find(b"\x1d", off)
                        if 0 < off < 0x2000 and end > off:
                            locale = sec7[off:end].decode("ascii", errors="replace")
                        for i in range(96):
                            p = sec7[0x2000 + i * 3:0x2000 + i * 3 + 3]
                            if p not in (b"\x00\x00\x40", b"\xff\xff\xff", b"\x00\x00\x00"):
                                active += 1

                info = {
                    "bridge": "ok",
                    "version": BRIDGE_VERSION,
                    "platform": "linux",
                    "connected": True,
                    "usb_present": True,
                    "device": dev_path,
                    "sitronix_verified": True,
                    "signature": sig,
                    "fs": fs,
                    "locale": locale,
                    "active_micros": active,
                    "error": None,
                }
                self.cached_dev = dev_path
                self.cached_info = info
                return info
            except PermissionError:
                return {
                    "bridge": "ok",
                    "version": BRIDGE_VERSION,
                    "platform": "linux",
                    "connected": False,
                    "usb_present": True,
                    "device": dev_path,
                    "sitronix_verified": False,
                    "error": f"Permission denied opening {dev_path}. Restart bridge with: sudo python3 tp_bridge.py",
                }
            except Exception as e:
                return {
                    "bridge": "ok",
                    "version": BRIDGE_VERSION,
                    "platform": "linux",
                    "connected": False,
                    "usb_present": usb_present,
                    "device": dev_path,
                    "sitronix_verified": False,
                    "error": str(e),
                }

    def read_flash(self, offset: int, length: int) -> bytes:
        with self.lock:
            if offset < 0 or length <= 0 or (offset + length) > 0x200000 or (offset % 512) != 0:
                raise ValueError("Invalid flash offset/length")
            dev_path = find_handheld_block_linux()
            if not dev_path:
                raise RuntimeError("Handheld (3078:c081) not found.")
            with LinuxSitronixDevice(dev_path) as dev:
                dev.verify_sitronix()
                return dev.read_flash_range(offset, length)

    def write_sector(self, sec_num: int, data: bytes):
        with self.lock:
            dev_path = find_handheld_block_linux()
            if not dev_path:
                raise RuntimeError("Handheld (3078:c081) not found.")
            with LinuxSitronixDevice(dev_path) as dev:
                dev.verify_sitronix()
                dev.write_flash_sector(sec_num, data)
            self.invalidate()


STATE = BridgeState()


def is_origin_allowed(origin: str) -> bool:
    if not origin:
        return False
    if origin in ALLOWED_ORIGINS:
        return True
    if origin.startswith("http://localhost:") or origin.startswith("http://127.0.0.1:"):
        return True
    return False


class BridgeHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Quiet polling logs; print important actions explicitly
        if not self.path.startswith("/status"):
            print(f"[bridge] {self.command} {self.path} -> {args[1] if len(args) > 1 else ''}", flush=True)

    def _send_cors_headers(self):
        origin = self.headers.get("Origin", "")
        if is_origin_allowed(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        # Required by Chromium/Chrome/Vivaldi Private Network Access (HTTPS -> 127.0.0.1)
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _send_json(self, code: int, obj: dict):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)

        if parsed.path == "/status":
            refresh = qs.get("refresh", ["0"])[0] == "1"
            self._send_json(200, STATE.get_status(force_refresh=refresh))
            return

        if parsed.path == "/read":
            try:
                offset = int(qs.get("offset", ["0"])[0], 0)
                length = int(qs.get("length", ["65536"])[0], 0)
                print(f"[bridge] Reading {length // 1024} KB from flash 0x{offset:06x}...", flush=True)
                data = STATE.read_flash(offset, length)
                self.send_response(200)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except Exception as e:
                self._send_json(500, {"ok": False, "error": str(e)})
            return

        self._send_json(404, {"ok": False, "error": "Not found"})

    def do_POST(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)

        if parsed.path == "/flash-sector":
            try:
                sec = int(qs.get("sector", ["-1"])[0], 0)
                clen = int(self.headers.get("Content-Length", "0"))
                if sec not in SAFE_WRITE_SECTORS:
                    self._send_json(403, {"ok": False, "error": f"Sector {sec} is protected and cannot be overwritten."})
                    return
                if clen != SECTOR_SIZES[sec]:
                    self._send_json(400, {"ok": False, "error": f"Sector {sec} expects {SECTOR_SIZES[sec]} bytes, got {clen}."})
                    return
                data = self.rfile.read(clen)
                print(f"[bridge] Flashing Sector {sec} ({clen // 1024} KB)...", flush=True)
                STATE.write_sector(sec, data)
                print(f"[bridge] Sector {sec} OK!", flush=True)
                self._send_json(200, {"ok": True, "sector": sec, "bytes": clen})
            except Exception as e:
                print(f"[bridge] Flash error: {e}", flush=True)
                self._send_json(500, {"ok": False, "error": str(e)})
            return

        self._send_json(404, {"ok": False, "error": "Not found"})


def main():
    if platform.system().lower() == "linux" and os.geteuid() != 0:
        print("WARNING: Not running as root — opening /dev/sdX will likely fail.", flush=True)
        print("         Run with: sudo python3 tp_bridge.py\n", flush=True)

    server = ThreadingHTTPServer((HOST, PORT), BridgeHandler)
    print("============================================================")
    print(" Trivial Pursuit: Digital Choice — Live Browser Bridge")
    print(f" Listening on http://{HOST}:{PORT} (localhost only)")
    print(" Open https://octahate.github.io/tp-digital-choice-loader/")
    print(" Keep this window open while flashing. Press Ctrl+C to stop.")
    print("============================================================", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nBridge stopped.")


if __name__ == "__main__":
    main()
