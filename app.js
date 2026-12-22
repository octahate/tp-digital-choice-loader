/* Trivial Pursuit: Digital Choice — Custom Question Studio
 * 100% client-side clean-room builder & appbase.bin patcher.
 */

const LIMITS = {
  MIN_CATS: 6,
  MAX_CATS: 96,
  MAX_CAT_NAME: 12,
  MAX_QS_PER_CAT: 50,
  MAX_QA_COMBINED: 160,
  BASE_IMAGE_SIZE: 0x084800, // 542,720 bytes
  TABLE_END: 0x042720,       // End of pointer table / start of Q&A records
  DEFAULT_TABLE_START: 0x042220, // Stock dummy table start (80 x 16 bytes)
  MIN_TABLE_START: 0x040000, // Start of question-bank flash sector
  PTR_BASE: 0x400000,        // Verified 24-bit flash base in appbase.bin
  FLAG_UNUSED: 0x75,         // 'u'
  DELIM_GS: 0x1d,            // ASCII Group Separator
};

const MASTER_COLORS = {
  1: "#e87a24",
  2: "#2b82d9",
  3: "#e3c12b",
  4: "#d94c8e",
  5: "#35a853",
  6: "#8b5cf6",
};

const SAMPLE_PACK = [
  {
    name: "World Geo",
    master: 2,
    questions: [
      { q: "What is the capital city of Hungary?", a: "Budapest" },
      { q: "Which river flows through Vienna, Bratislava, and Budapest?", a: "The Danube" },
      { q: "Which desert covers much of northern Africa?", a: "The Sahara" },
      { q: "What is the smallest country in the world by area?", a: "Vatican City" },
      { q: "Which ocean lies between Europe and North America?", a: "The Atlantic Ocean" },
    ],
  },
  {
    name: "Space",
    master: 5,
    questions: [
      { q: "Which planet is known as the Red Planet?", a: "Mars" },
      { q: "What is the largest planet in our Solar System?", a: "Jupiter" },
      { q: "Which galaxy contains our Solar System?", a: "The Milky Way" },
      { q: "How many minutes does sunlight take to reach Earth, roughly?", a: "About 8 minutes" },
      { q: "Which spacecraft carried the first humans to the Moon?", a: "Apollo 11" },
    ],
  },
  {
    name: "Cinema",
    master: 4,
    questions: [
      { q: "Who directed Jurassic Park and Schindler's List?", a: "Steven Spielberg" },
      { q: "In what year was the original Star Wars film released?", a: "1977" },
      { q: "Which animated film features a clownfish named Marlin?", a: "Finding Nemo" },
      { q: "What is the fictional African nation in Black Panther?", a: "Wakanda" },
      { q: "Which movie won the first Academy Award for Best Picture in 1929?", a: "Wings" },
    ],
  },
  {
    name: "History",
    master: 3,
    questions: [
      { q: "In what year did the Berlin Wall fall?", a: "1989" },
      { q: "Which ancient wonder stood in the harbor of Alexandria?", a: "The Lighthouse of Alexandria" },
      { q: "Who invented the movable-type printing press in Europe?", a: "Johannes Gutenberg" },
      { q: "Which empire built Machu Picchu in the 15th century?", a: "The Inca Empire" },
      { q: "What treaty ended World War I in 1919?", a: "The Treaty of Versailles" },
    ],
  },
  {
    name: "Sports",
    master: 1,
    questions: [
      { q: "How many players per team are on the field in soccer?", a: "11" },
      { q: "In which city were the first modern Olympic Games held?", a: "Athens (1896)" },
      { q: "What is the maximum score on a single turn in bowling?", a: "30 (a strike)" },
      { q: "Which sport uses a shuttlecock?", a: "Badminton" },
      { q: "How many rings are on the Olympic flag?", a: "5" },
    ],
  },
  {
    name: "Tech & Mix",
    master: 6,
    questions: [
      { q: "What does CPU stand for?", a: "Central Processing Unit" },
      { q: "Which company created the original Game Boy in 1989?", a: "Nintendo" },
      { q: "In binary, what is the decimal value of 1010?", a: "10" },
      { q: "What protocol secures standard HTTPS web traffic?", a: "TLS (Transport Layer Security)" },
      { q: "How many bits are in one byte?", a: "8" },
    ],
  },
];

