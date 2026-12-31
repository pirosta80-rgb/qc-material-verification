/**
 * QC Material Verification - app.js
 * Pencarian 1 input (Material No., Unique No., Deskripsi) + type-suggest
 * Single Source of Truth: engineering_master.csv
 */

// ---------------------------------------------------------------------------
// 1. INDEX DATA DI MEMORI (O(1) LOOKUP)
// ---------------------------------------------------------------------------
const engMap = new Map();     // MATERIAL_NO -> { material_no, description }
const qcByUnMap = new Map();  // UNIQUE_NO   -> baris qc_incoming.csv
const qcByMatMap = new Map(); // MATERIAL_NO -> Array baris qc_incoming.csv

let searchIndex = [];      // Gabungan UN & Material No. untuk type-suggest
let activeSuggestIdx = -1; // Indeks saran aktif (navigasi keyboard)
let debounceTimer = null;

const searchForm = document.getElementById('searchForm');
const queryInput = document.getElementById('queryInput');
const suggestionsBox = document.getElementById('suggestionsBox');
const clearBtn = document.getElementById('clearBtn');

// ---------------------------------------------------------------------------
// 2. PARSER CSV (SUPPORT TANDA KUTIP & KOMA DI DALAM TEKS)
// ---------------------------------------------------------------------------
function parseCSV(text) {
  const rows = [];
  let row = [];
  let val = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (ch === '"' && inQuotes && next === '"') {
      val += '"';
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === ',' && !inQuotes) {
      row.push(val);
      val = '';
      continue;
    }
    if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && next === '\n') i++;
      row.push(val);
      val = '';
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      continue;
    }
    val += ch;
  }

  if (val.length > 0 || row.length > 0) {
    row.push(val);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  }
  if (rows.length === 0) return [];

  const headers = rows.shift().map((h) => h.trim());
  return rows.map((r) => {
    const obj = {};
    headers.forEach((header, idx) => {
      obj[header] = (r[idx] ?? '').trim();
    });
    return obj;
  });
}

// ---------------------------------------------------------------------------
// 3. ESCAPE HTML
// ---------------------------------------------------------------------------
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------------------------------------------------------------------------
// 4. MEMUAT CSV & MEMBANGUN INDEX
// ---------------------------------------------------------------------------
function buildSearchIndex() {
  const list = [];

  for (const [unKey, item] of qcByUnMap.entries()) {
    const matKey = (item.material_no || '').trim().toUpperCase();
    const engRef = engMap.get(matKey);
    const desc = engRef ? engRef.description : item.spec_grade;

    list.push({
      type: 'UN',
      value: item.unique_no || unKey,
      searchText: `${unKey} ${matKey} ${desc} ${item.heat_no || ''}`.toUpperCase(),
      sub: `${matKey || '-'} • ${desc || '-'}`
    });
  }

  for (const [matKey, item] of engMap.entries()) {
    list.push({
      type: 'MAT',
      value: item.material_no || matKey,
      searchText: `${matKey} ${item.description || ''}`.toUpperCase(),
      sub: item.description || '-'
    });
  }

  searchIndex = list;
}

async function initData() {
  const metaEl = document.getElementById('metaInfo');

  try {
    const [engRes, qcRes] = await Promise.all([
      fetch('./engineering_master.csv', { cache: 'no-store' }),
      fetch('./qc_incoming.csv', { cache: 'no-store' })
    ]);

    if (!engRes.ok || !qcRes.ok) {
      throw new Error('File CSV gagal dimuat.');
    }

    const [engText, qcText] = await Promise.all([engRes.text(), qcRes.text()]);
    const engRows = parseCSV(engText);
    const qcRows = parseCSV(qcText);

    for (const r of engRows) {
      const matKey = (r.material_no || '').trim().toUpperCase();
      if (matKey && !engMap.has(matKey)) engMap.set(matKey, r);
    }

    for (const r of qcRows) {
      const unKey = (r.unique_no || '').trim().toUpperCase();
      const matKey = (r.material_no || '').trim().toUpperCase();

      if (unKey) qcByUnMap.set(unKey, r);
      if (matKey) {
        if (!qcByMatMap.has(matKey)) qcByMatMap.set(matKey, []);
        qcByMatMap.get(matKey).push(r);
      }
    }

    buildSearchIndex();
    metaEl.textContent = `Master Engineering: ${engMap.size.toLocaleString('id-ID')} material | QC Incoming: ${qcByUnMap.size.toLocaleString('id-ID')} UN`;
  } catch (err) {
    metaEl.textContent = `Error: ${err.message}`;
  }
}

