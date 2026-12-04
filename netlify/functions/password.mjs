// Any logged-in user changes their own password.
//   POST /api/password {current, password}
// Other open sessions of this user are logged out; this one stays logged in.

import {
  checkPassword, json, makeSessionCookie, passwordProblem, sessionUser, setPassword,
} from '../lib/auth.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const user = await sessionUser(req);
  if (!user) return json({ error: 'Login required' }, 401);

  const body = await req.json().catch(() => ({}));
  if (!(await checkPassword(user.name, body.current))) {
    await new Promise((r) => setTimeout(r, 700));
    return json({ error: 'Current password is wrong' }, 400);
  }
  const problem = passwordProblem(body.password);
  if (problem) return json({ error: problem }, 400);
  if (body.password === body.current) return json({ error: 'New password must be different' }, 400);

  const updated = await setPassword(user, body.password, user.name);
  return json({ ok: true }, 200, { 'Set-Cookie': makeSessionCookie(updated) });
};

export const config = { path: '/api/password' };