const EN_US_LNG = [
  "Trivial Pursuit Digital Choice, en-US",
  "en-US",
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
].join("\r\n") + "\r\n";

// --- State ---
let categories = [];
let selectedIndex = 0;
let loadedBin = null;

// --- Helpers ---
function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function toAsciiBytes(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code > 127) {
      // Replace smart quotes/dashes gracefully, otherwise '?'
      const ch = str[i];
      if (ch === "\u2018" || ch === "\u2019") code = 0x27;
      else if (ch === "\u201c" || ch === "\u201d") code = 0x22;
      else if (ch === "\u2013" || ch === "\u2014") code = 0x2d;
      else if (ch === "\u2026") { bytes.push(0x2e, 0x2e, 0x2e); continue; }
      else code = 0x3f;
    }
    if (code === LIMITS.DELIM_GS) code = 0x20;
    bytes.push(code);
  }
  return bytes;
}

function validateCategoryName(name) {
  const trimmed = name.trim();
  if (!trimmed) return "Category name cannot be empty.";
  if (trimmed.length > LIMITS.MAX_CAT_NAME) return `Max ${LIMITS.MAX_CAT_NAME} characters (currently ${trimmed.length}).`;
  const longWord = trimmed.split(/\s+/).find((w) => w.length > LIMITS.MAX_CAT_NAME);
  if (longWord) return `Word "${longWord}" exceeds ${LIMITS.MAX_CAT_NAME} characters.`;
  return "";
}

function validateQuestion(item) {
  const q = (item.q || "").trim();
  const a = (item.a || "").trim();
  if (!q) return "Missing question text.";
  if (!a) return "Missing answer text.";
  if (q.length + a.length > LIMITS.MAX_QA_COMBINED) {
    return `Combined Q+A exceeds ${LIMITS.MAX_QA_COMBINED} chars (${q.length + a.length}).`;
  }
  return "";
}

function computeBinaryStats() {
  let totalQs = 0;
  let ptrBytes = 0;
  let recBytes = 0;
  let issues = 0;

  if (categories.length < LIMITS.MIN_CATS || categories.length > LIMITS.MAX_CATS) {
    issues++;
  }

  for (const cat of categories) {
    if (validateCategoryName(cat.name)) issues++;
    if (cat.questions.length > LIMITS.MAX_QS_PER_CAT) issues++;
    totalQs += cat.questions.length;
    ptrBytes += 1 + cat.questions.length * 3;
    for (const item of cat.questions) {
      if (validateQuestion(item)) issues++;
      const qb = toAsciiBytes(item.q.trim()).length;
      const ab = toAsciiBytes(item.a.trim()).length;
      recBytes += 1 + qb + 1 + 1 + ab + 1;
    }
  }

  return {
    cats: categories.length,
    totalQs,
    ptrBytes,
    recBytes,
    totalBytes: ptrBytes + recBytes,
    issues,
  };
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
    localStorage.setItem("tp_dc_categories_v1", JSON.stringify(categories));
  } catch {
    // ignore storage errors
  }
}

function loadFromLocalStorage() {
  try {
    const raw = localStorage.getItem("tp_dc_categories_v1");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore parse errors
  }
  return clone(SAMPLE_PACK);
}

