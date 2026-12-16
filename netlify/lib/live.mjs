// Shared server code: Spotify auth (PKCE, no client secret), now-playing, LRCLIB lyrics, Google machine translation.
import { getStore } from '@netlify/blobs';
import { timingSafeEqual } from 'node:crypto';

export const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID; // from your Spotify app; public identifier, not a secret
export const SITE = (process.env.SITE_URL || process.env.URL || '').replace(/\/$/, ''); // your Netlify site address
export const REDIRECT = SITE + '/';
export const SCOPES = 'user-read-currently-playing user-read-playback-state user-modify-playback-state'; // modify: /api/control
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

// While Spotify has us blocked (429), answer from here instead of calling it again (each call can extend the block).
// Every Spotify call on this Client ID shares one quota: /api/now, /api/control and the Fly stream.
export async function spotifyHeld() {
  const until = Number(await auth().get('spotify-hold')) || 0;
  return Date.now() < until ? Math.ceil((until - Date.now()) / 1000) : 0;
}
export async function holdSpotify(r) {
  const s = Math.max(Number(r.headers.get('retry-after')) || 0, 5);
  await auth().set('spotify-hold', String(Date.now() + s * 1000));
  return s;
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

// One time budget per request: Netlify cuts a function off at 10 s, and a hung lookup must not cost the whole answer.
const budget = (end, cap = 4000) => {
  const ms = Math.min(cap, end - Date.now());
  if (ms < 200) throw new Error('out of time');
  return AbortSignal.timeout(ms);
};

async function lrclib(path, end) {
  const r = await fetch('https://lrclib.net/api/' + path, { headers: { 'user-agent': UA }, signal: budget(end) });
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

export async function findLyrics(track, end = Date.now() + 8000) {
  const sec = Math.round(track.duration_ms / 1000);
  const exact = await lrclib('get?' + new URLSearchParams({ artist_name: track.artists[0], track_name: track.name, album_name: track.album, duration: sec }), end);
  if (exact && exact.instrumental) return { status: 'instrumental', lines: [], lrclib_id: exact.id };
  const cands = exact ? [exact] : [];
  for (const name of [...new Set([track.name, cleanTitle(track.name)])]) {
    cands.push(...((await lrclib('search?' + new URLSearchParams({ artist_name: track.artists[0], track_name: name }), end)) || []));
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

async function getJSON(url, end, tries = 1) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: budget(end) });
      if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
      return await r.json();
    } catch (e) { if (i >= tries) throw e; }
  }
}

// Free translators, all unofficial or quota-bound, tried in order per batch of 20: Google's Chrome-dictionary endpoint
// (sl=auto reports each line's language), Google's gtx endpoint, then MyMemory line by line for whatever is still missing.
// Returns what it got; lines nobody answered are missing from the map.
async function gtranslate(texts, tl, sl, end) {
  const map = new Map();
  const put = (t, text, lang) => { if (typeof text === 'string' && text.trim()) map.set(t, { text: text.trim(), lang: lang || null }); };
  const q = encodeURIComponent;
  for (let i = 0; i < texts.length; i += 20) {
    const batch = texts.slice(i, i + 20);
    try {
      const out = await getJSON(`https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${sl}&tl=${tl}&` + batch.map(t => 'q=' + q(t)).join('&'), end, 2);
      batch.forEach((t, j) => { const v = out[j]; const [text, lang] = Array.isArray(v) ? v : [v, null]; put(t, text, lang); });
    } catch { /* next translator */ }
    const left = batch.filter(t => !map.has(t));
    if (left.length) try {
      const out = await getJSON(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=` + q(left.join('\n')), end);
      const got = out[0].map(s => s[0]).join('').split('\n');
      if (got.length === left.length) left.forEach((t, j) => put(t, got[j], out[2]));
    } catch { /* next translator */ }
    for (const t of batch.filter(t => !map.has(t))) {
      try {
        const out = await getJSON(`https://api.mymemory.translated.net/get?langpair=${sl === 'auto' ? 'autodetect' : sl}|${tl}&q=` + q(t), end);
        if (out.responseStatus !== 200) break; // quota used up
        put(t, out.responseData.translatedText, out.responseData.detectedLanguage);
      } catch { break; }
    }
  }
  return map;
}

