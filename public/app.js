// Manpower Data Portal
// After login, reads project tabs from the Google Sheet through the
// /api/sheets/* Netlify Function and shows each tab as a dashboard plus a
// searchable, sortable table. Status and remarks changed on the website are
// saved through /api/audit (Netlify Blobs) together with who changed them.

const $ = (id) => document.getElementById(id);

const STATUSES = ['Pending', 'DONE', 'Not Duplicate']; // keep in sync with netlify/functions/audit.mjs
const REMARK_COL = 'Remark';
const UPDATED_COL = 'Updated By';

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
  overviewBtn: $('overview-btn'),
  title: $('current-sheet-title'),
  recordCount: $('record-count'),
  dashboard: $('dashboard'),
  statCards: $('stat-cards'),
  centreChart: $('centre-chart'),
  overview: $('overview'),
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
  historyBtn: $('history-btn'),
  syncBtn: $('sync-btn'),
  whatsappBtn: $('whatsapp-btn'),
  emailBtn: $('email-btn'),
  pdfBtn: $('pdf-btn'),
  csvBtn: $('download-btn'),
  compare: $('compare'),
  compareTitle: $('compare-title'),
  compareCounter: $('compare-counter'),
  compareFaces: $('compare-faces'),
  compareInfo: $('compare-info'),
  compareStatus: $('compare-status'),
  compareRemark: $('compare-remark'),
  compareSave: $('compare-save'),
  compareMsg: $('compare-msg'),
  comparePrev: $('compare-prev'),
  compareNext: $('compare-next'),
  compareClose: $('compare-close'),
  roleBadge: $('role-badge'),
  usersBtn: $('users-btn'),
  passwordBtn: $('password-btn'),
  users: $('users'),
  usersList: $('users-list'),
  usersClose: $('users-close'),
  userAddForm: $('user-add-form'),
  userAddMsg: $('user-add-msg'),
  password: $('password'),
  passwordForm: $('password-form'),
  passwordMsg: $('password-msg'),
  passwordClose: $('password-close'),
  history: $('history'),
  historyList: $('history-list'),
  historyClose: $('history-close'),
  toast: $('toast'),
};

// Buttons/inputs that only make sense once a sheet is loaded.
const dataControls = [
  els.statusFilter, els.dataSearch, els.columnsBtn, els.historyBtn, els.syncBtn,
  els.whatsappBtn, els.emailBtn, els.pdfBtn, els.csvBtn,
];

const state = {
  sheets: [],            // [{ name, gid }]
  rows: [],              // [{ [header]: cell, __id: personId }]
  headers: [],
  cols: {},              // detected column names: person, status, type, centres
  visibleColumns: new Set(),
  currentGid: null,
  sortColumn: null,
  sortDir: 'asc',
  viewRows: [],          // rows currently shown (filtered + sorted)
  compareIndex: -1,
  user: null,
  role: 'viewer',        // admin | editor | viewer (from /api/me)
};

const ROLE_LABELS = { admin: 'Admin', editor: 'Editor', viewer: 'Viewer' };
const canEdit = () => state.role === 'admin' || state.role === 'editor';

// ---------- small helpers ----------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    if (k === 'class') node.className = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
    else if (k === 'style') node.setAttribute('style', v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) if (c != null) node.append(c);
  return node;
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z]+/g, '-');
const unique = (list) => [...new Set(list)];

function formatTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

let toastTimer;
function toast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.classList.toggle('toast-error', isError);
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), Math.max(2500, message.length * 70));
}

// ---------- login ----------

class LoginRequiredError extends Error {}

