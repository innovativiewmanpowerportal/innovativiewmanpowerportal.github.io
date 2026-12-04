// Manpower Data Portal
// After login, reads project tabs from the Google Sheet through the
// /api/sheets/* Netlify Function and shows each tab as a searchable,
// sortable table.

const $ = (id) => document.getElementById(id);

const els = {
  loginScreen: $('login-screen'),
  loginForm: $('login-form'),
  loginUser: $('login-username'),
  loginPass: $('login-password'),
  loginError: $('login-error'),
  loginBtn: $('login-btn'),
  app: $('app'),
  currentUser: $('current-user'),
  logoutBtn: $('logout-btn'),
  sheetList: $('sheet-list'),
  sheetSearch: $('sheet-search'),
  sheetType: $('sheet-type-filter'),
  title: $('current-sheet-title'),
  recordCount: $('record-count'),
  spinner: $('loading-spinner'),
  emptyState: $('empty-state'),
  tableWrapper: $('table-wrapper'),
  tableHead: $('table-head'),
  tableBody: $('table-body'),
  themeToggle: $('theme-toggle'),
  lightbox: $('lightbox'),
  lightboxImg: $('lightbox-img'),
  lightboxFrame: $('lightbox-iframe'),
  closeLightbox: $('close-lightbox'),
  statusFilter: $('status-filter'),
  dataSearch: $('data-search'),
  columnsBtn: $('columns-btn'),
  columnsDropdown: $('columns-dropdown'),
  whatsappBtn: $('whatsapp-btn'),
  emailBtn: $('email-btn'),
  pdfBtn: $('pdf-btn'),
  csvBtn: $('download-btn'),
};

// Buttons/inputs that only make sense once a sheet is loaded.
const dataControls = [
  els.statusFilter, els.dataSearch, els.columnsBtn,
  els.whatsappBtn, els.emailBtn, els.pdfBtn, els.csvBtn,
];

const state = {
  sheets: [],            // [{ name, gid }]
  rows: [],              // [{ [header]: { value, type: 'text'|'image'|'link' } }]
  headers: [],
  visibleColumns: new Set(),
  currentGid: null,
  sortColumn: null,
  sortDir: 'asc',
};

// ---------- login ----------

class LoginRequiredError extends Error {}

// fetch() for the data API: a 401 means the session ended, so show the login screen.
async function apiFetch(url) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (res.status === 401) {
    showLogin('Your session has expired. Please log in again.');
    throw new LoginRequiredError('Login required');
  }
  if (!res.ok) throw new Error(`Server error ${res.status}`);
  return res;
}

function showLogin(message = '') {
  els.app.classList.add('hidden');
  els.loginScreen.classList.remove('hidden');
  els.loginError.textContent = message;
  els.loginError.classList.toggle('hidden', !message);
  els.loginPass.value = '';
  els.loginUser.focus();
}

function showApp(user) {
  els.currentUser.textContent = user;
  els.loginScreen.classList.add('hidden');
  els.app.classList.remove('hidden');
}

async function handleLogin(e) {
  e.preventDefault();
  els.loginBtn.disabled = true;
  els.loginBtn.textContent = 'Checking...';
  els.loginError.classList.add('hidden');
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: els.loginUser.value, password: els.loginPass.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showLogin(data.error || 'Login failed. Please try again.');
      return;
    }
    showApp(data.user);
    await loadSheetList();
  } catch {
    showLogin('Could not reach the server. Please check your internet connection.');
  } finally {
    els.loginBtn.disabled = false;
    els.loginBtn.textContent = 'Login';
  }
}

async function handleLogout() {
  await fetch('/api/logout', { method: 'POST' }).catch(() => {});
  // Clear everything shown so the next person sees nothing.
  state.sheets = [];
  state.rows = [];
  state.currentGid = null;
  els.tableBody.replaceChildren();
  els.tableHead.replaceChildren();
  els.tableWrapper.classList.add('hidden');
  els.recordCount.classList.add('hidden');
  els.title.textContent = 'Select a Sheet';
  showEmpty('No data to display', 'Please select a sheet from the sidebar.');
  setDataControlsEnabled(false);
  showLogin();
}

// ---------- startup ----------

