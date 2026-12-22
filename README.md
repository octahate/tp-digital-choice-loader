# Trivial Pursuit: Digital Choice — Custom Question Studio

A 100% client-side, clean-room web app for authoring English custom trivia packs and patching a local `appbase.bin` image for the discontinued **Trivial Pursuit: Digital Choice** (2008) electronic unit.

## Features
- **English Question Editor** enforcing the handheld's exact limits:
  - 6–96 mini-categories
  - Category name max **12 characters** (no word longer than 12 characters)
  - Max **50 questions** per category
  - Combined Question + Answer max **160 characters**
- **Import / Export:** JSON, CSV, and `en-US.lng` (English UI language strings)
- **Client-Side `appbase.bin` Patcher:** Drop your own local `appbase.bin` (542,720 bytes) in the browser to rebuild the question-bank region (`0x042220`–`0x084800`) using the verified 24-bit pointer format (`0x400000 + offset`) and `0x75`/`0x1D` record encoding. Everything runs locally in browser memory — nothing is uploaded anywhere.
- **English & Device Guide:** Registry settings (`HLanguage = en-US`), USB device ID (`VID_3078&PID_C081`), and binary layout notes.

## Legal Notice
This repository contains **no** proprietary Hasbro firmware, executables, or copyrighted question banks. Users supply their own `appbase.bin` locally in the browser if they wish to generate a patched image.
