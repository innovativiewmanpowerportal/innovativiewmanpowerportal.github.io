// Writes status and remarks changed on the website into the Google Sheet,
// only when a user presses "Send to Sheet".
//   GET  /api/sheet-sync/status        -> { configured, email, last }
//   POST /api/sheet-sync  {gid}        -> { updated, unchanged, notFound, remarkColumnAdded }
//
// Website "Pending" is written as an empty cell, matching how the sheet
// already marks pending rows.

import { hasRole, json, requireUser } from '../lib/auth.mjs';
import { getAuditStore } from '../lib/store.mjs';
import { columnLetter, googleConfigured, quoteTab, serviceAccountEmail, sheetsApi } from '../lib/google.mjs';

const toSheetStatus = (s) => (s === 'Pending' ? '' : s);
const norm = (v) => String(v ?? '').trim();

// Pure planning step (exported for tests): which cells to write.
export function planSync(values, records) {
  // Header row: first of the top 10 rows with more than 2 filled cells.
  const headerRow = values.slice(0, 10).findIndex((r) => (r || []).filter((c) => norm(c)).length > 2);
  if (headerRow < 0) throw new Error('Could not find the header row in the sheet.');
  const headers = values[headerRow].map((h) => norm(h).toUpperCase());

  const find = (pred) => headers.findIndex(pred);
  let personCol = find((h) => h.includes('PERSON'));
  if (personCol < 0) personCol = 0;
  let statusCol = find((h) => h.includes('STATUS'));
  let remarkCol = find((h) => h === 'REMARK' || h === 'REMARKS');

  const cells = []; // { row, col, value } (0-based)
  let nextCol = headers.length;
  if (statusCol < 0) {
    statusCol = nextCol++;
    cells.push({ row: headerRow, col: statusCol, value: 'Deduction Status' });
  }
  const anyRemark = Object.values(records).some((r) => r.remark);
  let remarkColumnAdded = false;
  if (remarkCol < 0 && anyRemark) {
    remarkCol = nextCol++;
    remarkColumnAdded = true;
    cells.push({ row: headerRow, col: remarkCol, value: 'Remark' });
  }

  // Person ID -> sheet row. Duplicated IDs are skipped (ambiguous).
  const rowOf = new Map();
  const dup = new Set();
  for (let r = headerRow + 1; r < values.length; r++) {
    const id = norm(values[r]?.[personCol]);
    if (!id) continue;
    if (rowOf.has(id)) dup.add(id);
    rowOf.set(id, r);
  }

  let updated = 0;
  let unchanged = 0;
  const notFound = [];
  for (const [id, rec] of Object.entries(records)) {
    const r = rowOf.get(id);
    if (r === undefined || dup.has(id)) {
      notFound.push(id);
      continue;
    }
    let changed = false;
    if (rec.status !== undefined) {
      const want = toSheetStatus(rec.status);
      if (norm(values[r]?.[statusCol]) !== want) {
        cells.push({ row: r, col: statusCol, value: want });
        changed = true;
      }
    }
    if (rec.remark !== undefined && remarkCol >= 0) {
      if (norm(values[r]?.[remarkCol]) !== norm(rec.remark)) {
        cells.push({ row: r, col: remarkCol, value: rec.remark });
        changed = true;
      }
    }
    if (changed) updated++;
    else unchanged++;
  }
  return { cells, updated, unchanged, notFound, remarkColumnAdded };
}

export default async (req) => {
  const user = await requireUser(req, 'viewer');
  if (user instanceof Response) return user;
  const store = await getAuditStore();
  const url = new URL(req.url);

  if (req.method === 'GET' && url.pathname.endsWith('/status')) {
    const gid = url.searchParams.get('gid') || '';
    const last = /^\d{1,15}$/.test(gid) ? await store.get(`sync/${gid}`) : null;
    return json({ configured: googleConfigured(), email: serviceAccountEmail(), last });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!hasRole(user, 'admin')) return json({ error: 'Only admins can send changes to the Google Sheet' }, 403);
  if (!googleConfigured()) {
    return json({ error: 'Google Sheet connection is not set up yet.' }, 503);
  }

  const { gid } = await req.json().catch(() => ({}));
  if (!/^\d{1,15}$/.test(gid || '')) return json({ error: 'Invalid project' }, 400);
  const sheetId = process.env.GOOGLE_SHEET_ID;

  try {
    const meta = await sheetsApi(`${sheetId}?fields=sheets.properties(sheetId,title)`);
    const tab = meta.sheets?.find((s) => String(s.properties.sheetId) === gid);
    if (!tab) return json({ error: 'This project tab was not found in the sheet.' }, 404);
    const tabName = quoteTab(tab.properties.title);

    const { values = [] } = await sheetsApi(`${sheetId}/values/${encodeURIComponent(tabName)}`);
    const records = (await store.get(`records/${gid}`)) || {};
    const plan = planSync(values, records);

    if (plan.cells.length) {
      await sheetsApi(`${sheetId}/values:batchUpdate`, {
        method: 'POST',
        body: {
          valueInputOption: 'RAW',
          data: plan.cells.map((c) => ({
            range: `${tabName}!${columnLetter(c.col)}${c.row + 1}`,
            values: [[c.value]],
          })),
        },
      });
    }

    const result = {
      updated: plan.updated,
      unchanged: plan.unchanged,
      notFound: plan.notFound,
      remarkColumnAdded: plan.remarkColumnAdded,
    };
    await store.set(`sync/${gid}`, { ...result, by: user.name, at: new Date().toISOString() });
    return json(result);
  } catch (err) {
    return json({ error: err.message }, 502);
  }
};

export const config = { path: ['/api/sheet-sync', '/api/sheet-sync/status'] };