async function init() {
  if (localStorage.getItem('theme') === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
  bindEvents();

  const res = await fetch('/api/me').catch(() => null);
  if (res && res.ok) {
    const { user } = await res.json();
    showApp(user);
    await loadSheetList();
  } else {
    showLogin();
  }
}

function bindEvents() {
  els.loginForm.addEventListener('submit', handleLogin);
  $('forgot-btn').addEventListener('click', () => $('forgot-help').classList.toggle('hidden'));
  els.logoutBtn.addEventListener('click', handleLogout);
  els.themeToggle.addEventListener('click', toggleTheme);
  els.sheetSearch.addEventListener('input', (e) => renderSheetList(e.target.value));
  els.sheetType.addEventListener('change', () => renderSheetList(els.sheetSearch.value));
  els.sheetList.addEventListener('change', (e) => {
    const sheet = state.sheets.find((s) => s.gid === e.target.value);
    if (sheet) loadSheet(sheet);
  });

  els.statusFilter.addEventListener('change', renderTable);
  els.dataSearch.addEventListener('input', renderTable);

  els.columnsBtn.addEventListener('click', () => els.columnsDropdown.classList.toggle('hidden'));
  document.addEventListener('click', (e) => {
    if (!els.columnsBtn.contains(e.target) && !els.columnsDropdown.contains(e.target)) {
      els.columnsDropdown.classList.add('hidden');
    }
  });

  els.closeLightbox.addEventListener('click', closeLightbox);
  els.lightbox.addEventListener('click', (e) => { if (e.target === els.lightbox) closeLightbox(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLightbox(); });

  els.csvBtn.addEventListener('click', downloadCsv);
  els.pdfBtn.addEventListener('click', () => window.print());
  els.emailBtn.addEventListener('click', openEmail);
  els.whatsappBtn.addEventListener('click', openWhatsapp);
}

function toggleTheme() {
  const root = document.documentElement;
  if (root.getAttribute('data-theme') === 'dark') {
    root.removeAttribute('data-theme');
    localStorage.setItem('theme', 'light');
  } else {
    root.setAttribute('data-theme', 'dark');
    localStorage.setItem('theme', 'dark');
  }
}

// ---------- sheet list ----------

// Google's htmlview page embeds tab names as JavaScript string literals, so
// characters like & and / arrive as \x26 and \/. Turn them back into text.
function decodeJsString(s) {
  return s
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\(.)/g, '$1');
}

async function loadSheetList() {
  els.sheetList.innerHTML = '<option value="">Loading sheets...</option>';
  try {
    const html = await (await apiFetch('/api/sheets/list')).text();
    const re = /items\.push\(\{name:\s*"([^"]+)",\s*pageUrl:[^,]+,\s*gid:\s*"([^"]+)"/g;
    state.sheets = [];
    let m;
    while ((m = re.exec(html)) !== null) {
      state.sheets.push({ name: decodeJsString(m[1]), gid: m[2] });
    }
    if (state.sheets.length > 0) renderSheetList();
    else els.sheetList.innerHTML = '<option value="">Failed to load sheets.</option>';
  } catch (err) {
    if (err instanceof LoginRequiredError) return;
    els.sheetList.innerHTML = '';
    els.sheetList.appendChild(new Option(`Error: ${err.message}`, ''));
  }
}

function matchesType(name, type) {
  const bio = name.includes('BIO');
  const frisk = name.includes('FRISK');
  if (type === 'bio') return bio && !frisk;
  if (type === 'frisking') return frisk && !bio;
  if (type === 'both') return bio && frisk;
  return true;
}

function renderSheetList(search = '') {
  const q = search.toUpperCase();
  const type = els.sheetType.value;
  const list = state.sheets.filter((s) => {
    const name = s.name.toUpperCase();
    return name.includes(q) && matchesType(name, type);
  });

  els.sheetList.innerHTML = '';
  if (list.length === 0) {
    els.sheetList.appendChild(new Option('No sheets found', ''));
    return;
  }
  els.sheetList.appendChild(new Option('-- Select a Project --', ''));
  for (const s of list) {
    const opt = new Option(s.name, s.gid);
    if (s.gid === state.currentGid) opt.selected = true;
    els.sheetList.appendChild(opt);
  }
}

// ---------- one sheet ----------

function setDataControlsEnabled(enabled) {
  for (const el of dataControls) el.disabled = !enabled;
}

function showEmpty(title, message) {
  els.emptyState.classList.remove('hidden');
  els.emptyState.querySelector('h3').textContent = title;
  els.emptyState.querySelector('p').textContent = message;
}

function cleanDriveRedirect(href) {
  if (!href.includes('/url?q=')) return href;
  try {
    return new URLSearchParams(href.split('?')[1]).get('q') || href;
  } catch {
    return href;
  }
}

function parseCell(td) {
  const img = td.querySelector('img');
  if (img) return { value: img.getAttribute('src'), type: 'image' };
  const a = td.querySelector('a');
  if (a) {
    return {
      value: { text: a.textContent.trim(), href: cleanDriveRedirect(a.getAttribute('href') || '') },
      type: 'link',
    };
  }
  return { value: td.textContent.trim(), type: 'text' };
}

async function loadSheet(sheet) {
  state.currentGid = sheet.gid;
  state.sortColumn = null;
  els.title.textContent = sheet.name;
  els.emptyState.classList.add('hidden');
  els.tableWrapper.classList.add('hidden');
  els.spinner.classList.remove('hidden');
  setDataControlsEnabled(false);

  try {
    const url = `/api/sheets/tab?gid=${encodeURIComponent(sheet.gid)}`;
    const html = await (await apiFetch(url)).text();
    const table = new DOMParser().parseFromString(html, 'text/html').querySelector('table.waffle');
    if (!table) throw new Error('No data table found in sheet.');

    const trs = Array.from(table.querySelectorAll('tbody tr'));

    // The header row is the first of the top 10 rows with more than 2 filled cells.
    let headerIndex = 0;
    let headers = [];
    for (let i = 0; i < Math.min(10, trs.length); i++) {
      const cells = Array.from(trs[i].querySelectorAll('td'));
      if (cells.filter((td) => td.textContent.trim()).length > 2) {
        headerIndex = i;
        headers = cells.map((td) => td.textContent.trim().replace(/\n/g, ' '));
        break;
      }
    }

    const rows = [];
    for (const tr of trs.slice(headerIndex + 1)) {
      const cells = Array.from(tr.querySelectorAll('td'));
      if (cells.every((td) => td.textContent.trim() === '' && !td.querySelector('img'))) continue;
      const row = {};
      let hasValue = false;
      cells.forEach((td, i) => {
        if (i >= headers.length) return;
        const cell = parseCell(td);
        if (cell.value !== '') hasValue = true;
        row[headers[i] || `Column ${i + 1}`] = cell;
      });
      if (hasValue) rows.push(row);
    }

    state.headers = headers.filter((h) => h.length > 0);
    state.visibleColumns = new Set(state.headers);
    state.rows = rows;
    els.spinner.classList.add('hidden');

    if (rows.length === 0) {
      showEmpty('Sheet is empty', 'No data found in this sheet.');
      return;
    }
    els.tableWrapper.classList.remove('hidden');
    setDataControlsEnabled(true);
    renderStatusFilter();
    renderColumnToggles();
    renderTable();
  } catch (err) {
    els.spinner.classList.add('hidden');
    if (err instanceof LoginRequiredError) return;
    showEmpty('Error loading sheet', err.message);
  }
}

// ---------- filters ----------

const findHeader = (...words) =>
  state.headers.find((h) => words.some((w) => h.toUpperCase().includes(w)));

function cellText(cell) {
  if (!cell) return '';
  return cell.type === 'link' ? cell.value.text : String(cell.value);
}

function renderStatusFilter() {
  els.statusFilter.innerHTML = '<option value="">All Statuses</option>';
  const statusCol = findHeader('STATUS');
  if (!statusCol) {
    els.statusFilter.disabled = true;
    return;
  }
  const values = new Set(state.rows.map((r) => cellText(r[statusCol])).filter(Boolean));
  for (const v of [...values].sort()) els.statusFilter.appendChild(new Option(v, v));
}

function renderColumnToggles() {
  els.columnsDropdown.innerHTML = '';
  for (const h of state.headers) {
    const label = document.createElement('label');
    label.className = 'column-toggle';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = true;
    box.addEventListener('change', (e) => {
      if (e.target.checked) state.visibleColumns.add(h);
      else state.visibleColumns.delete(h);
      renderTable();
    });
    label.append(box, ` ${h}`);
    els.columnsDropdown.appendChild(label);
  }
}

function filteredRows() {
  let rows = [...state.rows];

  const status = els.statusFilter.value;
  const statusCol = findHeader('STATUS');
  if (status && statusCol) rows = rows.filter((r) => cellText(r[statusCol]) === status);

  const q = els.dataSearch.value.toLowerCase();
  if (q) {
    rows = rows.filter((r) =>
      Object.values(r).some((c) => c.type !== 'image' && cellText(c).toLowerCase().includes(q)),
    );
  }
  return rows;
}

// ---------- table ----------

function renderTable() {
  const rows = filteredRows();
  const col = state.sortColumn;
  if (col) {
    const dir = state.sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) =>
      cellText(a[col]).localeCompare(cellText(b[col]), undefined, { numeric: true }) * dir,
    );
  }

  els.recordCount.textContent = `${rows.length} records`;
  els.recordCount.classList.remove('hidden');

  const columns = state.headers.filter((h) => state.visibleColumns.has(h));

  const headRow = document.createElement('tr');
  for (const h of columns) {
    const th = document.createElement('th');
    th.textContent = h + (col === h ? (state.sortDir === 'asc' ? ' ↑' : ' ↓') : '');
    th.addEventListener('click', () => {
      if (state.sortColumn === h) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      else { state.sortColumn = h; state.sortDir = 'asc'; }
      renderTable();
    });
    headRow.appendChild(th);
  }
  els.tableHead.replaceChildren(headRow);

  const frag = document.createDocumentFragment();
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const h of columns) {
      const td = document.createElement('td');
      const cell = row[h];
      if (cell) td.appendChild(renderCell(cell));
      tr.appendChild(td);
    }
    frag.appendChild(tr);
  }
  els.tableBody.replaceChildren(frag);
}

