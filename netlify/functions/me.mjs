import { json, sessionUser } from '../lib/auth.mjs';

// Tells the page who is logged in (401 if nobody).
export default async (req) => {
  const user = sessionUser(req);
  return user ? json({ user }) : json({ error: 'Login required' }, 401);
};

export const config = { path: '/api/me' };