// ---------------------------------------------------------------------------
// 5. TYPE-SUGGEST (AUTOCOMPLETE)
// ---------------------------------------------------------------------------
function hideSuggestions() {
  suggestionsBox.classList.remove('show');
  suggestionsBox.innerHTML = '';
  activeSuggestIdx = -1;
}

function renderSuggestions(query) {
  const q = query.trim().toUpperCase();
  if (q.length < 2 || searchIndex.length === 0) {
    hideSuggestions();
    return;
  }

  const starts = [];
  const contains = [];

  for (const entry of searchIndex) {
    if (entry.value.toUpperCase().startsWith(q)) {
      starts.push(entry);
    } else if (entry.searchText.includes(q)) {
      contains.push(entry);
    }
    if (starts.length >= 8) break;
  }

  const matches = [...starts, ...contains].slice(0, 8);
  if (matches.length === 0) {
    hideSuggestions();
    return;
  }

  activeSuggestIdx = -1;
  suggestionsBox.innerHTML = matches.map((m, idx) => `
    <div class="suggestion-item" role="option" data-idx="${idx}" data-value="${esc(m.value)}">
      <div class="suggestion-top">
        <span class="tag ${m.type === 'UN' ? 'tag-un' : 'tag-mat'}">${m.type}</span>
        <span>${esc(m.value)}</span>
      </div>
      <div class="suggestion-sub">${esc(m.sub)}</div>
    </div>
  `).join('');

  suggestionsBox.classList.add('show');
}

queryInput.addEventListener('input', () => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => renderSuggestions(queryInput.value), 150);
});

suggestionsBox.addEventListener('click', (e) => {
  const item = e.target.closest('.suggestion-item');
  if (!item) return;
  queryInput.value = item.dataset.value;
  hideSuggestions();
  searchForm.requestSubmit();
});

queryInput.addEventListener('keydown', (e) => {
  const items = suggestionsBox.querySelectorAll('.suggestion-item');
  if (!suggestionsBox.classList.contains('show') || items.length === 0) return;

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    activeSuggestIdx = (activeSuggestIdx + 1) % items.length;
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    activeSuggestIdx = (activeSuggestIdx - 1 + items.length) % items.length;
  } else if (e.key === 'Enter' && activeSuggestIdx >= 0) {
    e.preventDefault();
    queryInput.value = items[activeSuggestIdx].dataset.value;
    hideSuggestions();
    searchForm.requestSubmit();
    return;
  } else if (e.key === 'Escape') {
    hideSuggestions();
    return;
  } else {
    return;
  }

  items.forEach((el, i) => el.classList.toggle('active', i === activeSuggestIdx));
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-box')) hideSuggestions();
});

// ---------------------------------------------------------------------------
// 6. RENDER & VERIFIKASI HASIL
// ---------------------------------------------------------------------------
function renderResult(statusClass, title, bodyHtml) {
  const box = document.getElementById('resultBox');
  box.className = `result ${statusClass}`;
  box.innerHTML = `<div class="badge">${title}</div><div class="kv">${bodyHtml}</div>`;
}

