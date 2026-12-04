import { json, sessionUser } from '../lib/auth.mjs';

// Tells the page who is logged in and their role (401 if nobody).
export default async (req) => {
  const user = await sessionUser(req);
  return user
    ? json({ user: user.name, role: user.role, main: user.main })
    : json({ error: 'Login required' }, 401);
};

export const config = { path: '/api/me' };
