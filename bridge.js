/*
 * Trivial Pursuit: Digital Choice — Live Local Bridge Client (bridge.js)
 *
 * Connects the GitHub Pages web app (running tp_engine.wasm) to the local
 * Sitronix handheld (3078:c081) via http://127.0.0.1:47307 (tp_bridge.py).
 */

export const BRIDGE_URL = "http://127.0.0.1:47307";

export class TPBridgeClient {
  constructor(wasm, onLog = () => {}) {
    this.wasm = wasm;
    this.onLog = onLog;
    this.status = null;
  }

  get bridgeOnline() {
    return !!this.status && this.status.bridge === "ok";
  }

  get handheldReady() {
    return this.bridgeOnline && !!this.status.connected && !!this.status.sitronix_verified;
  }

  async pollStatus(forceRefresh = false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const resp = await fetch(`${BRIDGE_URL}/status${forceRefresh ? "?refresh=1" : ""}`, {
        method: "GET",
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      this.status = await resp.json();
      return this.status;
    } catch {
      this.status = null;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async readFlash(offset, length) {
    const resp = await fetch(`${BRIDGE_URL}/read?offset=${offset}&length=${length}`);
    if (!resp.ok) {
      let msg = `HTTP ${resp.status}`;
      try {
        const j = await resp.json();
        if (j.error) msg = j.error;
      } catch {
        // ignore
      }
      throw new Error(`Flash read failed: ${msg}`);
    }
    return new Uint8Array(await resp.arrayBuffer());
  }

  async flashSector(secNum, bytes) {
    const resp = await fetch(`${BRIDGE_URL}/flash-sector?sector=${secNum}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes,
    });
    const j = await resp.json().catch(() => ({}));
    if (!resp.ok || !j.ok) {
      throw new Error(j.error || `Sector ${secNum} write failed (HTTP ${resp.status})`);
    }
    return j;
  }

  /**
   * Full safe upload flow driven right from the webpage + tp_engine.wasm:
   * 1. Reads Sector 7 (64 KB) from handheld via bridge to preserve Instant Play (0x04221E..0x04FFFF).
   * 2. Builds exact 2 MB English flash image inside tp_engine.wasm.
   * 3. Flashes ONLY Sector 1, Sector 7, Sectors 11..N (+1 blank), and Sector 34 (A5 5A 54 50).
   */
  async uploadQuestionsAndEnglish(categories, localeCode = "hu-HU", onProgress = () => {}) {
    if (!this.handheldReady) {
      throw new Error("Handheld is not connected through the local bridge.");
    }

    this.onLog("Step 1/4: Reading existing Sector 7 (64 KB) from handheld to preserve Instant Play data...");
    onProgress(8, "Reading existing Sector 7...");
    const origSec7 = await this.readFlash(0x040000, 0x10000);
    this.wasm.flashView.set(origSec7, 0x040000);

    this.onLog(`Step 2/4: Building 2 MB (${localeCode}) flash layout in WebAssembly (tp_engine.wasm)...`);
    onProgress(18, "Building flash image in WASM...");
    const build = this.wasm.buildFlashImage(categories, localeCode);
    this.onLog(
      `  WASM build OK: ${build.activeMicros} mini-categories, ${build.totalQs} questions, ` +
      `${build.favoritesCount || 0} Favorites presets, Q&A ends 0x${build.qaEndOffset.toString(16)} ` +
      `(Sector ${build.lastQaSector}), magic A55A5450=${build.magicOk}`
    );

    const sectors = [1, 7];
    const qaEndSec = Math.min(33, build.lastQaSector + 1);
    for (let s = 11; s <= qaEndSec; s++) sectors.push(s);
    sectors.push(34);

    this.onLog(`Step 3/4: Flashing ${sectors.length} safe sectors [${sectors.join(", ")}] (Bootloader/ID/Firmware protected)...`);
    for (let i = 0; i < sectors.length; i++) {
      const sec = sectors[i];
      const slice = new Uint8Array(this.wasm.getSectorSlice(sec));
      const pct = Math.round(22 + (i / sectors.length) * 74);
      onProgress(pct, `Flashing Sector ${sec} (${slice.length / 1024} KB)...`);
      await this.flashSector(sec, slice);
      this.onLog(`  [${i + 1}/${sectors.length}] Sector ${sec} written OK (${slice.length / 1024} KB)`);
    }

    onProgress(100, "Upload complete!");
    this.onLog(`Step 4/4: Done! Unplug USB and power-cycle your handheld — language is set to ${localeCode}.`);
    await this.pollStatus(true);
    return { ...build, sectorsWritten: sectors };
  }
}
