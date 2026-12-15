// Shared server code: Spotify auth (PKCE, no client secret), now-playing, LRCLIB lyrics, Google machine translation.
import { getStore } from '@netlify/blobs';
import { timingSafeEqual } from 'node:crypto';

export const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID; // from your Spotify app; public identifier, not a secret
export const SITE = (process.env.SITE_URL || process.env.URL || '').replace(/\/$/, ''); // your Netlify site address
export const REDIRECT = SITE + '/';
export const SCOPES = 'user-read-currently-playing user-read-playback-state';
const UA = 'lyrics-live (personal)';

const auth = () => getStore({ name: 'auth', consistency: 'strong' });
const cache = () => getStore({ name: 'lyrics' });

export const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body, null, 2), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*', ...extra },
});

export const b64url = bytes => Buffer.from(bytes).toString('base64url');

// Access key for /api/now: "Authorization: Bearer <key>", "x-api-key: <key>" or "?key=<key>".
export function keyOk(req) {
  const want = process.env.LIVE_KEY;
  if (!want) return false; // fail closed if the key isn't configured
  const auth = req.headers.get('authorization') || '';
  const got = (auth.startsWith('Bearer ') ? auth.slice(7) : '') || req.headers.get('x-api-key') || new URL(req.url).searchParams.get('key') || '';
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------- auth ----------
async function tokenRequest(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...params }),
  });
  if (!r.ok) throw new Error(`spotify token ${r.status}`);
  return r.json();
}

export async function exchangeCode(code, verifier) {
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier });
  const me = await (await fetch('https://api.spotify.com/v1/me', { headers: { authorization: 'Bearer ' + t.access_token } })).json();
  const prev = await auth().get('spotify', { type: 'json' });
  // Only the first account that logs in owns this deployment.
  if (prev && prev.user_id && prev.user_id !== me.id) throw new Error('different Spotify account');
  await auth().setJSON('spotify', {
    user_id: me.id, user_name: me.display_name,
    access_token: t.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + t.expires_in * 1000,
  });
  return me.display_name || me.id;
}

export async function accessToken() {
  const a = await auth().get('spotify', { type: 'json' });
  if (!a) return null;
  if (a.expires_at > Date.now() + 60_000) return a.access_token;
  const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: a.refresh_token });
  await auth().setJSON('spotify', {
    ...a, access_token: t.access_token, refresh_token: t.refresh_token || a.refresh_token, expires_at: Date.now() + t.expires_in * 1000,
  });
  return t.access_token;
}

// ---------- lyrics ----------
export function parseLrc(lrc) {
  const out = [];
  for (const raw of lrc.split('\n')) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of stamps) out.push({ start_ms: Math.round((+m[1] * 60 + +m[2]) * 1000), text });
  }
  return out.sort((a, b) => a.start_ms - b.start_ms);
}

// "Song - Remastered 2011" / "Song (feat. X)" -> "Song"
const cleanTitle = s => s.replace(/\s+-\s+.*$/, '').replace(/\s*[([].*?[)\]]/g, '').trim();

async function lrclib(path) {
  const r = await fetch('https://lrclib.net/api/' + path, { headers: { 'user-agent': UA } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`lrclib ${r.status}`);
  return r.json();
}

// Some LRCLIB uploads are typed in ALL CAPS.
export const shouting = text => {
  const ls = text.split('\n').map(l => l.replace(/\[[^\]]*\]/g, '').replace(/[^\p{L}]/gu, '')).filter(l => l.length > 1);
  return ls.length > 0 && ls.filter(l => l === l.toUpperCase()).length / ls.length > 0.6;
};
export const sentenceCase = s => s.toLocaleLowerCase()
  .replace(/^(\P{L}*)(\p{L})/u, (_, pre, c) => pre + c.toLocaleUpperCase())
  .replace(/(^|[^\p{L}])i(?=[^\p{L}]|$)/gu, '$1I');