// Urutkan Unique No. berdasarkan 2 angka tahun di depan (terbaru ke terlama),
// lalu urutan kode/nomor di belakangnya secara natural.
function sortLotsByYearDesc(lots) {
  return [...lots].sort((a, b) => {
    const unA = (a.unique_no || '').trim().toUpperCase();
    const unB = (b.unique_no || '').trim().toUpperCase();

    const yearA = parseInt(unA.slice(0, 2), 10);
    const yearB = parseInt(unB.slice(0, 2), 10);

    // Bandingkan 2 digit tahun terlebih dahulu (descending: 26 -> 25 -> 24)
    const validA = Number.isFinite(yearA);
    const validB = Number.isFinite(yearB);
    if (validA && validB && yearA !== yearB) {
      return yearB - yearA;
    }
    if (validA !== validB) {
      return validA ? -1 : 1;
    }

    // Jika tahun sama, urutkan sisanya secara natural (descending)
    return unB.localeCompare(unA, undefined, { numeric: true });
  });
}

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  hideSuggestions();

  const query = queryInput.value.trim().toUpperCase();
  if (!query) return;

  // Skenario A: Cocok dengan Unique No. (QC Incoming)
  const qcItem = qcByUnMap.get(query);
  if (qcItem) {
    const qcMatKey = (qcItem.material_no || '').trim().toUpperCase();
    const engRef = engMap.get(qcMatKey);

    const detailHtml = `
      <div><strong>Unique No.:</strong> ${esc(qcItem.unique_no)}</div>
      <div><strong>Material No. (Incoming):</strong> ${esc(qcMatKey || '-')}</div>
      <div><strong>Deskripsi (Engineering):</strong> ${engRef ? esc(engRef.description) : '<em>Tidak ditemukan di master!</em>'}</div>
      <div><strong>Spec / Grade (Incoming):</strong> ${esc(qcItem.spec_grade || '-')} ${qcItem.size_mm && qcItem.size_mm !== '-' ? `(${esc(qcItem.size_mm)})` : ''}</div>
      <div><strong>Heat No.:</strong> ${esc(qcItem.heat_no || '-')} | <strong>Qty:</strong> ${esc(qcItem.qty || '-')}</div>
      <div><strong>Manufacturer:</strong> ${esc(qcItem.manufacturer || '-')}</div>
      <div><strong>Supplier:</strong> ${esc(qcItem.supplier || '-')}</div>
      <div><strong>PO No.:</strong> ${esc(qcItem.po_no || '-')} | <strong>Cert No.:</strong> ${esc(qcItem.certificate_no || '-')}</div>
      <div><strong>Tgl Inspeksi:</strong> ${esc((qcItem.date_inspection || '').split(' ')[0] || '-')}</div>
    `;

    renderResult(
      engRef ? 'ok' : 'ng',
      engRef ? '✅ UN DITEMUKAN & VALID' : '⚠️ ANOMALI — MATERIAL NO. TIDAK ADA DI MASTER',
      detailHtml
    );
    return;
  }

  // Skenario B: Cocok dengan Material No. (Engineering Master)
  const engItem = engMap.get(query);
  const lots = sortLotsByYearDesc(qcByMatMap.get(query) || []);

  if (engItem) {
    let html = `
      <div><strong>Material No.:</strong> ${esc(engItem.material_no)}</div>
      <div><strong>Deskripsi (Engineering):</strong> ${esc(engItem.description)}</div>
      <div style="margin-top:8px;"><strong>Riwayat UN / Incoming Terkait:</strong> ${lots.length} lot</div>
    `;

    if (lots.length > 0) {
      html += lots.map((lot) => `
        <div class="lot-item">
          <div><strong>UN:</strong> ${esc(lot.unique_no)} | <strong>Heat:</strong> ${esc(lot.heat_no || '-')} | <strong>Qty:</strong> ${esc(lot.qty || '-')}</div>
          <div><strong>Manufacturer:</strong> ${esc(lot.manufacturer || '-')}</div>
          <div><strong>PO:</strong> ${esc(lot.po_no || '-')} | <strong>Cert:</strong> ${esc(lot.certificate_no || '-')}</div>
        </div>
      `).join('');
      renderResult('ok', '✅ MATERIAL NO. VALID', html);
    } else {
      html += `<div class="lot-item">Belum ada catatan barang masuk (UN) untuk Material No. ini di <code>qc_incoming.csv</code>.</div>`;
      renderResult('warn', 'ℹ️ MATERIAL VALID (BELUM ADA UN)', html);
    }
    return;
  }

  // Skenario C: Hanya ada di QC Incoming
  if (lots.length > 0) {
    let html = `<div>Kode <strong>${esc(query)}</strong> tercatat di QC Incoming (${lots.length} lot), tetapi tidak ada di <code>engineering_master.csv</code>.</div>`;
    html += lots.map((lot) => `
      <div class="lot-item">
        <div><strong>UN:</strong> ${esc(lot.unique_no)} | <strong>Spec (Incoming):</strong> ${esc(lot.spec_grade || '-')}</div>
        <div><strong>Manufacturer:</strong> ${esc(lot.manufacturer || '-')} | <strong>PO:</strong> ${esc(lot.po_no || '-')}</div>
      </div>
    `).join('');
    renderResult('ng', '❌ ANOMALI — HANYA ADA DI INCOMING', html);
    return;
  }

  // Skenario D: Tidak ditemukan
  renderResult(
    'warn',
    '⚠️ TIDAK DITEMUKAN',
    `<div>Nomor <strong>${esc(query)}</strong> tidak ditemukan di <code>engineering_master.csv</code> maupun <code>qc_incoming.csv</code>.</div>`
  );
});

clearBtn.addEventListener('click', () => {
  queryInput.value = '';
  hideSuggestions();
  document.getElementById('resultBox').className = 'result';
  queryInput.focus();
});

initData();