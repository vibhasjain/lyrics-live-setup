// GET /api/now — what's playing on Spotify right now, with the current lyric line and its English.
//   ?full=1         include every timed line
//   ?format=text    plain text for agents
import { getStore } from '@netlify/blobs';
import { accessToken, lyricsFor, lineAt, json, keyOk, SITE } from '../lib/live.mjs';

// While Spotify has us blocked (429), answer from here instead of calling it again (each call can extend the block).
const hold = () => getStore({ name: 'auth', consistency: 'strong' });

const fmt = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

export default async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, x-api-key' } });
  if (!keyOk(req)) return json({ error: 'forbidden', detail: 'Send the key: Authorization: Bearer <key>, x-api-key, or ?key=' }, 403);
  const u = new URL(req.url);
  const full = u.searchParams.has('full'), asText = u.searchParams.get('format') === 'text';

  let token;
  try { token = await accessToken(); } catch (e) { return json({ error: 'spotify_auth_failed', detail: e.message, login: SITE + '/api/login' }, 502); }
  if (!token) return json({ error: 'not_logged_in', login: SITE + '/api/login' }, 401);

  const until = Number(await hold().get('spotify-hold')) || 0;
  if (Date.now() < until) return json({ error: 'spotify_rate_limited', retry_after_s: Math.ceil((until - Date.now()) / 1000) }, 429);

  const t0 = Date.now();
  const r = await fetch('https://api.spotify.com/v1/me/player/currently-playing', { headers: { authorization: 'Bearer ' + token } });
  const sampledAt = (t0 + Date.now()) / 2; // Spotify's progress_ms is roughly as of mid-request
  if (r.status === 429) {
    const s = Math.max(Number(r.headers.get('retry-after')) || 0, 5);
    await hold().set('spotify-hold', String(Date.now() + s * 1000));
    return json({ error: 'spotify_rate_limited', retry_after_s: s }, 429);
  }
  if (r.status !== 200 && r.status !== 204) return json({ error: `spotify_${r.status}` }, 502);
  const p = r.status === 204 ? null : await r.json();

  if (!p || !p.item || p.currently_playing_type !== 'track') {
    const body = { playing: Boolean(p && p.is_playing), track: null, note: p ? 'Not a song (ad, podcast or unknown).' : 'Nothing playing.', as_of: new Date().toISOString() };
    return asText ? new Response(body.note + '\n', { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' } }) : json(body);
  }

  const i = p.item;
  const track = {
    id: i.id, name: i.name, artists: i.artists.map(a => a.name), album: i.album.name,
    duration_ms: i.duration_ms, url: i.external_urls?.spotify, image: i.album.images?.[0]?.url,
  };
  const lyr = await lyricsFor(track);
  const now = Date.now();
  const position_ms = Math.min(p.progress_ms + (p.is_playing ? now - sampledAt : 0), track.duration_ms);
  const synced = lyr.status === 'synced';
  const idx = synced ? lineAt(lyr.lines, position_ms) : -1;
  const line = k => (synced && k >= 0 && k < lyr.lines.length ? { index: k, ...lyr.lines[k] } : null);

  const body = {
    playing: p.is_playing,
    position_ms: Math.round(position_ms),
    as_of: new Date(now).toISOString(),
    track,
    lyrics: { status: lyr.status, language: lyr.language || null, source: 'lrclib', lrclib_id: lyr.lrclib_id || null,
      translation: lyr.translated ? { language: lyr.translation_language, source: 'google-machine' } : null },
    line: line(idx),
    previous: line(idx - 1),
    next: line(idx + 1),
    ...(full ? { lines: lyr.lines } : {}),
  };

  if (!asText) return json(body);
  const out = [`${track.name} — ${track.artists.join(', ')} (${fmt(body.position_ms)} / ${fmt(track.duration_ms)}, ${p.is_playing ? 'playing' : 'paused'})`];
  const show = l => [l.text || '♪', ...(l.translation ? [`  ${l.translation}`] : [])];
  if (full) for (const [k, l] of lyr.lines.entries()) out.push(...show(l).map(s => (k === idx ? '> ' : '  ') + s));
  else if (!synced) out.push(lyr.status === 'instrumental' ? 'Instrumental.' : lyr.status === 'plain' ? 'Lyrics found but not timed; add ?full=1.' : 'No lyrics found.');
  else for (const l of [body.previous, body.line, body.next]) if (l) out.push(...show(l).map(s => (l === body.line ? '> ' : '  ') + s));
  return new Response(out.join('\n') + '\n', { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' } });
};

export const config = { path: '/api/now' };
