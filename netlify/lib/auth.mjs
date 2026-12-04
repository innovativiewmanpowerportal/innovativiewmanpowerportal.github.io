// Shared login helpers for the Netlify Functions.
//
// Users come from two places:
//   1. PORTAL_USERS (Netlify environment variable, made with tools/manage_users.py)
//      JSON {"username": "scrypt$<saltHex>$<hashHex>", ...}
//      These are "main admins": always admin, cannot be removed from the website.
//   2. Users added on the website (Users page). Kept in the store under users/<name>.
//
// A main admin can change their password on the website. That new password is
// used until PORTAL_USERS is changed for them again, so if a main admin forgets
// it, setting a new hash in PORTAL_USERS (old way) always works as a rescue.
//
// SESSION_SECRET signs the login cookies. Changing it logs everyone out.

import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { getAuditStore } from './store.mjs';

const COOKIE_NAME = 'portal_session';
export const SESSION_SECONDS = 12 * 60 * 60; // stay logged in for 12 hours

export const ROLES = ['admin', 'editor', 'viewer'];
const RANK = { viewer: 0, editor: 1, admin: 2 };
export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 128;

// Must match tools/manage_users.py
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LEN = 64;

function sessionSecret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET is missing or too short');
  return s;
}

export function envUsers() {
  try {
    return JSON.parse(process.env.PORTAL_USERS || '{}');
  } catch {
    throw new Error('PORTAL_USERS is not valid JSON');
  }
}

export function normalizeUsername(name) {
  return String(name || '').trim().toLowerCase();
}

// Names allowed for users added on the website.
export const validNewUsername = (name) => /^[a-z0-9][a-z0-9._-]{1,31}$/.test(name);
const storeKey = (name) => `users/${name}`;

const scryptAsync = (password, salt) => new Promise((resolve, reject) => {
  scrypt(String(password), salt, KEY_LEN, SCRYPT, (err, key) => (err ? reject(err) : resolve(key)));
});

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

async function verifyHash(stored, password) {
  // Hash even when there is no user, so response time doesn't reveal who exists.
  const [scheme, saltHex, hashHex] = (stored || 'scrypt$00$00').split('$');
  const actual = await scryptAsync(String(password || ''), Buffer.from(saltHex || '', 'hex'));
  const expected = Buffer.from(hashHex || '', 'hex');
  return Boolean(stored) && scheme === 'scrypt' &&
    expected.length === actual.length && timingSafeEqual(actual, expected);
}

// Full user record (including the password hash) or null.
export async function findUser(username) {
  const name = normalizeUsername(username);
  if (!name) return null;
  const envHash = envUsers()[name];
  const store = await getAuditStore();
  const rec = (envHash || validNewUsername(name)) ? await store.get(storeKey(name)) : null;

  if (envHash) {
    // Website password only counts while PORTAL_USERS still has the hash it replaced.
    const hash = rec && rec.envHash === envHash ? rec.hash : envHash;
    return { name, hash, role: 'admin', main: true, rec };
  }
  // rec.envHash marks a main admin's website password: worthless once removed from PORTAL_USERS.
  if (rec && rec.hash && !rec.envHash && ROLES.includes(rec.role)) {
    return { name, hash: rec.hash, role: rec.role, main: false, rec };
  }
  return null;
}

// Every user, without password hashes.
export async function listUsers() {
  const store = await getAuditStore();
  const env = envUsers();
  const result = Object.keys(env).map((name) => ({ name, role: 'admin', main: true }));
  const keys = await store.list('users/');
  for (const key of keys) {
    const name = key.slice('users/'.length);
    if (env[name]) continue;
    const rec = await store.get(key);
    if (!rec || rec.envHash || !ROLES.includes(rec.role)) continue;
    result.push({
      name, role: rec.role, main: false,
      createdBy: rec.createdBy, createdAt: rec.createdAt,
      updatedBy: rec.updatedBy, updatedAt: rec.updatedAt,
    });
  }
  return result.sort((a, b) => (RANK[b.role] - RANK[a.role]) || a.name.localeCompare(b.name));
}

export async function saveUser(name, data) {
  const store = await getAuditStore();
  await store.set(storeKey(name), data);
}

export async function deleteUser(name) {
  const store = await getAuditStore();
  await store.delete(storeKey(name));
}

// Returns the user if the password is right, otherwise null.
export async function checkPassword(username, password) {
  const user = await findUser(username);
  const ok = await verifyHash(user?.hash, password);
  return ok ? user : null;
}

export async function setPassword(user, newPassword, by) {
  const now = new Date().toISOString();
  const hash = await hashPassword(newPassword);
  if (user.main) {
    await saveUser(user.name, { hash, role: 'admin', envHash: envUsers()[user.name], updatedBy: by, updatedAt: now });
  } else {
    await saveUser(user.name, { ...user.rec, hash, updatedBy: by, updatedAt: now });
  }
  return { ...user, hash };
}

export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    return `Password must be at least ${MIN_PASSWORD} characters`;
  }
  if (password.length > MAX_PASSWORD) return 'Password is too long';
  return null;
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function signature(payload) {
  return b64url(createHmac('sha256', sessionSecret()).update(payload).digest());
}

// Short fingerprint of the password hash: a password change logs out old sessions.
function passwordVersion(hash) {
  return b64url(createHmac('sha256', sessionSecret()).update(`pv:${hash}`).digest()).slice(0, 16);
}

export function makeSessionCookie(user) {
  const payload = b64url(JSON.stringify({
    u: user.name, pv: passwordVersion(user.hash), exp: Date.now() + SESSION_SECONDS * 1000,
  }));
  const token = `${payload}.${signature(payload)}`;
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

// Returns the logged-in user {name, role, main, hash, rec} for this request, or null.
// Role is read fresh every time, so role changes and removals apply at once.
export async function sessionUser(req) {
  const cookies = req.headers.get('cookie') || '';
  const match = cookies.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`));
  if (!match) return null;
  const [payload, sig] = match[1].split('.');
  if (!payload || !sig) return null;

  const expected = Buffer.from(signature(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;

  let claims;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  } catch {
    return null;
  }
  const { u, pv, exp } = claims;
  if (typeof u !== 'string' || typeof exp !== 'number' || Date.now() > exp) return null;
  const user = await findUser(u);
  if (!user || pv !== passwordVersion(user.hash)) return null;
  return user;
}

export const hasRole = (user, role) => Boolean(user) && RANK[user.role] >= RANK[role];

// In a function: const user = await requireUser(req, 'editor'); if (user instanceof Response) return user;
export async function requireUser(req, role = 'viewer') {
  const user = await sessionUser(req);
  if (!user) return json({ error: 'Login required' }, 401);
  if (!hasRole(user, role)) return json({ error: 'You do not have permission for this' }, 403);
  return user;
}

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}