// fetch() for the API: a 401 means the session ended, so show the login screen.
async function apiFetch(url, options = {}) {
  const res = await fetch(url, { credentials: 'same-origin', ...options });
  if (res.status === 401) {
    showLogin('Your session has expired. Please log in again.');
    throw new LoginRequiredError('Login required');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Server error ${res.status}`);
  }
  return res;
}

function showLogin(message = '') {
  closeCompare();
  closeHistory();
  closeModal(els.users);
  closeModal(els.password);
  els.app.classList.add('hidden');
  els.loginScreen.classList.remove('hidden');
  els.loginError.textContent = message;
  els.loginError.classList.toggle('hidden', !message);
  els.loginPass.value = '';
  els.loginUser.focus();
}

function showApp(user, role = 'viewer') {
  state.user = user;
  state.role = role;
  els.currentUser.textContent = user;
  els.roleBadge.textContent = ROLE_LABELS[role] || role;
  els.roleBadge.className = `role-badge role-${role}`;
  document.body.classList.remove('role-admin', 'role-editor', 'role-viewer');
  document.body.classList.add(`role-${role}`);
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
    showApp(data.user, data.role);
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
  state.viewRows = [];
  state.currentGid = null;
  resetMainArea();
  els.title.textContent = 'Select a Sheet';
  showEmpty('No data to display', 'Please select a project from the menu.');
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
    const { user, role } = await res.json();
    showApp(user, role);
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
    if (sheet) {
      closeMenu();
      loadSheet(sheet);
    }
  });
  els.overviewBtn.addEventListener('click', () => { closeMenu(); showOverview(); });

  // Phone layout: the sidebar slides in from the left.
  $('mobile-menu-btn').addEventListener('click', openMenu);
  $('sidebar-backdrop').addEventListener('click', closeMenu);

  els.statusFilter.addEventListener('change', renderAll);
  els.dataSearch.addEventListener('input', renderAll);

  els.columnsBtn.addEventListener('click', () => els.columnsDropdown.classList.toggle('hidden'));
  document.addEventListener('click', (e) => {
    if (!els.columnsBtn.contains(e.target) && !els.columnsDropdown.contains(e.target)) {
      els.columnsDropdown.classList.add('hidden');
    }
  });

  els.closeLightbox.addEventListener('click', closeLightbox);
  els.lightbox.addEventListener('click', (e) => { if (e.target === els.lightbox) closeLightbox(); });

  els.compareClose.addEventListener('click', closeCompare);
  els.compare.addEventListener('click', (e) => { if (e.target === els.compare) closeCompare(); });
  els.comparePrev.addEventListener('click', () => stepCompare(-1));
  els.compareNext.addEventListener('click', () => stepCompare(1));
  els.compareSave.addEventListener('click', saveCompare);

  // Swipe left/right on phones to move between people.
  let touchX = null;
  els.compareFaces.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  els.compareFaces.addEventListener('touchend', (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 50) stepCompare(dx < 0 ? 1 : -1);
  });

  els.usersBtn.addEventListener('click', () => { closeMenu(); openUsers(); });
  els.usersClose.addEventListener('click', () => closeModal(els.users));
  els.users.addEventListener('click', (e) => { if (e.target === els.users) closeModal(els.users); });
  els.userAddForm.addEventListener('submit', addUser);
  els.passwordBtn.addEventListener('click', () => { closeMenu(); openPassword(); });
  els.passwordClose.addEventListener('click', () => closeModal(els.password));
  els.password.addEventListener('click', (e) => { if (e.target === els.password) closeModal(els.password); });
  els.passwordForm.addEventListener('submit', changePassword);
  for (const btn of document.querySelectorAll('[data-show-pass]')) {
    btn.addEventListener('click', () => {
      const input = $(btn.dataset.showPass);
      input.type = input.type === 'password' ? 'text' : 'password';
      btn.textContent = input.type === 'password' ? '👁' : '🙈';
    });
  }

  els.historyBtn.addEventListener('click', openHistory);
  els.syncBtn.addEventListener('click', sendToSheet);
  els.historyClose.addEventListener('click', closeHistory);
  els.history.addEventListener('click', (e) => { if (e.target === els.history) closeHistory(); });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.lightbox.classList.contains('hidden')) closeLightbox();
      else { closeCompare(); closeHistory(); closeModal(els.users); closeModal(els.password); }
      return;
    }
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    if (!els.compare.classList.contains('hidden') && els.lightbox.classList.contains('hidden') && !typing) {
      if (e.key === 'ArrowLeft') stepCompare(-1);
      if (e.key === 'ArrowRight') stepCompare(1);
    }
  });

  els.csvBtn.addEventListener('click', downloadCsv);
  els.pdfBtn.addEventListener('click', () => window.print());
  els.emailBtn.addEventListener('click', openEmail);
  els.whatsappBtn.addEventListener('click', openWhatsapp);
}

function openMenu() {
  $('sidebar').classList.add('open');
  $('sidebar-backdrop').classList.add('open');
}

function closeMenu() {
  $('sidebar').classList.remove('open');
  $('sidebar-backdrop').classList.remove('open');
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

// ---------- reading one sheet ----------

function setDataControlsEnabled(enabled) {
  for (const c of dataControls) c.disabled = !enabled;
}

function showEmpty(title, message) {
  els.emptyState.classList.remove('hidden');
  els.emptyState.querySelector('h3').textContent = title;
  els.emptyState.querySelector('p').textContent = message;
}

function resetMainArea() {
  closeCompare();
  els.dashboard.classList.add('hidden');
  els.overview.classList.add('hidden');
  els.overview.replaceChildren();
  els.tableWrapper.classList.add('hidden');
  els.tableBody.replaceChildren();
  els.tableHead.replaceChildren();
  els.recordCount.classList.add('hidden');
  els.emptyState.classList.add('hidden');
  setDataControlsEnabled(false);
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

// Turns Google's htmlview table into { headers, rows }.
function parseSheetHtml(html) {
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
  return { headers: headers.filter((h) => h.length > 0), rows };
}

const findIn = (headers, ...words) =>
  headers.find((h) => words.some((w) => h.toUpperCase().includes(w)));

function cellText(cell) {
  if (!cell) return '';
  return cell.type === 'link' ? cell.value.text : String(cell.value);
}

// Applies what was saved on the website on top of the sheet's own values.
function mergeAudit(headers, rows, records) {
  const cols = {
    person: findIn(headers, 'PERSON') || headers[0],
    status: findIn(headers, 'STATUS'),
    type: findIn(headers, 'DUPLICATE TYPE', 'TYPE'),
    centres: findIn(headers, 'CENTERS', 'CENTRES', 'CENTER', 'CENTRE'),
  };
  const outHeaders = [...headers];
  if (!cols.status) {
    cols.status = 'Deduction Status';
    outHeaders.push(cols.status);
  }
  const statusIdx = outHeaders.indexOf(cols.status);
  outHeaders.splice(statusIdx + 1, 0, REMARK_COL, UPDATED_COL);

  const seen = new Set();
  rows.forEach((row, i) => {
    let id = cellText(row[cols.person]) || `row-${i + 1}`;
    if (seen.has(id)) id = `${id}#${i + 1}`;
    seen.add(id);
    row.__id = id;
    applyRecord(row, cols, records[id]);
  });
  return { headers: outHeaders, rows, cols };
}

