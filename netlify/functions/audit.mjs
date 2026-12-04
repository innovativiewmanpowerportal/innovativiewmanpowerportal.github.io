// Status and remarks changed on the website, plus who changed what.
//   GET  /api/audit?gid=123                 -> { records: { personId: {...} } }
//   POST /api/audit {gid, personId, status?, remark?}
//   GET  /api/audit/history?gid=123         -> { entries: [...] } newest first
//
// Storage keys:
//   records/<gid>                 one JSON object per project
//   log/<gid>/<time>-<random>     one entry per change (never overwritten)

import { randomBytes } from 'node:crypto';
import { json, requireUser } from '../lib/auth.mjs';
import { getAuditStore } from '../lib/store.mjs';

export const STATUSES = ['Pending', 'DONE', 'Not Duplicate'];
const MAX_REMARK = 500;
const MAX_HISTORY = 200;

const validGid = (gid) => /^\d{1,15}$/.test(gid || '');
const validPerson = (id) => typeof id === 'string' && id.length > 0 && id.length <= 100;

export default async (req) => {
  const user = await requireUser(req, 'viewer');
  if (user instanceof Response) return user;

  const url = new URL(req.url);
  const store = await getAuditStore();

  if (req.method === 'GET') {
    const gid = url.searchParams.get('gid');
    if (!validGid(gid)) return json({ error: 'Invalid project' }, 400);

    if (url.pathname.endsWith('/history')) {
      const keys = (await store.list(`log/${gid}/`)).sort().reverse().slice(0, MAX_HISTORY);
      const entries = (await Promise.all(keys.map((k) => store.get(k)))).filter(Boolean);
      return json({ entries });
    }
    return json({ records: (await store.get(`records/${gid}`)) || {} });
  }

  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (user.role === 'viewer') return json({ error: 'Viewers cannot change records' }, 403);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Bad request' }, 400);
  }
  const { gid, personId } = body;
  if (!validGid(gid) || !validPerson(personId)) return json({ error: 'Invalid record' }, 400);

  const changes = {};
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) return json({ error: 'Invalid status' }, 400);
    changes.status = body.status;
  }
  if (body.remark !== undefined) {
    if (typeof body.remark !== 'string') return json({ error: 'Invalid remark' }, 400);
    changes.remark = body.remark.trim().slice(0, MAX_REMARK);
  }
  if (Object.keys(changes).length === 0) return json({ error: 'Nothing to change' }, 400);

  const key = `records/${gid}`;
  const records = (await store.get(key)) || {};
  const before = records[personId] || {};
  const now = new Date().toISOString();
  const after = { ...before, ...changes, updatedBy: user.name, updatedAt: now };
  records[personId] = after;
  await store.set(key, records);

  for (const [field, to] of Object.entries(changes)) {
    if ((before[field] ?? '') === to) continue;
    const logKey = `log/${gid}/${now}-${randomBytes(4).toString('hex')}`;
    await store.set(logKey, { personId, field, from: before[field] ?? '', to, by: user.name, at: now });
  }
  return json({ record: after });
};

export const config = { path: ['/api/audit', '/api/audit/history'] };
