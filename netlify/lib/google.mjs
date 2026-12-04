// Minimal Google Sheets API client using a service account (no extra packages).
//
// Environment variables (Netlify dashboard), made with tools/google_key.py:
//   GOOGLE_CLIENT_EMAIL   the service account's e-mail
//   GOOGLE_PRIVATE_KEY    its private key (newlines may be written as \n)
// The Google Sheet must be shared with GOOGLE_CLIENT_EMAIL as Editor.

import { createSign } from 'node:crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

export function googleConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_EMAIL && process.env.GOOGLE_PRIVATE_KEY);
}

export function serviceAccountEmail() {
  return process.env.GOOGLE_CLIENT_EMAIL || '';
}

const b64url = (data) => Buffer.from(data).toString('base64url');

let cachedToken = null;

async function accessToken(fetchImpl) {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.value;

  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: process.env.GOOGLE_CLIENT_EMAIL,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  }));
  const key = process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n');
  const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(key, 'base64url');

  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${signature}`,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google login failed: ${data.error_description || data.error || res.status}`);
  cachedToken = { value: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  return cachedToken.value;
}

export async function sheetsApi(path, { method = 'GET', body, fetchImpl = fetch } = {}) {
  const token = await accessToken(fetchImpl);
  const res = await fetchImpl(`${SHEETS}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error?.message || `HTTP ${res.status}`;
    if (res.status === 403) {
      throw new Error(`No permission. Share the Google Sheet with ${serviceAccountEmail()} as Editor. (${msg})`);
    }
    throw new Error(`Google Sheets error: ${msg}`);
  }
  return data;
}

// 0 -> A, 25 -> Z, 26 -> AA
export function columnLetter(index) {
  let s = '';
  let n = index + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export const quoteTab = (title) => `'${title.replace(/'/g, "''")}'`;