function applyRecord(row, cols, rec) {
  if (row.__sheetStatus === undefined) row.__sheetStatus = cellText(row[cols.status]);
  row[cols.status] = { type: 'status', value: rec?.status || row.__sheetStatus || 'Pending' };
  row[REMARK_COL] = { type: 'text', value: rec?.remark || '' };
  row[UPDATED_COL] = {
    type: 'text',
    value: rec?.updatedBy ? `${rec.updatedBy} · ${formatTime(rec.updatedAt)}` : '',
  };
}

async function fetchProject(gid) {
  const [sheetRes, auditRes] = await Promise.all([
    apiFetch(`/api/sheets/tab?gid=${encodeURIComponent(gid)}`),
    apiFetch(`/api/audit?gid=${encodeURIComponent(gid)}`),
  ]);
  const { headers, rows } = parseSheetHtml(await sheetRes.text());
  const { records } = await auditRes.json();
  return mergeAudit(headers, rows, records || {});
}

async function loadSheet(sheet) {
  state.currentGid = sheet.gid;
  state.sortColumn = null;
  els.title.textContent = sheet.name;
  els.statusFilter.value = '';
  els.dataSearch.value = '';
  resetMainArea();
  els.spinner.classList.remove('hidden');

  try {
    const project = await fetchProject(sheet.gid);
    if (state.currentGid !== sheet.gid) return; // user picked another project meanwhile
    state.headers = project.headers;
    state.rows = project.rows;
    state.cols = project.cols;
    state.visibleColumns = new Set(state.headers);
    els.spinner.classList.add('hidden');

    if (state.rows.length === 0) {
      showEmpty('Sheet is empty', 'No data found in this sheet.');
      return;
    }
    els.dashboard.classList.remove('hidden');
    els.tableWrapper.classList.remove('hidden');
    setDataControlsEnabled(true);
    renderStatusFilter();
    renderColumnToggles();
    renderAll();
    refreshSyncInfo();
  } catch (err) {
    els.spinner.classList.add('hidden');
    if (err instanceof LoginRequiredError) return;
    showEmpty('Error loading sheet', err.message);
  }
}

// ---------- numbers for the dashboard ----------

function emptyStats() {
  return { total: 0, face: 0, photo: 0, Pending: 0, DONE: 0, 'Not Duplicate': 0 };
}

function computeStats(rows, cols) {
  const s = emptyStats();
  s.total = rows.length;
  for (const r of rows) {
    const t = cellText(r[cols.type]).toUpperCase();
    if (t.includes('FACE')) s.face++;
    else if (t.includes('PHOTO') || t.includes('IMAGE')) s.photo++;
    const st = cellText(r[cols.status]);
    if (st in s) s[st]++;
  }
  return s;
}

function centreCounts(rows, cols) {
  const counts = new Map();
  if (!cols.centres) return counts;
  for (const r of rows) {
    for (const c of cellText(r[cols.centres]).split(/[,;]/).map((x) => x.trim()).filter(Boolean)) {
      counts.set(c, (counts.get(c) || 0) + 1);
    }
  }
  return counts;
}