function renderCell(cell) {
  if (cell.type === 'image') {
    const img = document.createElement('img');
    img.src = cell.value;
    img.className = 'face-img';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('click', () => openImage(cell.value));
    return img;
  }
  if (cell.type === 'link') {
    const a = document.createElement('a');
    a.href = cell.value.href;
    a.textContent = cell.value.text;
    if (cell.value.href.includes('drive.google.com')) {
      a.className = 'drive-link';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        openFrame(drivePreviewUrl(cell.value.href));
      });
    } else {
      a.target = '_blank';
      a.rel = 'noopener';
    }
    return a;
  }
  return document.createTextNode(cell.value);
}

function drivePreviewUrl(href) {
  if (href.includes('drive.google.com/drive/folders/')) {
    const id = href.split('/folders/')[1].split('?')[0].split('/')[0];
    return `https://drive.google.com/embeddedfolderview?id=${id}#grid`;
  }
  if (href.includes('drive.google.com/file/d/')) {
    const id = href.split('/file/d/')[1].split('/')[0];
    return `https://drive.google.com/file/d/${id}/preview`;
  }
  return href;
}

// ---------- lightbox ----------

function openImage(src) {
  els.lightboxFrame.classList.add('hidden');
  els.lightboxFrame.src = '';
  els.lightboxImg.classList.remove('hidden');
  els.lightboxImg.src = src;
  els.lightbox.classList.remove('hidden');
}

