// ---------- Configuration ----------
const ALTIUS_TOKEN = '82279cfb6d8eb1df98802aaebe419d1b9027a916'; // ⚠️ Remplacez par votre clé
const ALTIUS_URL = 'https://opendata.altius-group.ch/health/swissmedic/api/v1/products/';

// ---------- Stockage ----------
const KEY = 'inventaire_centrale';
let items = JSON.parse(localStorage.getItem(KEY) || '[]');
let gtinCache = JSON.parse(localStorage.getItem('gtin_cache') || '{}'); // GTIN -> nom

function save() { localStorage.setItem(KEY, JSON.stringify(items)); render(); }
function saveCache() { localStorage.setItem('gtin_cache', JSON.stringify(gtinCache)); }
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2500);
}

// ---------- Lookup Altius (avec cache localStorage) ----------
async function lookupGtin(gtin) {
  if (gtinCache[gtin]) return gtinCache[gtin]; // déjà en cache → 0 requête

  try {
    const res = await fetch(`${ALTIUS_URL}?gtin=${gtin}`, {
      headers: { 'Authorization': `Token ${ALTIUS_TOKEN}` }
    });
    if (res.status === 429) { toast('Quota API atteint — saisie manuelle'); return ''; }
    if (!res.ok) return '';
    const data = await res.json();
    const first = (data.results && data.results[0]) || null;
    if (!first) return '';
    const name = first.name || first.designation || '';
    if (name) { gtinCache[gtin] = name; saveCache(); }
    return name;
  } catch (e) {
    return ''; // hors ligne ou erreur → saisie manuelle
  }
}

// ---------- Parsing GS1 DataMatrix (AI 01, 17, 10, 21) ----------
function parseGS1(raw) {
  const out = { gtin: '', exp: '', lot: '', serial: '' };
  const fixed = { '01': ['gtin', 14], '17': ['exp', 6], '11': [null, 6] };
  const variable = { '10': 'lot', '21': 'serial' };
  let s = raw.replace(/^\]d2/, '');
  while (s.length) {
    if (s[0] === '\x1D') { s = s.slice(1); continue; }
    const ai = s.slice(0, 2);
    s = s.slice(2);
    if (fixed[ai]) {
      const [key, len] = fixed[ai];
      if (key) out[key] = s.slice(0, len);
      s = s.slice(len);
    } else if (variable[ai]) {
      let end = s.indexOf('\x1D');
      if (end < 0) end = s.length;
      out[variable[ai]] = s.slice(0, end);
      s = s.slice(end);
    } else break;
  }
  if (/^\d{6}$/.test(out.exp)) out.exp = out.exp.replace(/(\d\d)(\d\d)(\d\d)/, '$1-$2-$3');
  return out;
}

// ---------- Scanner ----------
let codeReader = null;
function startScanner() {
  if (codeReader) return;
  codeReader = new ZXing.BrowserMultiFormatReader();
  codeReader.decodeFromConstraints(
    { video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } },
    'reader',
    (result, err) => {
      if (result) {
        const parsed = parseGS1(result.getText());
        if (parsed.gtin) { codeReader.reset(); codeReader = null; openEntry(parsed); }
      }
    }
  );
}

// ---------- Formulaire de saisie ----------
let editingIndex = null;
async function openEntry(parsed, index = null) {
  editingIndex = index;
  document.getElementById('entryCard').style.display = 'block';
  document.getElementById('fGtin').value   = parsed.gtin || '';
  document.getElementById('fExp').value    = parsed.exp || '';
  document.getElementById('fLot').value    = parsed.lot || '';
  document.getElementById('fSerial').value = parsed.serial || '';
  document.getElementById('fQty').value    = index !== null ? items[index].qty : 1;

  // Lookup du nom : cache local → API Altius → champ vide (saisie manuelle)
  const nameField = document.getElementById('fName');
  nameField.value = gtinCache[parsed.gtin] || '';
  nameField.placeholder = 'Recherche du nom…';
  const name = await lookupGtin(parsed.gtin);
  if (name) nameField.value = name;
  nameField.placeholder = 'Nom (auto ou manuel)';
  nameField.focus();

  document.getElementById('scanResult').textContent = `✅ ${parsed.gtin}`;
  startScanner(); // prêt pour le scan suivant après enregistrement
}

document.getElementById('btnSave').onclick = () => {
  const name = document.getElementById('fName').value.trim();
  const gtin = document.getElementById('fGtin').value;
  // Mémorise le nom saisi manuellement pour ce GTIN
  if (name && gtin && !gtinCache[gtin]) { gtinCache[gtin] = name; saveCache(); }
  const item = {
    name: name || '(sans nom)',
    gtin: gtin,
    exp:    document.getElementById('fExp').value,
    lot:    document.getElementById('fLot').value,
    serial: document.getElementById('fSerial').value,
    qty:    parseInt(document.getElementById('fQty').value, 10) || 1,
    scannedAt: new Date().toISOString()
  };
  if (editingIndex !== null) items[editingIndex] = item; else items.push(item);
  save();
  document.getElementById('entryCard').style.display = 'none';
  document.getElementById('scanResult').textContent = '';
  toast('Enregistré ✔');
};
document.getElementById('btnCancel').onclick = () => {
  document.getElementById('entryCard').style.display = 'none';
  startScanner();
};

// ---------- Tableau ----------
function render() {
  const tbody = document.querySelector('#table tbody');
  tbody.innerHTML = '';
  items.forEach((it, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${it.name}</td><td>${it.gtin}</td><td>${it.exp}</td>
      <td>${it.lot}</td><td>${it.serial || '—'}</td><td>${it.qty}</td>
      <td><button class="secondary" data-edit="${i}">✏️</button>
          <button class="danger" data-del="${i}">🗑️</button></td>`;
    tbody.appendChild(tr);
  });
  document.getElementById('count').textContent = items.length;
  tbody.querySelectorAll('[data-edit]').forEach(b =>
    b.onclick = () => openEntry(items[b.dataset.edit], Number(b.dataset.edit)));
  tbody.querySelectorAll('[data-del]').forEach(b =>
    b.onclick = () => { items.splice(Number(b.dataset.del), 1); save(); });
}

// ---------- Export / Import ----------
function download(content, filename, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = filename; a.click();
}
document.getElementById('btnExportCsv').onclick = () => {
  const head = 'Nom;GTIN;Peremption;Lot;NoSerie;Qte;DateScan\n';
  const rows = items.map(it =>
    [it.name, it.gtin, it.exp, it.lot, it.serial, it.qty, it.scannedAt].join(';')).join('\n');
  download('\uFEFF' + head + rows, `inventaire_${new Date().toISOString().slice(0,10)}.csv`, 'text/csv');
};
document.getElementById('btnExportJson').onclick = () =>
  download(JSON.stringify(items, null, 2), `sauvegarde_inventaire_${new Date().toISOString().slice(0,10)}.json`, 'application/json');
document.getElementById('btnImportJson').onclick = () => document.getElementById('fileImport').click();
document.getElementById('fileImport').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => { items = JSON.parse(r.result); save(); toast('Importé ✔'); };
  r.readAsText(f);
};
document.getElementById('btnClear').onclick = () => {
  if (confirm('Vider tout l\'inventaire ?')) { items = []; save(); }
};

// ---------- Démarrage ----------
render();
startScanner();

// ---------- PWA ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');