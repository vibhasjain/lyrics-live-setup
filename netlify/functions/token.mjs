// GET /api/token (key required) — the current Spotify access token (read-only scopes) for an optional push server (see SKILL.md).
// Only Netlify refreshes the token, so two refreshers never invalidate each other's refresh token.
import { accessToken, json, keyOk } from '../lib/live.mjs';
import { getStore } from '@netlify/blobs';

export default async req => {
  if (!keyOk(req)) return json({ error: 'forbidden' }, 403);
  const access_token = await accessToken();
  if (!access_token) return json({ error: 'not_logged_in' }, 401);
  const a = await getStore({ name: 'auth', consistency: 'strong' }).get('spotify', { type: 'json' });
  return json({ access_token, expires_at: a.expires_at });
};

export const config = { path: '/api/token' };