function statCard(label, value, tone, onClick, active = false) {
  return el(onClick ? 'button' : 'div', {
    type: onClick ? 'button' : undefined,
    class: `stat-card tone-${tone}${active ? ' active' : ''}${onClick ? ' clickable' : ''}`,
    title: onClick ? 'Click to filter' : '',
    on: onClick ? { click: onClick } : {},
  }, el('span', { class: 'stat-value', textContent: value }), el('span', { class: 'stat-label', textContent: label }));
}

function renderDashboard() {
  const s = computeStats(state.rows, state.cols);
  const status = els.statusFilter.value;
  const search = els.dataSearch.value;
  const filterStatus = (v) => () => { els.statusFilter.value = status === v ? '' : v; renderAll(); };
  const filterSearch = (v) => () => { els.dataSearch.value = search === v ? '' : v; renderAll(); };
  const clearAll = () => { els.statusFilter.value = ''; els.dataSearch.value = ''; renderAll(); };

  els.statCards.replaceChildren(
    statCard('Total records', s.total, 'blue', clearAll, !status && !search),
    statCard('Duplicate Face', s.face, 'purple', filterSearch('Duplicate Face'), search === 'Duplicate Face'),
    statCard('Duplicate Photo', s.photo, 'indigo', filterSearch('Duplicate Photo'), search === 'Duplicate Photo'),
    statCard('Pending', s.Pending, 'amber', filterStatus('Pending'), status === 'Pending'),
    statCard('Done (deducted)', s.DONE, 'green', filterStatus('DONE'), status === 'DONE'),
    statCard('Not Duplicate', s['Not Duplicate'], 'gray', filterStatus('Not Duplicate'), status === 'Not Duplicate'),
  );

  const counts = [...centreCounts(state.rows, state.cols)].sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (counts.length === 0) {
    els.centreChart.replaceChildren();
    return;
  }
  const max = counts[0][1];
  els.centreChart.replaceChildren(
    el('h3', { class: 'chart-title', textContent: 'Top centres by duplicates' }),
    ...counts.map(([centre, n]) =>
      el('button', {
        type: 'button',
        class: `bar-row${search === centre ? ' active' : ''}`,
        title: 'Click to show only this centre',
        on: { click: filterSearch(centre) },
      },
      el('span', { class: 'bar-label', textContent: centre }),
      el('span', { class: 'bar-track' }, el('span', { class: 'bar-fill', style: `width:${(n / max) * 100}%` })),
      el('span', { class: 'bar-value', textContent: n }))),
  );
}

// ---------- filters ----------

function renderStatusFilter() {
  const current = els.statusFilter.value;
  els.statusFilter.innerHTML = '<option value="">All Statuses</option>';
  const values = unique([...STATUSES, ...state.rows.map((r) => cellText(r[state.cols.status]))]);
  for (const v of values) if (v) els.statusFilter.appendChild(new Option(v, v));
  els.statusFilter.value = current;
}

function renderColumnToggles() {
  els.columnsDropdown.innerHTML = '';
  for (const h of state.headers) {
    const box = el('input', {
      type: 'checkbox',
      checked: true,
      on: {
        change: (e) => {
          if (e.target.checked) state.visibleColumns.add(h);
          else state.visibleColumns.delete(h);
          renderTable();
        },
      },
    });
    els.columnsDropdown.appendChild(el('label', { class: 'column-toggle' }, box, ` ${h}`));
  }
}

function filteredRows() {
  let rows = [...state.rows];

  const status = els.statusFilter.value;
  if (status) rows = rows.filter((r) => cellText(r[state.cols.status]) === status);

  const q = els.dataSearch.value.toLowerCase();
  if (q) {
    rows = rows.filter((r) =>
      state.headers.some((h) => {
        const c = r[h];
        return c && c.type !== 'image' && cellText(c).toLowerCase().includes(q);
      }),
    );
  }

  const col = state.sortColumn;
  if (col) {
    const dir = state.sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => cellText(a[col]).localeCompare(cellText(b[col]), undefined, { numeric: true }) * dir);
  }
  return rows;
}

// ---------- table ----------

function renderAll() {
  renderDashboard();
  renderTable();
}

