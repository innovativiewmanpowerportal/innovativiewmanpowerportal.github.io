import { checkPassword, json, makeSessionCookie } from '../lib/auth.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Bad request' }, 400);
  }

  const user = await checkPassword(body.username, body.password);
  if (!user) {
    // Small pause makes password guessing slower.
    await new Promise((r) => setTimeout(r, 700));
    return json({ error: 'Incorrect username or password' }, 401);
  }
  return json({ user: user.name, role: user.role }, 200, { 'Set-Cookie': makeSessionCookie(user) });
};

export const config = { path: '/api/login' };
