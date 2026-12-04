// User management for admins.
//   GET  /api/users                                   -> { users: [...], roles }
//   POST /api/users {action:'add',    name, password, role}
//   POST /api/users {action:'role',   name, role}
//   POST /api/users {action:'reset',  name, password}
//   POST /api/users {action:'remove', name}
// Main admins (from PORTAL_USERS) cannot be changed here, and nobody can
// change or remove their own account here (use "Change password").

import {
  ROLES, deleteUser, findUser, hashPassword, json, listUsers, normalizeUsername,
  passwordProblem, requireUser, saveUser, setPassword, validNewUsername,
} from '../lib/auth.mjs';
import { randomBytes } from 'node:crypto';
import { getAuditStore } from '../lib/store.mjs';

async function logAction(by, action, name, detail = '') {
  const store = await getAuditStore();
  const at = new Date().toISOString();
  await store.set(`userlog/${at}-${randomBytes(4).toString('hex')}`, { by, action, name, detail, at });
}

export default async (req) => {
  const admin = await requireUser(req, 'admin');
  if (admin instanceof Response) return admin;

  if (req.method === 'GET') return json({ users: await listUsers(), roles: ROLES });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const body = await req.json().catch(() => ({}));
  const name = normalizeUsername(body.name);
  const now = new Date().toISOString();

  if (body.action === 'add') {
    if (!validNewUsername(name)) {
      return json({ error: 'Username: 2-32 characters, only a-z, 0-9, dot, dash or underscore' }, 400);
    }
    if (!ROLES.includes(body.role)) return json({ error: 'Choose a role' }, 400);
    const problem = passwordProblem(body.password);
    if (problem) return json({ error: problem }, 400);
    if (await findUser(name)) return json({ error: `User "${name}" already exists` }, 409);
    await saveUser(name, {
      hash: await hashPassword(body.password), role: body.role, createdBy: admin.name, createdAt: now,
    });
    await logAction(admin.name, 'add', name, body.role);
    return json({ ok: true, users: await listUsers() });
  }

  if (!['role', 'reset', 'remove'].includes(body.action)) return json({ error: 'Unknown action' }, 400);
  const target = await findUser(name);
  if (!target) return json({ error: 'User not found' }, 404);
  if (target.main) return json({ error: 'Main admin accounts can only be changed in Netlify settings' }, 403);
  if (target.name === admin.name) return json({ error: 'You cannot change your own account here' }, 403);

  if (body.action === 'role') {
    if (!ROLES.includes(body.role)) return json({ error: 'Choose a role' }, 400);
    await saveUser(name, { ...target.rec, role: body.role, updatedBy: admin.name, updatedAt: now });
    await logAction(admin.name, 'role', name, body.role);
  } else if (body.action === 'reset') {
    const problem = passwordProblem(body.password);
    if (problem) return json({ error: problem }, 400);
    await setPassword(target, body.password, admin.name);
    await logAction(admin.name, 'reset', name);
  } else {
    await deleteUser(name);
    await logAction(admin.name, 'remove', name);
  }
  return json({ ok: true, users: await listUsers() });
};

export const config = { path: '/api/users' };