function renderTable() {
  const rows = filteredRows();
  state.viewRows = rows;

  els.recordCount.textContent = `${rows.length} records`;
  els.recordCount.classList.remove('hidden');

  const columns = state.headers.filter((h) => state.visibleColumns.has(h));
  const col = state.sortColumn;

  const headRow = el('tr');
  for (const h of columns) {
    headRow.appendChild(el('th', {
      textContent: h + (col === h ? (state.sortDir === 'asc' ? ' ↑' : ' ↓') : ''),
      on: {
        click: () => {
          if (state.sortColumn === h) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
          else { state.sortColumn = h; state.sortDir = 'asc'; }
          renderTable();
        },
      },
    }));
  }
  els.tableHead.replaceChildren(headRow);

  const frag = document.createDocumentFragment();
  rows.forEach((row, index) => {
    const tr = el('tr');
    for (const h of columns) {
      const td = el('td');
      const cell = row[h];
      if (h === REMARK_COL) td.appendChild(renderRemarkCell(row, index));
      else if (cell) td.appendChild(renderCell(cell, row, index));
      tr.appendChild(td);
    }
    frag.appendChild(tr);
  });
  els.tableBody.replaceChildren(frag);
}

function statusSelect(current, onChange) {
  const select = el('select', { class: `status-select status-${slug(current)}`, on: { change: onChange } });
  for (const v of unique([...STATUSES, current])) select.appendChild(new Option(v, v, false, v === current));
  return select;
}

function renderRemarkCell(row, index) {
  const text = cellText(row[REMARK_COL]);
  return el('div', { class: 'remark-cell' },
    el('span', { class: text ? 'remark-text' : 'remark-empty', textContent: text || '—', title: text }),
    !canEdit() ? null : el('button', {
      type: 'button',
      class: 'icon-btn',
      title: 'Add / edit remark',
      textContent: '✏️',
      on: { click: () => openCompare(index, true) },
    }));
}

