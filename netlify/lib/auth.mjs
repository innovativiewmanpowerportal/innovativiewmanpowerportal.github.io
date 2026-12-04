// Shared login helpers for the Netlify Functions.
//
// Secrets live in Netlify environment variables, never in this (public) repo:
//   PORTAL_USERS    JSON object {"username": "scrypt$<saltHex>$<hashHex>", ...}
//                   made with tools/manage_users.py
//   SESSION_SECRET  long random string used to sign login cookies.
//                   Changing it logs everyone out.

import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

const COOKIE_NAME = 'portal_session';
export const SESSION_SECONDS = 12 * 60 * 60; // stay logged in for 12 hours

// Must match tools/manage_users.py
const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 64;

function sessionSecret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET is missing or too short');
  return s;
}

function loadUsers() {
  try {
    return JSON.parse(process.env.PORTAL_USERS || '{}');
  } catch {
    throw new Error('PORTAL_USERS is not valid JSON');
  }
}

export function normalizeUsername(name) {
  return String(name || '').trim().toLowerCase();
}

// Returns the normalized username if the password is right, otherwise null.
export function checkPassword(username, password) {
  const name = normalizeUsername(username);
  const stored = loadUsers()[name];
  // Hash even for unknown users so response time doesn't reveal who exists.
  const [scheme, saltHex, hashHex] = (stored || 'scrypt$00$00').split('$');
  const actual = scryptSync(String(password || ''), Buffer.from(saltHex, 'hex'), KEY_LEN, SCRYPT);
  const expected = Buffer.from(hashHex, 'hex');
  const ok = Boolean(stored) && scheme === 'scrypt' &&
    expected.length === actual.length && timingSafeEqual(actual, expected);
  return ok ? name : null;
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function signature(payload) {
  return b64url(createHmac('sha256', sessionSecret()).update(payload).digest());
}

export function makeSessionCookie(username) {
  const payload = b64url(JSON.stringify({ u: username, exp: Date.now() + SESSION_SECONDS * 1000 }));
  const token = `${payload}.${signature(payload)}`;
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

// Returns the logged-in username for this request, or null.
export function sessionUser(req) {
  const cookies = req.headers.get('cookie') || '';
  const match = cookies.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`));
  if (!match) return null;
  const [payload, sig] = match[1].split('.');
  if (!payload || !sig) return null;

  const expected = Buffer.from(signature(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;

  try {
    const { u, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (typeof u !== 'string' || typeof exp !== 'number' || Date.now() > exp) return null;
    // A user removed from PORTAL_USERS loses access at once, even with a valid cookie.
    return loadUsers()[u] ? u : null;
  } catch {
    return null;
  }
}

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}