export async function findLyrics(track) {
  const sec = Math.round(track.duration_ms / 1000);
  const exact = await lrclib('get?' + new URLSearchParams({ artist_name: track.artists[0], track_name: track.name, album_name: track.album, duration: sec }));
  if (exact && exact.instrumental) return { status: 'instrumental', lines: [], lrclib_id: exact.id };
  const cands = exact ? [exact] : [];
  for (const name of [...new Set([track.name, cleanTitle(track.name)])]) {
    cands.push(...((await lrclib('search?' + new URLSearchParams({ artist_name: track.artists[0], track_name: name }))) || []));
  }
  // Timed lyrics first, then a matching length, then normal casing.
  const score = h => (h.syncedLyrics ? 4 : h.plainLyrics ? 1 : 0) + (Math.abs(h.duration - sec) <= 3 ? 2 : 0)
    + (shouting(h.syncedLyrics || h.plainLyrics || '') ? 0 : 1) + (h === exact ? 0.5 : 0);
  const hit = cands.sort((a, b) => score(b) - score(a))[0];
  if (!hit || (!hit.syncedLyrics && !hit.plainLyrics)) return { status: 'none', lines: [] };
  const raw = hit.syncedLyrics || hit.plainLyrics;
  const lines = hit.syncedLyrics ? parseLrc(raw) : raw.split('\n').map(text => ({ start_ms: null, text: text.trim() }));
  if (shouting(raw)) for (const l of lines) l.text = sentenceCase(l.text);
  return { status: hit.syncedLyrics ? 'synced' : 'plain', lines, lrclib_id: hit.id };
}

// Google's free endpoint (the one Chrome's dictionary extension uses; unofficial). sl=auto also reports each line's language.
async function gtranslate(texts, tl) {
  const map = new Map();
  for (let i = 0; i < texts.length; i += 20) {
    const batch = texts.slice(i, i + 20);
    const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${tl}&` + batch.map(t => 'q=' + encodeURIComponent(t)).join('&');
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } });
    if (!r.ok) throw new Error(`translate ${r.status}`);
    const out = await r.json();
    batch.forEach((t, j) => { const v = out[j]; const [text, lang] = Array.isArray(v) ? v : [v, null]; map.set(t, { text, lang }); });
  }
  return map;
}

// Rule: English songs get Spanish; Spanish and every other language get English.
export const targetFor = language => (language === 'en' ? 'es' : 'en');

export async function translate(lines) {
  const uniq = [...new Set(lines.map(l => l.text).filter(Boolean))];
  let map = await gtranslate(uniq, 'en');
  const langs = [...map.values()].map(v => v.lang).filter(Boolean);
  const count = x => langs.filter(y => y === x).length;
  const language = [...new Set(langs)].sort((x, y) => count(y) - count(x))[0] || null;
  const target = targetFor(language);
  if (target !== 'en') map = await gtranslate(uniq, target);
  for (const l of lines) {
    const m = map.get(l.text);
    // A line already in the target language (e.g. an English line in a Spanish song) gets no translation.
    l.translation = !m || m.lang === target || m.text === l.text ? null : m.text;
  }
  return { language, target };
}

const CACHE_V = 'v3/'; // bump when the cached shape changes

export async function lyricsFor(track) {
  const key = CACHE_V + track.id;
  let c = await cache().get(key, { type: 'json' });
  if (!c) {
    c = { ...(await findLyrics(track)), translated: false, fetched_at: new Date().toISOString() };
    await cache().setJSON(key, c);
  }
  if (!c.translated && c.lines.some(l => l.text)) {
    try {
      const { language, target } = await translate(c.lines);
      Object.assign(c, { language, translation_language: target, translated: true });
      await cache().setJSON(key, c);
    } catch { /* retry next call */ }
  }
  return c;
}

// Index of the last line with start_ms <= pos, or -1.
export function lineAt(lines, pos) {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start_ms <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