function renderCell(cell, row, index) {
  if (cell.type === 'status') {
    if (!canEdit()) {
      return el('span', { class: `status-pill status-${slug(cell.value)}`, textContent: cell.value || 'Pending' });
    }
    return statusSelect(cell.value, async (e) => {
      const ok = await saveRecord(row, { status: e.target.value });
      if (!ok) e.target.value = cellText(row[state.cols.status]);
    });
  }
  if (cell.type === 'image') {
    return el('img', {
      src: cell.value,
      class: 'face-img',
      loading: 'lazy',
      referrerPolicy: 'no-referrer',
      title: 'Click to compare faces',
      on: { click: () => openCompare(index) },
    });
  }
  if (cell.type === 'link') {
    const a = el('a', { href: cell.value.href, textContent: cell.value.text });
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

// ---------- saving status / remark ----------

async function saveRecord(row, changes) {
  try {
    const res = await apiFetch('/api/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gid: state.currentGid, personId: row.__id, ...changes }),
    });
    const { record } = await res.json();
    applyRecord(row, state.cols, record);
    renderStatusFilter();
    renderAll();
    toast(`Saved: ${row.__id}`);
    return true;
  } catch (err) {
    if (!(err instanceof LoginRequiredError)) toast(`Could not save: ${err.message}`, true);
    return false;
  }
}

// ---------- compare view ----------

function openCompare(index, focusRemark = false) {
  if (!state.viewRows[index]) return;
  state.compareIndex = index;
  renderCompare();
  els.compare.classList.remove('hidden');
  if (focusRemark) els.compareRemark.focus();
}

function closeCompare() {
  els.compare.classList.add('hidden');
  state.compareIndex = -1;
}

function stepCompare(delta) {
  const next = state.compareIndex + delta;
  if (next < 0 || next >= state.viewRows.length) return;
  state.compareIndex = next;
  renderCompare();
}

function renderCompare() {
  const row = state.viewRows[state.compareIndex];
  const { cols } = state;
  els.compareTitle.textContent = row.__id;
  els.compareCounter.textContent = `${state.compareIndex + 1} / ${state.viewRows.length}`;
  els.comparePrev.disabled = state.compareIndex === 0;
  els.compareNext.disabled = state.compareIndex === state.viewRows.length - 1;

  const images = state.headers.filter((h) => row[h]?.type === 'image');
  const links = state.headers.filter((h) => row[h]?.type === 'link' && row[h].value.href.includes('drive.google.com'));
  els.compareFaces.replaceChildren(
    ...(images.length
      ? images.map((h) => el('figure', { class: 'compare-face' },
        el('img', { src: row[h].value, referrerPolicy: 'no-referrer', alt: h }),
        el('figcaption', { textContent: h })))
      : [el('p', { class: 'remark-empty', textContent: 'No face images in this row.' })]),
  );

  const info = el('dl', { class: 'compare-dl' });
  const add = (label, value) => { if (value) info.append(el('dt', { textContent: label }), el('dd', { textContent: value })); };
  add('Duplicate type', cellText(row[cols.type]));
  add('Centres', cellText(row[cols.centres]));
  add('Sheet status', row.__sheetStatus);
  add('Last updated', cellText(row[UPDATED_COL]));
  const linkBox = el('div', { class: 'compare-links' },
    ...links.map((h) => el('button', {
      type: 'button',
      class: 'btn btn-secondary',
      textContent: `${h} ↗`,
      on: { click: () => openFrame(drivePreviewUrl(row[h].value.href)) },
    })));
  els.compareInfo.replaceChildren(info, linkBox);

  const current = cellText(row[cols.status]);
  els.compareStatus.replaceChildren(...unique([...STATUSES, current]).map((v) => new Option(v, v, false, v === current)));
  els.compareRemark.value = cellText(row[REMARK_COL]);
  const editable = canEdit();
  els.compareStatus.disabled = !editable;
  els.compareRemark.readOnly = !editable;
  els.compareSave.classList.toggle('hidden', !editable);
  els.compareMsg.textContent = editable ? '' : 'View only';
}

async function saveCompare() {
  if (!canEdit()) return;
  const row = state.viewRows[state.compareIndex];
  if (!row) return;
  const changes = {};
  if (els.compareStatus.value !== cellText(row[state.cols.status])) changes.status = els.compareStatus.value;
  if (els.compareRemark.value.trim() !== cellText(row[REMARK_COL])) changes.remark = els.compareRemark.value;
  if (Object.keys(changes).length === 0) {
    els.compareMsg.textContent = 'Nothing changed.';
    return;
  }
  els.compareSave.disabled = true;
  const ok = await saveRecord(row, changes);
  els.compareSave.disabled = false;
  if (!ok) return;
  // The table may have re-filtered; keep showing the same person if still listed.
  const i = state.viewRows.indexOf(row);
  if (i >= 0) {
    state.compareIndex = i;
    renderCompare();
    els.compareMsg.textContent = 'Saved ✓';
  } else {
    closeCompare();
  }
}

// ---------- send to Google Sheet ----------

async function refreshSyncInfo() {
  const gid = state.currentGid;
  try {
    const res = await apiFetch(`/api/sheet-sync/status?gid=${encodeURIComponent(gid)}`);
    const info = await res.json();
    if (gid !== state.currentGid) return;
    state.sync = info;
    els.syncBtn.title = !info.configured
      ? 'Google Sheet connection is not set up yet'
      : info.last
        ? `Last sent by ${info.last.by} · ${formatTime(info.last.at)}`
        : 'Write website changes into the Google Sheet';
  } catch {
    // Button stays usable; sendToSheet reports any problem.
  }
}

async function sendToSheet() {
  if (state.role !== 'admin') return;
  if (state.sync && !state.sync.configured) {
    alert('Google Sheet connection is not set up yet.\nAsk your admin to finish the Google setup.');
    return;
  }
  const changed = state.rows.filter((r) => cellText(r[UPDATED_COL])).length;
  if (changed === 0) {
    toast('No website changes in this project to send.');
    return;
  }
  const ok = confirm(
    `Write ${changed} record(s) changed on the website into the Google Sheet?\n\n` +
    'Deduction Status and Remark cells in the sheet will be overwritten for these records.',
  );
  if (!ok) return;

  els.syncBtn.disabled = true;
  els.syncBtn.textContent = 'Sending...';
  try {
    const res = await apiFetch('/api/sheet-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gid: state.currentGid }),
    });
    const r = await res.json();
    let msg = `Sheet updated: ${r.updated} changed, ${r.unchanged} already same`;
    if (r.remarkColumnAdded) msg += ', "Remark" column added';
    if (r.notFound.length) msg += `. Not found in sheet: ${r.notFound.join(', ')}`;
    toast(msg, r.notFound.length > 0);
    refreshSyncInfo();
  } catch (err) {
    if (!(err instanceof LoginRequiredError)) toast(`Could not send: ${err.message}`, true);
  } finally {
    els.syncBtn.disabled = false;
    els.syncBtn.textContent = 'Send to Sheet ⬆';
  }
}

// ---------- users (admin) and change password ----------

function openModal(modal) {
  modal.classList.remove('hidden');
}

function closeModal(modal) {
  if (!modal) return;
  modal.classList.add('hidden');
  for (const f of modal.querySelectorAll('form')) f.reset();
  for (const m of modal.querySelectorAll('.form-msg')) { m.textContent = ''; m.className = 'form-msg'; }
}

function formMessage(node, text, ok = false) {
  node.textContent = text;
  node.className = `form-msg ${ok ? 'form-ok' : 'form-error'}`;
}

