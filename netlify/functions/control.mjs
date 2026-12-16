// POST /api/control?action=play|pause|seek|next|previous[&position_ms=N] (key required): drives the owner's Spotify.
// Clients send one call per finished gesture (a scrub seeks once on release), never one per move: Spotify's quota is shared.
import { accessToken, json, keyOk, SITE, spotifyHeld, holdSpotify } from '../lib/live.mjs';

const ACTIONS = { play: 'PUT', pause: 'PUT', seek: 'PUT', next: 'POST', previous: 'POST' };

export default async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'authorization, x-api-key' } });
  if (req.method !== 'POST') return json({ error: 'post_only' }, 405);
  if (!keyOk(req)) return json({ error: 'forbidden' }, 403);
  const u = new URL(req.url), action = u.searchParams.get('action');
  if (!ACTIONS[action]) return json({ error: 'bad_action', actions: Object.keys(ACTIONS) }, 400);
  const pos = Math.round(Number(u.searchParams.get('position_ms') || NaN)); // missing is not 0
  if (action === 'seek' && !(pos >= 0)) return json({ error: 'bad_position_ms' }, 400);

  let token;
  try { token = await accessToken(); } catch (e) { return json({ error: 'spotify_auth_failed', detail: e.message, login: SITE + '/api/login' }, 502); }
  if (!token) return json({ error: 'not_logged_in', login: SITE + '/api/login' }, 401);
  const held = await spotifyHeld();
  if (held) return json({ error: 'spotify_rate_limited', retry_after_s: held }, 429);

  const r = await fetch(`https://api.spotify.com/v1/me/player/${action}${action === 'seek' ? '?position_ms=' + pos : ''}`,
    { method: ACTIONS[action], headers: { authorization: 'Bearer ' + token } });
  console.log('control', action, r.status); // shows in the function log: did Spotify take it?
  if (r.status === 429) return json({ error: 'spotify_rate_limited', retry_after_s: await holdSpotify(r) }, 429);
  if (r.ok) return json({ ok: true, action, ...(action === 'seek' ? { position_ms: pos } : {}) });
  const e = (await r.json().catch(() => ({}))).error || {};
  const msg = e.message || '';
  if (r.status === 404 || e.reason === 'NO_ACTIVE_DEVICE') return json({ error: 'no_active_device', detail: 'Open Spotify on a device first.' }, 409);
  if (e.reason === 'PREMIUM_REQUIRED') return json({ error: 'premium_required' }, 403);
  // The login predates user-modify-playback-state: one new login at /api/login fixes it.
  if (r.status === 401 || /scope|permission/i.test(msg)) return json({ error: 'relogin', login: SITE + '/api/login', detail: msg }, 403);
  return json({ error: `spotify_${r.status}`, reason: e.reason || null, detail: msg }, 502);
};

export const config = { path: '/api/control' };
