/*
 * Trivial Pursuit: Digital Choice — WebAssembly + Live Local Bridge App
 */

import {
  TPWasmEngine,
  makeLngLines,
  toLatin1Bytes,
} from "./usb.js";
import { TPBridgeClient } from "./bridge.js";
import {
  CLASSIC_TOPICS_OFFLINE,
  fetchAutoTopicsFromOpenTDB,
} from "./topics.js";

const HU_PACK_URL = "./packs/hu_1800_2026.json";

const LIMITS = {
  MIN_CATS: 6,
  MAX_CATS: 96,
  MAX_CAT_NAME: 12,
  MAX_QS_PER_CAT: 50,
  MAX_QA_COMBINED: 160,
};

const MASTER_COLORS = {
  1: "#e87a24",
  2: "#2b82d9",
  3: "#e3c12b",
  4: "#d94c8e",
  5: "#35a853",
  6: "#8b5cf6",
};

// --- State ---
let wasm = null;
let bridge = null;
let categories = [];
let selectedIndex = 0;
let loadedBaseBin = null;
let busy = false;
let lastBridgeStateKey = "";

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function validateCategoryName(name) {
  const trimmed = (name || "").trim();
  if (!trimmed) return "Category name cannot be empty.";
  const byteLen = toLatin1Bytes(trimmed).length;
  if (byteLen > LIMITS.MAX_CAT_NAME) {
    return `Max ${LIMITS.MAX_CAT_NAME} characters (currently ${byteLen}).`;
  }
  const longWord = trimmed.split(/\s+/).find((w) => toLatin1Bytes(w).length > LIMITS.MAX_CAT_NAME);
  if (longWord) return `Word "${longWord}" exceeds ${LIMITS.MAX_CAT_NAME} characters.`;
  return "";
}

function validateQuestion(item) {
  const q = (item.q || "").trim();
  const a = (item.a || "").trim();
  if (!q) return "Missing question text.";
  if (!a) return "Missing answer text.";
  const combined = toLatin1Bytes(q).length + toLatin1Bytes(a).length;
  if (combined > LIMITS.MAX_QA_COMBINED) {
    return `Combined Q+A exceeds ${LIMITS.MAX_QA_COMBINED} chars (${combined}).`;
  }
  return "";
}