async function postJson(url, body) {
  const res = await apiFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

function roleSelect(current, onChange) {
  const select = el('select', { class: 'role-select', on: onChange ? { change: onChange } : undefined });
  for (const r of ['admin', 'editor', 'viewer']) select.appendChild(new Option(ROLE_LABELS[r], r, false, r === current));
  return select;
}

async function openUsers() {
  if (state.role !== 'admin') return;
  openModal(els.users);
  els.usersList.replaceChildren(el('p', { class: 'remark-empty', textContent: 'Loading...' }));
  try {
    const res = await apiFetch('/api/users');
    renderUsers((await res.json()).users);
  } catch (err) {
    if (!(err instanceof LoginRequiredError)) {
      els.usersList.replaceChildren(el('p', { class: 'login-error', textContent: err.message }));
    }
  }
}

async function userAction(body, okMessage) {
  try {
    const data = await postJson('/api/users', body);
    renderUsers(data.users);
    toast(okMessage);
    return true;
  } catch (err) {
    if (!(err instanceof LoginRequiredError)) toast(err.message, true);
    return false;
  }
}

function renderUsers(users) {
  const rows = users.map((u) => {
    const isMe = u.name === state.user;
    const locked = u.main || isMe;
    const info = u.main
      ? 'Main admin (Netlify settings)'
      : u.createdBy ? `Added by ${u.createdBy} · ${formatTime(u.createdAt)}` : '';

    const role = locked
      ? el('span', { class: `role-badge role-${u.role}`, textContent: ROLE_LABELS[u.role] })
      : roleSelect(u.role, async (e) => {
        const ok = await userAction({ action: 'role', name: u.name, role: e.target.value },
          `${u.name} is now ${ROLE_LABELS[e.target.value]}`);
        if (!ok) e.target.value = u.role;
      });

    const actions = el('div', { class: 'user-actions' });
    if (isMe) {
      actions.append(el('span', { class: 'remark-empty', textContent: 'You' }));
    } else if (!u.main) {
      const resetBox = el('form', { class: 'reset-box hidden' },
        el('input', { type: 'password', placeholder: 'New password', minLength: 8, required: true, autocomplete: 'new-password' }),
        el('button', { type: 'submit', class: 'btn btn-primary btn-sm', textContent: 'Save' }));
      resetBox.addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = resetBox.querySelector('input');
        await userAction({ action: 'reset', name: u.name, password: input.value },
          `New password set for ${u.name}. Tell them in person.`);
      });
      actions.append(
        el('button', {
          type: 'button', class: 'btn btn-secondary btn-sm', textContent: '🔑 Reset password',
          on: { click: () => { resetBox.classList.toggle('hidden'); resetBox.querySelector('input').focus(); } },
        }),
        el('button', {
          type: 'button', class: 'btn btn-danger btn-sm', textContent: '🗑 Remove',
          on: {
            click: () => {
              if (confirm(`Remove user "${u.name}"?\nThey will be logged out and cannot log in again.`)) {
                userAction({ action: 'remove', name: u.name }, `${u.name} removed`);
              }
            },
          },
        }),
        resetBox,
      );
    }
    return el('li', { class: 'user-row' },
      el('div', { class: 'user-main' },
        el('strong', { textContent: u.name }),
        el('span', { class: 'history-meta', textContent: info })),
      role,
      actions);
  });
  els.usersList.replaceChildren(...rows);
}

async function addUser(e) {
  e.preventDefault();
  const form = els.userAddForm;
  const name = form.elements.name.value.trim().toLowerCase();
  const password = form.elements.password.value;
  const role = form.elements.role.value;
  if (password !== form.elements.confirm.value) {
    formMessage(els.userAddMsg, 'The two passwords do not match.');
    return;
  }
  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const data = await postJson('/api/users', { action: 'add', name, password, role });
    renderUsers(data.users);
    form.reset();
    formMessage(els.userAddMsg, `User "${name}" added as ${ROLE_LABELS[role]}. Tell them the password in person.`, true);
  } catch (err) {
    if (!(err instanceof LoginRequiredError)) formMessage(els.userAddMsg, err.message);
  } finally {
    btn.disabled = false;
  }
}

function openPassword() {
  openModal(els.password);
  els.passwordForm.elements.current.focus();
}

async function changePassword(e) {
  e.preventDefault();
  const f = els.passwordForm.elements;
  if (f.password.value !== f.confirm.value) {
    formMessage(els.passwordMsg, 'The two new passwords do not match.');
    return;
  }
  const btn = els.passwordForm.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    // A wrong current password is a 400, not a 401, so apiFetch won't log us out.
    await postJson('/api/password', { current: f.current.value, password: f.password.value });
    closeModal(els.password);
    toast('Password changed ✓  Other devices are logged out.');
  } catch (err) {
    if (!(err instanceof LoginRequiredError)) formMessage(els.passwordMsg, err.message);
  } finally {
    btn.disabled = false;
  }
}

