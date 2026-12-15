// POST /api/callback?code=&state= — the page forwards Spotify's redirect here; we finish the login server-side.
import { exchangeCode, json } from '../lib/live.mjs';

export default async req => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const u = new URL(req.url);
  const code = u.searchParams.get('code'), state = u.searchParams.get('state');
  const cookie = (req.headers.get('cookie') || '').match(/(?:^|;\s*)pkce=([^;]+)/)?.[1] || '';
  const [savedState, verifier] = cookie.split('.');
  const clear = { 'set-cookie': 'pkce=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' };
  if (!code || !state || state !== savedState || !verifier) return json({ error: 'bad_state' }, 400, clear);
  try {
    return json({ ok: true, user: await exchangeCode(code, verifier) }, 200, clear);
  } catch (e) {
    return json({ error: 'login_failed', detail: e.message }, 400, clear);
  }
};

export const config = { path: '/api/callback' };
