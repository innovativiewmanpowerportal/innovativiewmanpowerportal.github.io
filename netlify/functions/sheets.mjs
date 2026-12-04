// Fetches the Google Sheet on the server, only for logged-in users.
//   GET /api/sheets/list          -> list of project tabs (Google htmlview page)
//   GET /api/sheets/tab?gid=123   -> one tab as an HTML table
// The sheet id comes from the GOOGLE_SHEET_ID environment variable.

import { json, sessionUser } from '../lib/auth.mjs';

const GOOGLE = 'https://docs.google.com/spreadsheets/d';

export default async (req) => {
  if (!(await sessionUser(req))) return json({ error: 'Login required' }, 401);

  const sheetId = process.env.GOOGLE_SHEET_ID;
  if (!sheetId) return json({ error: 'GOOGLE_SHEET_ID is not set' }, 500);

  const url = new URL(req.url);
  let target;
  if (url.pathname.endsWith('/list')) {
    target = `${GOOGLE}/${sheetId}/htmlview`;
  } else if (url.pathname.endsWith('/tab')) {
    const gid = url.searchParams.get('gid') || '';
    if (!/^\d+$/.test(gid)) return json({ error: 'Invalid sheet' }, 400);
    target = `${GOOGLE}/${sheetId}/htmlview/sheet?headers=true&gid=${gid}`;
  } else {
    return json({ error: 'Not found' }, 404);
  }

  const res = await fetch(target);
  if (!res.ok) return json({ error: `Google Sheets error ${res.status}` }, 502);
  return new Response(await res.text(), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' },
  });
};

export const config = { path: ['/api/sheets/list', '/api/sheets/tab'] };