// --- Rendering ---
function updateStats() {
  const s = computeBinaryStats();
  document.getElementById("stat-cats").textContent = s.cats;
  document.getElementById("stat-qs").textContent = s.totalQs;
  document.getElementById("stat-bytes").textContent = formatBytes(s.totalBytes);

  const validEl = document.getElementById("stat-valid");
  const issuesEl = document.getElementById("stat-issues");
  if (s.issues === 0) {
    validEl.textContent = "OK";
    validEl.className = "stat-value ok";
    issuesEl.textContent = "Ready to export";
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

  document.getElementById("sum-cats").textContent = s.cats;
  document.getElementById("sum-qs").textContent = s.totalQs;
  document.getElementById("sum-ptrs").textContent = `${s.ptrBytes.toLocaleString()} B`;
  document.getElementById("sum-recs").textContent = `${s.recBytes.toLocaleString()} B`;
  document.getElementById("sum-total").textContent = `${s.totalBytes.toLocaleString()} B`;
}

function renderCatList() {
  const ul = document.getElementById("cat-list");
  ul.innerHTML = "";
  categories.forEach((cat, idx) => {
    const li = document.createElement("li");
    const hasErr =
      !!validateCategoryName(cat.name) ||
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
    if (!map.has(catName)) map.set(catName, { name: catName, master, questions: [] });
    map.get(catName).questions.push({ q, a });
  }
  return Array.from(map.values());
}

// --- appbase.bin Patcher ---
function buildPatchedAppbase(origBytes, cats, ptrBase = LIMITS.PTR_BASE) {
  if (origBytes.length !== LIMITS.BASE_IMAGE_SIZE) {
    throw new Error(
      `Expected appbase.bin to be ${LIMITS.BASE_IMAGE_SIZE.toLocaleString()} bytes (0x084800), got ${origBytes.length.toLocaleString()} bytes.`
    );
  }
  if (cats.length < LIMITS.MIN_CATS || cats.length > LIMITS.MAX_CATS) {
    throw new Error(`Handheld requires between ${LIMITS.MIN_CATS} and ${LIMITS.MAX_CATS} categories (got ${cats.length}).`);
  }

  // Compute pointer table size
  let tableSize = 0;
  for (const cat of cats) {
    if (cat.questions.length > LIMITS.MAX_QS_PER_CAT) {
      throw new Error(`Category "${cat.name}" has ${cat.questions.length} questions (max ${LIMITS.MAX_QS_PER_CAT}).`);
    }
    tableSize += 1 + cat.questions.length * 3;
  }

  const tableStart = LIMITS.TABLE_END - tableSize;
  if (tableStart < LIMITS.MIN_TABLE_START) {
    throw new Error(`Pointer table (${tableSize} bytes) does not fit before 0x042720.`);
  }

  const out = new Uint8Array(origBytes.length);
  out.set(origBytes);
  // Clear question-bank region (keep firmware < tableStart untouched)
  const clearFrom = Math.min(tableStart, LIMITS.DEFAULT_TABLE_START);
  out.fill(0xff, clearFrom, out.length);

  let tableCursor = tableStart;
  let dataCursor = LIMITS.TABLE_END;
  let totalQs = 0;

  for (const cat of cats) {
    out[tableCursor++] = cat.questions.length & 0xff;
    for (const item of cat.questions) {
      const err = validateQuestion(item);
      if (err) throw new Error(`"${cat.name}": ${err}`);
      const qBytes = toAsciiBytes(item.q.trim());
      const aBytes = toAsciiBytes(item.a.trim());
      const recLen = 1 + qBytes.length + 1 + 1 + aBytes.length + 1;
      if (dataCursor + recLen > out.length) {
        throw new Error("Question bank exceeds appbase.bin size (0x084800).");
      }

      const ptr = ptrBase + dataCursor;
      out[tableCursor++] = ptr & 0xff;
      out[tableCursor++] = (ptr >> 8) & 0xff;
      out[tableCursor++] = (ptr >> 16) & 0xff;

      out[dataCursor++] = LIMITS.FLAG_UNUSED;
      for (const b of qBytes) out[dataCursor++] = b;
      out[dataCursor++] = LIMITS.DELIM_GS;
      out[dataCursor++] = LIMITS.FLAG_UNUSED;
      for (const b of aBytes) out[dataCursor++] = b;
      out[dataCursor++] = LIMITS.DELIM_GS;
      totalQs++;
    }
  }

  return {
    bytes: out,
    tableStart,
    dataStart: LIMITS.TABLE_END,
    dataEnd: dataCursor,
    totalQs,
  };
}

// --- Event Wiring ---
function init() {
  categories = loadFromLocalStorage();
  renderAll();

  // Tabs
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    });
  });

  // Add category
  document.getElementById("btn-add-cat").addEventListener("click", () => {
    if (categories.length >= LIMITS.MAX_CATS) {
      alert(`Maximum of ${LIMITS.MAX_CATS} mini-categories reached.`);
      return;
    }
    categories.push({
      name: `Category ${categories.length + 1}`,
      master: ((categories.length) % 6) + 1,
      questions: [{ q: "Sample question?", a: "Sample answer" }],
    });
    selectedIndex = categories.length - 1;
    saveToLocalStorage();
    renderAll();
  });

  // Delete category
  document.getElementById("btn-del-cat").addEventListener("click", () => {
    if (!categories[selectedIndex]) return;
    categories.splice(selectedIndex, 1);
    saveToLocalStorage();
    renderAll();
  });

  // Category name & master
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

  // Add question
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

  // Load sample
  document.getElementById("btn-load-sample").addEventListener("click", () => {
    categories = clone(SAMPLE_PACK);
    selectedIndex = 0;
    saveToLocalStorage();
    renderAll();
  });

  // Import CSV/JSON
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
    downloadBlob(
      new Blob([JSON.stringify(categories, null, 2)], { type: "application/json" }),
      "tp_digital_choice_en.json"
    );
  });

  document.getElementById("btn-export-csv").addEventListener("click", () => {
    const rows = ["category,master_id,question,answer"];
    for (const cat of categories) {
      for (const item of cat.questions) {
        rows.push([cat.name, cat.master, item.q, item.a].map(csvEscape).join(","));
      }
    }
    downloadBlob(
      new Blob([rows.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" }),
      "tp_digital_choice_en.csv"
    );
  });

  document.getElementById("btn-export-en-lng").addEventListener("click", () => {
    downloadBlob(new Blob([EN_US_LNG], { type: "text/plain" }), "en-US.lng");
  });

  // Dropzone for appbase.bin
  const dz = document.getElementById("bin-dropzone");
  const inputBin = document.getElementById("input-bin");
  const binStatus = document.getElementById("bin-status");
  const patchBtn = document.getElementById("btn-patch-bin");
  const patchLog = document.getElementById("patch-log");

  const handleBinFile = async (file) => {
    if (!file) return;
    const buf = await file.arrayBuffer();
    loadedBin = new Uint8Array(buf);
    dz.classList.add("loaded");
    binStatus.innerHTML = `Loaded <code>${file.name}</code> (${loadedBin.length.toLocaleString()} bytes)`;
    patchBtn.disabled = false;
    patchLog.classList.add("hidden");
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

  patchBtn.addEventListener("click", () => {
    if (!loadedBin) return;
    try {
      const ptrBase = parseInt(document.getElementById("patch-mode").value, 16);
      const result = buildPatchedAppbase(loadedBin, categories, ptrBase);
      patchLog.className = "log-box";
      patchLog.textContent =
        `Built appbase_custom_en.bin (${result.bytes.length.toLocaleString()} bytes)\n` +
        `  Categories:    ${categories.length}\n` +
        `  Questions:     ${result.totalQs}\n` +
        `  Pointer table: 0x${result.tableStart.toString(16).padStart(6, "0")} .. 0x${(result.dataStart - 1).toString(16).padStart(6, "0")}\n` +
        `  Q/A records:   0x${result.dataStart.toString(16).padStart(6, "0")} .. 0x${(result.dataEnd - 1).toString(16).padStart(6, "0")}\n` +
        `  Free space:    ${(result.bytes.length - result.dataEnd).toLocaleString()} bytes (0xFF padded)`;
      downloadBlob(
        new Blob([result.bytes], { type: "application/octet-stream" }),
        "appbase_custom_en.bin"
      );
    } catch (err) {
      patchLog.className = "log-box err";
      patchLog.textContent = `Error: ${err.message}`;
    }
  });
}

document.addEventListener("DOMContentLoaded", init);