// ---------- history ----------

async function openHistory() {
  els.history.classList.remove('hidden');
  els.historyList.replaceChildren(el('p', { class: 'remark-empty', textContent: 'Loading...' }));
  try {
    const res = await apiFetch(`/api/audit/history?gid=${encodeURIComponent(state.currentGid)}`);
    const { entries } = await res.json();
    if (!entries.length) {
      els.historyList.replaceChildren(el('p', { class: 'remark-empty', textContent: 'No changes made on the website yet.' }));
      return;
    }
    els.historyList.replaceChildren(...entries.map((e) => el('li', { class: 'history-item' },
      el('div', { class: 'history-meta', textContent: `${formatTime(e.at)} · ${e.by}` }),
      el('div', {},
        el('strong', { textContent: e.personId }),
        ` ${e.field === 'status' ? 'status' : 'remark'}: `,
        el('span', { class: 'history-from', textContent: e.from || '(empty)' }),
        ' → ',
        el('span', { class: 'history-to', textContent: e.to || '(empty)' })))));
  } catch (err) {
    if (err instanceof LoginRequiredError) return;
    els.historyList.replaceChildren(el('p', { class: 'login-error', textContent: err.message }));
  }
}

function closeHistory() {
  els.history.classList.add('hidden');
}

// ---------- all projects overview ----------

async function showOverview() {
  if (state.sheets.length === 0) return;
  state.currentGid = null;
  els.sheetList.value = '';
  els.title.textContent = 'All Projects Summary';
  resetMainArea();
  els.spinner.classList.remove('hidden');
  try {
    const results = await Promise.all(state.sheets.map(async (s) => {
      try {
        const p = await fetchProject(s.gid);
        return { sheet: s, stats: computeStats(p.rows, p.cols) };
      } catch (err) {
        if (err instanceof LoginRequiredError) throw err;
        return { sheet: s, error: err.message };
      }
    }));
    if (state.currentGid !== null) return; // user opened a project meanwhile
    els.spinner.classList.add('hidden');

    const total = emptyStats();
    const keys = Object.keys(total);
    const rows = results.map(({ sheet, stats, error }) => {
      if (stats) keys.forEach((k) => { total[k] += stats[k]; });
      const name = el('button', {
        type: 'button',
        class: 'link-btn',
        textContent: sheet.name,
        on: { click: () => { els.sheetList.value = sheet.gid; loadSheet(sheet); } },
      });
      return el('tr', {}, el('td', {}, name),
        ...(stats ? keys.map((k) => el('td', { class: 'num', textContent: stats[k] }))
          : [el('td', { colSpan: keys.length, class: 'error-text', textContent: error })]));
    });

    const head = el('tr', {}, ...['Project', 'Total', 'Dup. Face', 'Dup. Photo', 'Pending', 'Done', 'Not Duplicate']
      .map((t) => el('th', { textContent: t })));
    const foot = el('tr', { class: 'total-row' }, el('td', { textContent: 'All projects' }),
      ...keys.map((k) => el('td', { class: 'num', textContent: total[k] })));

    els.overview.replaceChildren(
      el('div', { class: 'stat-cards' },
        statCard('Projects', results.length, 'blue'),
        statCard('Total records', total.total, 'blue'),
        statCard('Duplicate Face', total.face, 'purple'),
        statCard('Duplicate Photo', total.photo, 'indigo'),
        statCard('Pending', total.Pending, 'amber'),
        statCard('Done (deducted)', total.DONE, 'green')),
      el('div', { class: 'table-wrapper' },
        el('table', { class: 'data-table overview-table' }, el('thead', {}, head), el('tbody', {}, ...rows, foot))),
    );
    els.overview.classList.remove('hidden');
  } catch (err) {
    els.spinner.classList.add('hidden');
    if (err instanceof LoginRequiredError) return;
    showEmpty('Error loading projects', err.message);
  }
}

// ---------- lightbox (Drive previews) ----------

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

function reportText() {
  const s = computeStats(state.rows, state.cols);
  return `Hello,\n\nPlease find the details for ${els.title.textContent}.\n\n` +
    `Total Records: ${s.total}\nTotal Duplicate Faces: ${s.face}\n` +
    `Total Duplicate Photos: ${s.photo}\nPending: ${s.Pending}\nDone: ${s.DONE}\n` +
    `Not Duplicate: ${s['Not Duplicate']}\n\nRegards,\nCAT AUDIT TEAM`;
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