function openFrame(src) {
  els.lightboxImg.classList.add('hidden');
  els.lightboxFrame.classList.remove('hidden');
  els.lightboxFrame.src = src;
  els.lightbox.classList.remove('hidden');
}

function closeLightbox() {
  els.lightbox.classList.add('hidden');
  els.lightboxFrame.src = '';
}

// ---------- export / share ----------

function duplicateCounts() {
  const typeCol = findHeader('TYPE', 'DUPLICATE');
  let faces = 0;
  let photos = 0;
  if (typeCol) {
    for (const r of state.rows) {
      const t = cellText(r[typeCol]).toUpperCase();
      if (t.includes('FACE')) faces++;
      else if (t.includes('PHOTO') || t.includes('IMAGE')) photos++;
    }
  }
  return { faces, photos };
}

function reportText() {
  const { faces, photos } = duplicateCounts();
  return `Hello,\n\nPlease find the details for ${els.title.textContent}.\n\n` +
    `Total Records: ${state.rows.length}\nTotal Duplicate Faces: ${faces}\n` +
    `Total Duplicate Photos: ${photos}\n\nRegards,\nCAT AUDIT TEAM`;
}

function openEmail() {
  const to = prompt("Please enter the vendor's Email ID:", '');
  if (!to || !to.trim()) return;
  const subject = encodeURIComponent(`Data Portal Report: ${els.title.textContent}`);
  const body = encodeURIComponent(reportText());
  window.open(
    `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to.trim())}&su=${subject}&body=${body}`,
    '_blank',
  );
}

function openWhatsapp() {
  window.open(`https://wa.me/?text=${encodeURIComponent(reportText())}`, '_blank');
}

function csvField(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv() {
  const columns = state.headers.filter((h) => state.visibleColumns.has(h));
  const lines = [columns.map(csvField).join(',')];
  for (const r of filteredRows()) {
    lines.push(columns.map((h) => csvField(r[h] ? cellText(r[h]) : '')).join(','));
  }
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${els.title.textContent}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

init();
