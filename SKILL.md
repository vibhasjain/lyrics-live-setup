---
name: lyrics-live-setup
description: Set up your own Lyrics Live - a private web page that shows the synced lyrics of whatever you are playing on Spotify, line by line, with a translation under each line (Spanish songs in English, English songs in Spanish). Use when someone asks to "set up Lyrics Live", "deploy the lyrics page", or wants synced, translated lyrics for their Spotify on a laptop, TV or phone browser.
---

# Lyrics Live setup

You are setting up a personal copy of Lyrics Live for the person you are working with. The code is this repository:
one static page (`public/`) plus five small Netlify functions (`netlify/`). Nothing else is needed.

Assume they already have a GitHub account, a Netlify account, the Netlify CLI or dashboard, and a browser you can
drive. Do not set those up. Ask them only for what is marked **ask**.

## What it is

```
Spotify Web API ── what is playing, and the position ──┐
LRCLIB (lrclib.net) ── lyrics with a time on each line ─┼─► Netlify functions ──► the page (any browser)
Google Translate ── each line, in the other language ───┘        │
                                                         Netlify Blobs: your Spotify login,
                                                         lyrics + translation per song
```

- The page asks `/api/now` every 5 seconds and runs its own clock in between, so the sung line changes on time,
  not every 5 seconds.
- Lyrics and their translation are fetched once per song and saved.
- English song: Spanish under each line. Any other language: English under each line.
- Spotify stays the player. The page can also drive it (tap the record = play/pause, turn it = seek, swipe = next or
  previous) through `POST /api/control`, one call per finished gesture.

## What is required, and what is not

| Part | Required | Why |
|---|---|---|
| Spotify developer app | Yes | The only way to read what is playing. Free to create. Spotify may require a Premium account for development-mode apps; the dashboard says so if it does. |
| Netlify site (functions + Blobs) | Yes | Holds the Spotify login and does the lookups. The free plan is enough for one person. |
| LRCLIB | Yes, no account | Free and open, no key. |
| Google Translate | Yes, no account | The code uses the free endpoint Chrome's dictionary uses. It is unofficial and can stop working; `gtranslate()` in `netlify/lib/live.mjs` is the one function to swap for a paid translator. |
| A push server (Fly or other) | **No** | See below. |

**About the push server.** The original runs a small always-on server that watches Spotify once and pushes each line
change to every open screen. It is an optimisation, not a requirement: the page in this repository works without it,
because it keeps its own clock between checks. What you give up without it:

- Every open screen makes its own check every 5 seconds: about 720 Netlify function calls and 720 Spotify calls an
  hour, per screen. One screen is fine. Check your Netlify plan's function allowance if you listen all day.
- A new song, a pause or a skip shows up within 5 seconds instead of about 3.
- Do not lower `POLL_MS` in `public/index.html`. Spotify blocked the original app for 16 hours for asking once
  a second. All screens share one Spotify quota.

The push server is not in this repository. If they want it later, it is a server that reads `/api/token` and
`/api/now?full=1` from this site and serves Server-Sent Events; set its address as `STREAM` in `index.html`.

## Steps

### 1. Put the code in their GitHub

Make a **private** copy of this repository in their account (**ask** for the name, default `lyrics-live`):

```
gh repo create <name> --private --template vibhasjain/lyrics-live-setup --clone
```

Run `npm install` in it once so `package-lock.json` exists, commit and push.

### 2. Create the Netlify site

Create a site from that repository (no build command; publish `public`, functions `netlify/functions`: both are in
`netlify.toml`). Note the site address, for example `https://their-name.netlify.app`. Call it SITE below.
It must be https and must not change after step 3; if they rename the site, redo steps 3 and 4.

### 3. Create their Spotify app

In the browser, at https://developer.spotify.com/dashboard (they log in as the Spotify account they listen with):

1. Create app. Name and description: anything.
2. **Redirect URI: `SITE/`** with the trailing slash, exactly (for example `https://their-name.netlify.app/`).
3. API used: **Web API**. Save.
4. Open the app's settings and copy the **Client ID**. There is no client secret to copy: the login uses PKCE.

The app stays in development mode. That is right for one person.

### 4. Set three environment variables on the Netlify site

| Name | Value |
|---|---|
| `SPOTIFY_CLIENT_ID` | the Client ID from step 3 |
| `SITE_URL` | SITE, no trailing slash |
| `LIVE_KEY` | a long random string you generate now (`openssl rand -hex 24`). This is the only password. |

Redeploy so the functions see them. Never commit `LIVE_KEY`.

### 5. Connect Spotify, once

1. Open `SITE/#key=<LIVE_KEY>`. The page stores the key in that browser and removes it from the address.
2. It shows **Connect Spotify**. Click it, approve. The page comes back and shows the current song, or
   "Nothing playing".

The login is stored on the server, so it does not depend on that browser. The first Spotify account to connect
owns the site; any other account is refused.

### 6. Check it

Have them play a song with well-known lyrics, then:

```
curl -H "Authorization: Bearer <LIVE_KEY>" "SITE/api/now?format=text"
```

It prints the song, the position and the line being sung with its translation. On the page, the sung line is large
and white, its translation amber under it, and the next line takes over on time. Without the key every endpoint
answers 403 and the page says "Locked".

To use it on another screen (TV browser, phone), open `SITE/#key=<LIVE_KEY>` there once.

## If something is off

| What you see | Cause |
|---|---|
| "Locked. Open your private link." | That browser has no key or a wrong one. Open `SITE/#key=<LIVE_KEY>`. |
| Spotify says "INVALID_CLIENT: Invalid redirect URI" | The Redirect URI in the Spotify app is not exactly `SITE/`, or `SITE_URL` is wrong. |
| "Spotify login failed" after approving | `SPOTIFY_CLIENT_ID` is wrong, or a different Spotify account connected first. |
| "No lyrics found for this song" | LRCLIB does not have it. Nothing to fix. |
| "Lyrics found, but not timed" | LRCLIB has only plain lyrics for it; they show without following the song. |
| Lines but no translation | The line is already in the target language, or the free Google endpoint is refusing. |
| `/api/now` answers 429 | Spotify asked the app to wait. It obeys on its own; leave it. |

## Things to tell them

- This is for one person's own listening. Spotify's Developer Terms restrict apps that sync lyrics to playback;
  do not publish the site or share the key, and read the terms before doing anything more with it.
- Translations are machine translations.
- An agent can use it too: `GET SITE/api` describes the one endpoint.
