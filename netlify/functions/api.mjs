// GET /api — usage for agents.
import { SITE } from '../lib/live.mjs';

export default async () => new Response(`Lyrics Live API

GET ${SITE}/api/now
  Needs the key: header "Authorization: Bearer <key>" (or "x-api-key: <key>", or ?key=<key>). Without it: 403.
  What's playing on Spotify right now, with the current synced lyric line and its translation (Google machine translation).
  Translation language: English songs -> Spanish; Spanish and all other languages -> English.
  JSON: playing, position_ms (as of as_of), track {id,name,artists,album,duration_ms,url,image},
        lyrics {status: synced|plain|instrumental|none, language, source, translation {language, source}},
        line / previous / next {index,start_ms,text,translation}.
  ?full=1        add "lines": every line [{start_ms,text,translation}] (start_ms null when untimed)
  ?format=text   plain text (current line marked "> "); with ?full=1 the whole song
  To follow along between calls: the current position = position_ms + (time since as_of) while playing.

Lyrics: LRCLIB (lrclib.net). Login (one time): ${SITE}/api/login
`, { headers: { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' } });

export const config = { path: '/api' };