// Share of words two lines have in common (1 = same words). "Good morning everybody" vs "Good morning everyone" = .67.
export const overlap = (a, b) => {
  const set = s => new Set(s.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
  const A = set(a), B = set(b);
  if (!A.size || !B.size) return 1;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.max(A.size, B.size);
};
const bare = s => s.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// Rule: English songs get Spanish; Spanish and every other language get English.
export const targetFor = language => (language === 'en' ? 'es' : 'en');

export async function translate(lines, end = Date.now() + 8000) {
  const uniq = [...new Set(lines.map(l => l.text).filter(Boolean))];
  let map = await gtranslate(uniq, 'en', 'auto', end);
  if (!map.size) throw new Error('translate: every translator failed');
  const langs = [...map.values()].map(v => v.lang).filter(Boolean);
  const count = x => langs.filter(y => y === x).length;
  const language = [...new Set(langs)].sort((x, y) => count(y) - count(x))[0] || null;
  const target = targetFor(language);
  if (target !== 'en') map = await gtranslate(uniq, target, 'auto', end);
  if (!map.size) throw new Error('translate: every translator failed');
  // Every line about to go blank is asked once more from the song's language: short lines get misdetected ("Solo" comes
  // back as en) and a batch now and then hands a line back unchanged. The answer counts unless over half of it repeats the
  // line's own words: forced from es, a real English "Good morning everybody" comes back as "Good morning everyone".
  const unsure = language ? uniq.filter(t => { const m = map.get(t); return m && (m.lang === target || bare(m.text) === bare(t)); }) : [];
  const again = unsure.length ? await gtranslate(unsure, target, language, end) : new Map();
  for (const [t, v] of again) if (overlap(t, v.text) <= 0.5) map.set(t, { ...v, lang: language });
  for (const l of lines) {
    const m = map.get(l.text);
    // A longer line already in the target language (an English line in a Spanish song) gets none; so does one that comes back unchanged ("Oh, oh").
    l.translation = !m || m.lang === target || bare(m.text) === bare(l.text) ? null : m.text;
  }
  // complete: every line was answered (a partial answer still shows now; the song is retried on the next call)
  return { language, target, complete: uniq.every(t => map.has(t)) && unsure.every(t => again.has(t)) };
}

const CACHE_V = 'v4/'; // bump when the cached shape changes (v4: flushes v3's cached null translations)
const DAY = 86_400_000;

// Our own copy in Supabase (table songs, service role only). Blobs stays first; Supabase answers a Blobs miss and gets
// every save. Skipped when SUPABASE_URL is unset (the public setup repo); never fails a request.
async function sb(path, init = {}) {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_KEY: key } = process.env;
  if (!url || !key) return null;
  try {
    const r = await fetch(`${url}/rest/v1/${path}`, { ...init, signal: AbortSignal.timeout(2000),
      headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json', ...init.headers } });
    return r.ok ? r : null;
  } catch { return null; }
}
const FIELDS = ['status', 'lrclib_id', 'language', 'translation_language', 'translated', 'lines', 'fetched_at'];
const pick = o => Object.fromEntries(FIELDS.map(f => [f, o[f] ?? null]));

async function stored(id) {
  const r = await sb(`songs?track_id=eq.${encodeURIComponent(id)}&select=${FIELDS.join(',')}`);
  const row = r && (await r.json().catch(() => []))[0];
  return row ? { ...row, lrclib_id: row.lrclib_id ?? undefined } : null;
}

export async function save(key, c, track) {
  await cache().setJSON(key, c);
  await sb('songs?on_conflict=track_id', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ track_id: track.id, ...pick(c), ...(track.name ? { name: track.name, artists: track.artists, album: track.album } : {}), updated_at: new Date().toISOString() }) });
}

export async function lyricsFor(track) {
  const key = CACHE_V + track.id;
  const end = Date.now() + 8000; // Spotify has used ~0.5 s of the function's 10 s
  let c = await cache().get(key, { type: 'json' });
  if (!c && (c = await stored(track.id))) await cache().setJSON(key, c);
  // No lyrics, or untimed ones, may get a better upload: look again after a day.
  if (!c || (['none', 'plain'].includes(c.status) && Date.now() - Date.parse(c.fetched_at) > DAY)) {
    try {
      c = { ...(await findLyrics(track, end)), translated: false, fetched_at: new Date().toISOString() };
      await save(key, c, track);
    } catch { if (!c) return { status: 'none', lines: [], translated: false }; } // LRCLIB down: answer, cache nothing, keep a stale copy
  }
  if (!c.translated && c.lines.some(l => l.text)) {
    try {
      const { language, target, complete } = await translate(c.lines, end);
      // Done only with the song's language known and every line answered; else it is retried on the next call.
      Object.assign(c, { language, translation_language: target, translated: !!language && complete });
      await save(key, c, track);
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