function computeStats() {
  let totalQs = 0;
  let qaBytes = 0;
  let issues = 0;

  if (categories.length < LIMITS.MIN_CATS || categories.length > LIMITS.MAX_CATS) {
    issues++;
  }

  for (const cat of categories) {
    if (validateCategoryName(cat.name)) issues++;
    if (!cat.questions.length || cat.questions.length > LIMITS.MAX_QS_PER_CAT) issues++;
    totalQs += cat.questions.length;
    qaBytes += 151;
    for (const item of cat.questions) {
      if (validateQuestion(item)) issues++;
      qaBytes += toLatin1Bytes((item.q || "").trim()).length + 1;
      qaBytes += toLatin1Bytes((item.a || "").trim()).length + 1;
    }
  }

  return { cats: categories.length, totalQs, qaBytes, issues };
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KB`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function saveToLocalStorage() {
  try {
    localStorage.setItem("tp_dc_categories_v2", JSON.stringify(categories));
  } catch {
    // ignore
  }
}

function loadFromLocalStorage() {
  try {
    const raw = localStorage.getItem("tp_dc_categories_v2");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore
  }
  return clone(CLASSIC_TOPICS_OFFLINE);
}

function appendUsbLog(msg, isError = false) {
  const box = document.getElementById("usb-log");
  const ts = new Date().toLocaleTimeString();
  box.textContent += `\n[${ts}] ${msg}`;
  box.scrollTop = box.scrollHeight;
  if (isError) box.classList.add("err");
  else box.classList.remove("err");
}

function setUsbProgress(pct, text) {
  const wrap = document.getElementById("usb-progress-wrap");
  wrap.classList.remove("hidden");
  document.getElementById("usb-progress-fill").style.width = `${Math.max(0, Math.min(100, pct))}%`;
  document.getElementById("usb-progress-text").textContent = text;
}

function updateBridgeUi() {
  const online = !!bridge && bridge.bridgeOnline;
  const ready = !!bridge && bridge.handheldReady;
  const st = bridge ? bridge.status : null;
  const stats = computeStats();
  const packValid = stats.issues === 0;

  const bridgeBadge = document.getElementById("bridge-badge");
  const usbBadge = document.getElementById("usb-badge");
  const dot = document.getElementById("usb-dot");
  const box = document.getElementById("device-box");
  const title = document.getElementById("usb-status-title");
  const sub = document.getElementById("usb-status-sub");
  const setupCard = document.getElementById("bridge-setup");

  if (online) {
    bridgeBadge.textContent = `Bridge: Online (v${st.version || "1.0"})`;
    bridgeBadge.className = "badge badge-ok";
    setupCard.classList.add("hidden");
  } else {
    bridgeBadge.textContent = "Bridge: Offline";
    bridgeBadge.className = "badge badge-muted";
    setupCard.classList.remove("hidden");
  }

  if (ready) {
    usbBadge.textContent = `Handheld: ${st.device} (SITRONIXTM)`;
    usbBadge.className = "badge badge-ok";
    dot.className = "dot ok";
    box.className = "device-box connected";
    title.textContent = `Connected: Hasbro Trivial Pursuit (${st.device})`;
    sub.textContent =
      `Verified ${st.signature || "SITRONIXTM"} (${st.fs || "USB"}) · ` +
      `Current language: ${st.locale || "(blank)"} · Active categories: ${st.active_micros ?? 0}`;
  } else if (online) {
    usbBadge.textContent = st.usb_present ? "Handheld: USB seen (check power/sudo)" : "Handheld: Plug in USB";
    usbBadge.className = "badge badge-muted";
    dot.className = "dot warn";
    box.className = "device-box";
    title.textContent = st.error ? "Bridge running — action needed" : "Bridge running — plug in & power ON handheld";
    sub.textContent = st.error || "Waiting for USB 3078:c081 block device (/dev/sdX)…";
  } else {
    usbBadge.textContent = "Handheld: Not detected";
    usbBadge.className = "badge badge-muted";
    dot.className = "dot";
    box.className = "device-box";
    title.textContent = "Waiting for local bridge (127.0.0.1:47307)…";
    sub.innerHTML = 'Target handheld: <code>3078:c081</code> · start <code>tp_bridge.py</code> below to auto-connect';
  }

  // Log transitions cleanly once
  const stateKey = `${online}|${ready}|${st?.device || ""}|${st?.locale || ""}|${st?.error || ""}`;
  if (stateKey !== lastBridgeStateKey) {
    lastBridgeStateKey = stateKey;
    if (ready) {
      appendUsbLog(
        `Auto-connected to ${st.device} (${st.signature}, locale=${st.locale}, active categories=${st.active_micros}). Ready to flash!`
      );
    } else if (online && st?.error) {
      appendUsbLog(`Bridge: ${st.error}`, true);
    } else if (online) {
      appendUsbLog("Local bridge online at http://127.0.0.1:47307 — waiting for handheld (3078:c081)...");
    }
  }

  document.getElementById("btn-reprobe").disabled = busy || !online;
  document.getElementById("btn-usb-auto-hu").disabled = busy || !ready || !wasm;
  document.getElementById("btn-usb-upload").disabled = busy || !ready || !wasm || !packValid;
  document.getElementById("btn-usb-auto-classic").disabled = busy || !ready || !wasm;
  document.getElementById("btn-usb-backup-sec7").disabled = busy || !ready || !wasm;
  document.getElementById("btn-usb-backup-full").disabled = busy || !ready || !wasm;
}

// --- Rendering ---
function updateStats() {
  const s = computeStats();
  document.getElementById("stat-cats").textContent = s.cats;
  document.getElementById("stat-qs").textContent = s.totalQs;
  document.getElementById("stat-bytes").textContent = formatBytes(s.qaBytes);

  const validEl = document.getElementById("stat-valid");
  const issuesEl = document.getElementById("stat-issues");
  if (s.issues === 0) {
    validEl.textContent = "OK";
    validEl.className = "stat-value ok";
    issuesEl.textContent = "Ready to flash or export";
  } else {
    validEl.textContent = `${s.issues} issue${s.issues === 1 ? "" : "s"}`;
    validEl.className = "stat-value err";
    issuesEl.textContent =
      s.cats < LIMITS.MIN_CATS
        ? `Need at least ${LIMITS.MIN_CATS} categories`
        : s.cats > LIMITS.MAX_CATS
        ? `Max ${LIMITS.MAX_CATS} categories`
        : "Check highlighted entries";
  }

  document.getElementById("usb-stat-cats").textContent = s.cats;
  document.getElementById("usb-stat-qs").textContent = s.totalQs;
  document.getElementById("usb-stat-valid").textContent = s.issues === 0 ? "OK" : `${s.issues} err`;

  document.getElementById("sum-cats").textContent = s.cats;
  document.getElementById("sum-qs").textContent = s.totalQs;
  document.getElementById("sum-total").textContent = `${s.qaBytes.toLocaleString()} B`;

  updateBridgeUi();
}

function renderCatList() {
  const ul = document.getElementById("cat-list");
  ul.innerHTML = "";
  categories.forEach((cat, idx) => {
    const li = document.createElement("li");
    const hasErr =
      !!validateCategoryName(cat.name) ||
      !cat.questions.length ||
      cat.questions.length > LIMITS.MAX_QS_PER_CAT ||
      cat.questions.some((q) => !!validateQuestion(q));
    li.className = `cat-item${idx === selectedIndex ? " active" : ""}${hasErr ? " has-err" : ""}`;
    li.innerHTML = `
      <span class="cat-item-left">
        <span class="cat-dot" style="background:${MASTER_COLORS[cat.master] || MASTER_COLORS[6]}"></span>
        <span class="cat-item-name"></span>
      </span>
      <span class="cat-item-count">${cat.questions.length} Q</span>
    `;
    li.querySelector(".cat-item-name").textContent = cat.name || "(untitled)";
    li.addEventListener("click", () => {
      selectedIndex = idx;
      renderAll();
    });
    ul.appendChild(li);
  });
}

function renderCatEditor() {
  const empty = document.getElementById("cat-empty");
  const form = document.getElementById("cat-form");
  const cat = categories[selectedIndex];
  if (!cat) {
    empty.classList.remove("hidden");
    form.classList.add("hidden");
    return;
  }
  empty.classList.add("hidden");
  form.classList.remove("hidden");

  const nameInput = document.getElementById("cat-name");
  nameInput.value = cat.name;
  const err = validateCategoryName(cat.name);
  const countEl = document.getElementById("cat-name-count");
  countEl.textContent = `${cat.name.trim().length}/${LIMITS.MAX_CAT_NAME}`;
  countEl.className = `limit${err ? " over" : ""}`;
  document.getElementById("cat-name-err").textContent = err;

  document.getElementById("cat-master").value = String(cat.master || 6);
  document.getElementById("cat-q-count").textContent = `(${cat.questions.length} / ${LIMITS.MAX_QS_PER_CAT})`;

  const qList = document.getElementById("q-list");
  qList.innerHTML = "";
  cat.questions.forEach((item, qi) => {
    const qErr = validateQuestion(item);
    const combined = (item.q || "").trim().length + (item.a || "").trim().length;
    const card = document.createElement("div");
    card.className = `q-card${qErr ? " has-err" : ""}`;
    card.innerHTML = `
      <div class="q-card-head">
        <span>Q${qi + 1} · <span class="limit${combined > LIMITS.MAX_QA_COMBINED ? " over" : ""}">${combined}/${LIMITS.MAX_QA_COMBINED} chars</span></span>
        <button class="btn btn-ghost btn-sm" data-del="${qi}">Remove</button>
      </div>
      <div class="q-inputs">
        <div class="field">
          <label>Question</label>
          <textarea rows="2" data-field="q" placeholder="Enter question text"></textarea>
        </div>
        <div class="field">
          <label>Answer</label>
          <textarea rows="2" data-field="a" placeholder="Enter answer text"></textarea>
        </div>
      </div>
      ${qErr ? `<small class="field-err">${qErr}</small>` : ""}
    `;
    const qTa = card.querySelector('textarea[data-field="q"]');
    const aTa = card.querySelector('textarea[data-field="a"]');
    qTa.value = item.q;
    aTa.value = item.a;

    const handleChange = () => {
      item.q = qTa.value;
      item.a = aTa.value;
      saveToLocalStorage();
      const c = item.q.trim().length + item.a.trim().length;
      const errNow = validateQuestion(item);
      card.className = `q-card${errNow ? " has-err" : ""}`;
      const lim = card.querySelector(".limit");
      lim.textContent = `${c}/${LIMITS.MAX_QA_COMBINED} chars`;
      lim.className = `limit${c > LIMITS.MAX_QA_COMBINED ? " over" : ""}`;
      let errEl = card.querySelector(".field-err");
      if (errNow) {
        if (!errEl) {
          errEl = document.createElement("small");
          errEl.className = "field-err";
          card.appendChild(errEl);
        }
        errEl.textContent = errNow;
      } else if (errEl) {
        errEl.remove();
      }
      renderCatList();
      updateStats();
    };
    qTa.addEventListener("input", handleChange);
    aTa.addEventListener("input", handleChange);
    card.querySelector("[data-del]").addEventListener("click", () => {
      cat.questions.splice(qi, 1);
      saveToLocalStorage();
      renderAll();
    });
    qList.appendChild(card);
  });
}

function renderAll() {
  if (selectedIndex >= categories.length) selectedIndex = Math.max(0, categories.length - 1);
  renderCatList();
  renderCatEditor();
  updateStats();
}

// --- CSV Import / Export ---
function csvEscape(s) {
  const str = String(s ?? "");
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function importCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (!lines.length) return [];
  const start = lines[0].toLowerCase().includes("question") ? 1 : 0;
  const map = new Map();
  for (let i = start; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < 3) continue;
    const catName = cols[0].trim();
    const master = Number(cols[1]) >= 1 && Number(cols[1]) <= 6 ? Number(cols[1]) : 6;
    const q = cols[2].trim();
    const a = (cols[3] || "").trim();
    if (!map.has(catName)) map.set(catName, { name: catName, master, sub: "Custom", questions: [] });
    map.get(catName).questions.push({ q, a });
  }
  return Array.from(map.values());
}

// --- Init ---
async function init() {
  categories = loadFromLocalStorage();
  renderAll();

  const wasmBadge = document.getElementById("wasm-badge");
  try {
    wasm = await TPWasmEngine.load("./tp_engine.wasm");
    wasmBadge.textContent = "WASM: Ready";
    wasmBadge.className = "badge badge-ok";
    bridge = new TPBridgeClient(wasm, (msg) => appendUsbLog(msg));

    // Poll localhost bridge immediately and every 2.5s when idle
    await bridge.pollStatus(false);
    updateBridgeUi();
    setInterval(async () => {
      if (busy || !bridge) return;
      await bridge.pollStatus(false);
      updateBridgeUi();
    }, 2500);
  } catch (err) {
    wasmBadge.textContent = "WASM: Error";
    wasmBadge.className = "badge badge-muted";
    appendUsbLog(`Failed to load tp_engine.wasm: ${err.message}`, true);
  }
  updateBridgeUi();

  // Tabs
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    });
  });

  // Copy 1-line bridge command
  document.getElementById("btn-copy-cmd").addEventListener("click", async () => {
    const cmd = document.getElementById("bridge-cmd").textContent.trim();
    try {
      await navigator.clipboard.writeText(cmd);
      const btn = document.getElementById("btn-copy-cmd");
      const orig = btn.textContent;
      btn.textContent = "Copied!";
      setTimeout(() => (btn.textContent = orig), 1500);
    } catch {
      prompt("Copy and paste this command into your terminal:", cmd);
    }
  });

  // Manual check / re-probe
  const doProbe = async (force) => {
    if (!bridge || busy) return;
    busy = true;
    updateBridgeUi();
    try {
      await bridge.pollStatus(force);
    } finally {
      busy = false;
      updateBridgeUi();
    }
  };
  document.getElementById("btn-bridge-check").addEventListener("click", () => doProbe(true));
  document.getElementById("btn-reprobe").addEventListener("click", () => doProbe(true));

  // Upload current questions & set English
  document.getElementById("btn-usb-upload").addEventListener("click", async () => {
    if (!bridge || !bridge.handheldReady) return;
    const locale = document.getElementById("locale-select").value;
    busy = true;
    updateBridgeUi();
    try {
      await bridge.uploadQuestionsAndEnglish(categories, locale, setUsbProgress);
    } catch (err) {
      appendUsbLog(`Upload failed: ${err.message}`, true);
      setUsbProgress(0, `Error: ${err.message}`);
    } finally {
      busy = false;
      updateBridgeUi();
    }
  });

  const fetchHungarian1200 = async () => {
    const resp = await fetch(HU_PACK_URL, { cache: "no-cache" });
    if (!resp.ok) throw new Error(`Failed to load Hungarian 1800 pack (HTTP ${resp.status})`);
    const data = await resp.json();
    if (!Array.isArray(data) || data.length < 6) {
      throw new Error("Invalid Hungarian 1800 pack format.");
    }
    return data;
  };

  // One-Click: Load Magyar 1800 (2026) & Flash (hu-HU)
  document.getElementById("btn-usb-auto-hu").addEventListener("click", async () => {
    if (!bridge || !bridge.handheldReady) return;
    busy = true;
    updateBridgeUi();
    try {
      setUsbProgress(4, "Loading Magyar 1800 (2026) pack...");
      appendUsbLog("Loading Magyar 1800 (2026) curated Hungarian pack (36 decks, 1,800 questions, 6 Kedvencek presets)...");
      categories = await fetchHungarian1200();
      selectedIndex = 0;
      document.getElementById("locale-select").value = "hu-HU";
      saveToLocalStorage();
      renderAll();

      await bridge.uploadQuestionsAndEnglish(categories, "hu-HU", setUsbProgress);
    } catch (err) {
      appendUsbLog(`Hungarian 1800 upload failed: ${err.message}`, true);
      setUsbProgress(0, `Error: ${err.message}`);
    } finally {
      busy = false;
      updateBridgeUi();
    }
  });

  // One-Click: Load All 6 Classic Categories (120 Q) & Upload
  document.getElementById("btn-usb-auto-classic").addEventListener("click", async () => {
    if (!bridge || !bridge.handheldReady) return;
    categories = clone(CLASSIC_TOPICS_OFFLINE);
    selectedIndex = 0;
    const localeEl = document.getElementById("locale-select");
    if (localeEl.value === "hu-HU") localeEl.value = "en-US";
    saveToLocalStorage();
    renderAll();

    const locale = localeEl.value;
    busy = true;
    updateBridgeUi();
    try {
      appendUsbLog(`Loaded all 12 classic Trivial Pursuit English categories (120 questions). Starting flash (${locale})...`);
      await bridge.uploadQuestionsAndEnglish(categories, locale, setUsbProgress);
    } catch (err) {
      appendUsbLog(`Auto-upload failed: ${err.message}`, true);
      setUsbProgress(0, `Error: ${err.message}`);
    } finally {
      busy = false;
      updateBridgeUi();
    }
  });

  // Backup Sector 7 (64 KB)
  document.getElementById("btn-usb-backup-sec7").addEventListener("click", async () => {
    if (!bridge || !bridge.handheldReady) return;
    busy = true;
    updateBridgeUi();
    try {
      setUsbProgress(25, "Reading Sector 7 (64 KB) from handheld...");
      appendUsbLog("Backing up Sector 7 (0x040000, 64 KB)...");
      const sec7 = await bridge.readFlash(0x040000, 0x10000);
      setUsbProgress(100, "Sector 7 backup downloaded!");
      downloadBlob(new Blob([sec7], { type: "application/octet-stream" }), "tp_handheld_sector7_backup.bin");
      appendUsbLog("Downloaded tp_handheld_sector7_backup.bin (65,536 bytes).");
    } catch (err) {
      appendUsbLog(`Backup failed: ${err.message}`, true);
      setUsbProgress(0, `Error: ${err.message}`);
    } finally {
      busy = false;
      updateBridgeUi();
    }
  });

  // Backup Full 2 MB Flash
  document.getElementById("btn-usb-backup-full").addEventListener("click", async () => {
    if (!bridge || !bridge.handheldReady) return;
    busy = true;
    updateBridgeUi();
    try {
      appendUsbLog("Backing up full 2 MB flash in 256 KB chunks...");
      const full = new Uint8Array(0x200000);
      const step = 0x40000; // 256 KB per request for smooth progress bar
      for (let off = 0; off < 0x200000; off += step) {
        const pct = Math.round((off / 0x200000) * 100);
        setUsbProgress(pct, `Backing up flash (${off / 1024}/2048 KB)...`);
        const chunk = await bridge.readFlash(off, step);
        full.set(chunk, off);
      }
      setUsbProgress(100, "Full 2 MB flash backup downloaded!");
      downloadBlob(new Blob([full], { type: "application/octet-stream" }), "tp_handheld_full_2mb_backup.bin");
      appendUsbLog("Downloaded tp_handheld_full_2mb_backup.bin (2,097,152 bytes).");
    } catch (err) {
      appendUsbLog(`Full backup failed: ${err.message}`, true);
      setUsbProgress(0, `Error: ${err.message}`);
    } finally {
      busy = false;
      updateBridgeUi();
    }
  });

  // Load Magyar 1800 (2026) into Editor
  document.getElementById("btn-load-hu-1200").addEventListener("click", async () => {
    const btn = document.getElementById("btn-load-hu-1200");
    btn.disabled = true;
    try {
      const huPack = await fetchHungarian1200();
      categories = huPack;
      selectedIndex = 0;
      document.getElementById("locale-select").value = "hu-HU";
      saveToLocalStorage();
      renderAll();
      const totalQ = huPack.reduce((s, c) => s + c.questions.length, 0);
      appendUsbLog(`Loaded Magyar 1800 (2026): ${huPack.length} decks (${totalQ} Hungarian questions) + locale set to hu-HU.`);
    } catch (err) {
      appendUsbLog(`Failed loading Magyar 1800 pack: ${err.message}`, true);
    } finally {
      btn.disabled = false;
    }
  });

  // Offline Classic 12 loader
  const loadClassicOffline = () => {
    categories = clone(CLASSIC_TOPICS_OFFLINE);
    selectedIndex = 0;
    const localeEl = document.getElementById("locale-select");
    if (localeEl.value === "hu-HU") localeEl.value = "en-US";
    saveToLocalStorage();
    renderAll();
    appendUsbLog("Loaded 12 classic Trivial Pursuit English categories (120 questions).");
  };
  document.getElementById("btn-load-classic-offline").addEventListener("click", loadClassicOffline);
  document.getElementById("btn-load-sample").addEventListener("click", loadClassicOffline);

  // Live OpenTDB Auto-Topic Fetcher
  document.getElementById("btn-fetch-opentdb").addEventListener("click", async () => {
    const btn = document.getElementById("btn-fetch-opentdb");
    const count = Number(document.getElementById("opentdb-count").value) || 15;
    const wrap = document.getElementById("opentdb-progress-wrap");
    const fill = document.getElementById("opentdb-progress-fill");
    const text = document.getElementById("opentdb-progress-text");

    btn.disabled = true;
    wrap.classList.remove("hidden");
    try {
      const fetched = await fetchAutoTopicsFromOpenTDB(count, (done, total, msg) => {
        fill.style.width = `${Math.round((done / total) * 100)}%`;
        text.textContent = msg;
      });
      if (fetched.length < 6) {
        throw new Error(`Only ${fetched.length} categories returned; need at least 6.`);
      }
      categories = fetched;
      selectedIndex = 0;
      saveToLocalStorage();
      renderAll();
      const totalQ = fetched.reduce((s, c) => s + c.questions.length, 0);
      appendUsbLog(`Fetched ${fetched.length} fresh OpenTDB categories (${totalQ} English questions) across all 6 classic colors!`);
    } catch (err) {
      text.textContent = `Fetch error: ${err.message}`;
      appendUsbLog(`OpenTDB fetch error: ${err.message}`, true);
    } finally {
      btn.disabled = false;
    }
  });

  // Editor actions
  document.getElementById("btn-add-cat").addEventListener("click", () => {
    if (categories.length >= LIMITS.MAX_CATS) {
      alert(`Maximum of ${LIMITS.MAX_CATS} mini-categories reached.`);
      return;
    }
    categories.push({
      name: `Category ${categories.length + 1}`,
      master: (categories.length % 6) + 1,
      sub: "Custom",
      questions: [{ q: "Sample question?", a: "Sample answer" }],
    });
    selectedIndex = categories.length - 1;
    saveToLocalStorage();
    renderAll();
  });

  document.getElementById("btn-del-cat").addEventListener("click", () => {
    if (!categories[selectedIndex]) return;
    categories.splice(selectedIndex, 1);
    saveToLocalStorage();
    renderAll();
  });

  document.getElementById("cat-name").addEventListener("input", (e) => {
    const cat = categories[selectedIndex];
    if (!cat) return;
    cat.name = e.target.value;
    const err = validateCategoryName(cat.name);
    const countEl = document.getElementById("cat-name-count");
    countEl.textContent = `${cat.name.trim().length}/${LIMITS.MAX_CAT_NAME}`;
    countEl.className = `limit${err ? " over" : ""}`;
    document.getElementById("cat-name-err").textContent = err;
    saveToLocalStorage();
    renderCatList();
    updateStats();
  });

  document.getElementById("cat-master").addEventListener("change", (e) => {
    const cat = categories[selectedIndex];
    if (!cat) return;
    cat.master = Number(e.target.value);
    saveToLocalStorage();
    renderCatList();
  });

  document.getElementById("btn-add-q").addEventListener("click", () => {
    const cat = categories[selectedIndex];
    if (!cat) return;
    if (cat.questions.length >= LIMITS.MAX_QS_PER_CAT) {
      alert(`Maximum of ${LIMITS.MAX_QS_PER_CAT} questions per category.`);
      return;
    }
    cat.questions.push({ q: "", a: "" });
    saveToLocalStorage();
    renderAll();
  });

  document.getElementById("input-import").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    try {
      let imported;
      if (file.name.toLowerCase().endsWith(".json")) {
        imported = JSON.parse(text);
        if (!Array.isArray(imported)) throw new Error("JSON must be an array of categories.");
      } else {
        imported = importCsv(text);
      }
      if (!imported.length) throw new Error("No categories found in file.");
      categories = imported;
      selectedIndex = 0;
      saveToLocalStorage();
      renderAll();
    } catch (err) {
      alert(`Import failed: ${err.message}`);
    }
    e.target.value = "";
  });

  // Exports
  document.getElementById("btn-export-json").addEventListener("click", () => {
    const locale = document.getElementById("locale-select").value;
    downloadBlob(
      new Blob([JSON.stringify(categories, null, 2)], { type: "application/json" }),
      `tp_digital_choice_${locale}.json`
    );
  });

  document.getElementById("btn-export-csv").addEventListener("click", () => {
    const locale = document.getElementById("locale-select").value;
    const rows = ["category,master_id,question,answer"];
    for (const cat of categories) {
      for (const item of cat.questions) {
        rows.push([cat.name, cat.master, item.q, item.a].map(csvEscape).join(","));
      }
    }
    downloadBlob(
      new Blob([rows.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" }),
      `tp_digital_choice_${locale}.csv`
    );
  });

  document.getElementById("btn-export-en-lng").addEventListener("click", () => {
    const locale = document.getElementById("locale-select").value;
    const content = makeLngLines(locale).join("\r\n") + "\r\n";
    downloadBlob(new Blob([content], { type: "text/plain" }), `${locale}.lng`);
  });

  // Offline 2 MB WASM Flash Builder
  const dz = document.getElementById("bin-dropzone");
  const inputBin = document.getElementById("input-bin");
  const binStatus = document.getElementById("bin-status");
  const patchLog = document.getElementById("patch-log");

  const handleBinFile = async (file) => {
    if (!file) return;
    loadedBaseBin = new Uint8Array(await file.arrayBuffer());
    dz.classList.add("loaded");
    binStatus.innerHTML = `Base image loaded: <code>${file.name}</code> (${loadedBaseBin.length.toLocaleString()} bytes)`;
  };

  dz.addEventListener("click", () => inputBin.click());
  inputBin.addEventListener("change", (e) => handleBinFile(e.target.files?.[0]));
  dz.addEventListener("dragover", (e) => {
    e.preventDefault();
    dz.classList.add("dragover");
  });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    handleBinFile(e.dataTransfer?.files?.[0]);
  });

  document.getElementById("btn-patch-bin").addEventListener("click", () => {
    if (!wasm) return;
    try {
      const locale = document.getElementById("locale-select").value;
      if (loadedBaseBin) {
        wasm.loadBaseImage(loadedBaseBin);
      } else {
        wasm.ex.flash_clear_all();
      }
      const res = wasm.buildFlashImage(categories, locale);
      const outCopy = new Uint8Array(wasm.flashView);

      patchLog.className = "log-box";
      patchLog.textContent =
        `Built tp_custom_${locale}_2mb.bin (2,097,152 bytes via tp_engine.wasm)\n` +
        `  Locale:           ${locale} (28 UI strings + 6 master categories)\n` +
        `  Mini-Categories:  ${res.activeMicros}\n` +
        `  Favorites Sets:   ${res.favoritesCount || 0}\n` +
        `  Total Questions:  ${res.totalQs}\n` +
        `  Q&A Region:       0x083d18 .. 0x${(res.qaEndOffset - 1).toString(16)} (Sectors 11..${res.lastQaSector})\n` +
        `  Sector 34 Magic:  0x1FFFFC = A5 5A 54 50 (${res.magicOk ? "VALID" : "MISSING"})\n` +
        `  Base Firmware:    ${loadedBaseBin ? `Preserved from ${loadedBaseBin.length.toLocaleString()} B base file` : "0xFF (Q&A + UI sectors only)"}`;

      downloadBlob(
        new Blob([outCopy], { type: "application/octet-stream" }),
        `tp_custom_${locale}_2mb.bin`
      );
    } catch (err) {
      patchLog.className = "log-box err";
      patchLog.textContent = `Error: ${err.message}`;
    }
  });
}

document.addEventListener("DOMContentLoaded", init);
