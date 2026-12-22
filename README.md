# Trivial Pursuit: Digital Choice — Chrome WebUSB + WebAssembly Loader

A 100% client-side, clean-room **Chrome WebUSB + WebAssembly** web app for detecting, backing up, setting to English, and uploading custom or auto-generated trivia packs to the discontinued **Trivial Pursuit: Digital Choice** (2008) handheld unit.

**Live App (GitHub Pages):** https://octahate.github.io/tp-digital-choice-loader/

## Features
- **WebAssembly Engine ([`wasm/tp_engine.c`](wasm/tp_engine.c) → `tp_engine.wasm`, 9 KB):**
  - Encodes standard USB Mass Storage Bulk-Only (BBB) SCSI `READ(10)` / `WRITE(10)` / `INQUIRY` CBWs and verifies CSWs.
  - Implements the Sitronix 6502 flash command protocol (`LBA 0x31` command block, `LBA 0x33` write window, `LBA 0x58` read window, `LBA 0x00` `"SITRONIXTM"` check).
  - Builds the hardware-exact **2 MB (`0x200000`) 35-sector flash image**:
    - **Sector 1** (`0x004000`, 8 KB): 96 × 7-byte question usage bitmasks (`0xFF`)
    - **Sector 7** (`0x040000`, 64 KB): 28 English UI strings (`en-US.lng` / `en-GB` / `en-AU` / `en-CA`), 6 master categories & color IDs (`0x040FF0`), menu navigation tree (`0x041000`), and 96-entry micro-category pointer table (`0x042000`)
    - **Sectors 11–33** (`0x083D18+`): Mini-category pointer headers (1-byte count + 50 × 3-byte pointers) and `Q\x1DA\x1D` ASCII records
    - **Sector 34** (`0x1F0000`, 64 KB): `0xFF` padded with tail signature `A5 5A 54 50` at `0x1FFFFC`
- **Safe Chrome WebUSB Uploader ([`usb.js`](usb.js)):**
  - Connects to `VID 0x3078 / PID 0xC081`, verifies `"SITRONIXTM"`, reads Sector 7 first to preserve Instant Play data (`0x04221E..0x04FFFF`), and flashes **only** Sector 1, Sector 7, Sectors 11..N, and Sector 34 — **never touching** Sector 0 (bootloader), Sector 2 (Device ID), or Sectors 3–6 (firmware).
  - Includes one-click **Sector 7 Backup** and **Full 2 MB Flash Backup**.
- **Automatic Classic Trivial Pursuit Topics ([`topics.js`](topics.js)):**
  - **Instant Offline Classic Bank:** 12 curated English mini-categories (120 questions) across all 6 classic Trivial Pursuit colors (*Sports & Leisure*, *People & Places*, *History*, *Entertainment*, *Science & Nature*, *Wild*).
  - **Auto-Fetch Fresh Questions (OpenTDB):** Pulls live English trivia from `opentdb.com` mapped directly to all 6 Trivial Pursuit colors, filtered to the handheld's 160-character limit.

## Building `tp_engine.wasm` from Source
```bash
clang --target=wasm32 -O2 -nostdlib -mbulk-memory -fno-builtin \
  -Wl,--no-entry -Wl,--export-all -Wl,--initial-memory=4194304 \
  -o tp_engine.wasm wasm/tp_engine.c
```

## Legal Notice
This repository contains **no** proprietary Hasbro firmware, executables, or copyrighted question banks.
