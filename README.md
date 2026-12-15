# Lyrics Live

A private web page that shows the lyrics of whatever you are playing on Spotify, in sync, line by line, with a
translation under each line. Spanish (or any other language) gets English; English gets Spanish. Open it on a
laptop, a TV browser or a phone. Spotify stays your player; this only displays lyrics.

It is one static page and five Netlify functions. Lyrics come from [LRCLIB](https://lrclib.net), translation from
Google Translate, the song position from the Spotify Web API.

## Set it up

You need a Spotify account, a GitHub account and a Netlify account.

**With a coding agent:** give it this repository and ask it to follow [`SKILL.md`](SKILL.md). It creates your
Spotify developer app with you, deploys to Netlify and connects the two.

**By hand:** `SKILL.md` is also a plain step-by-step guide. In short:

1. Make a private copy of this repository (Use this template).
2. Create a Netlify site from it.
3. Create a Spotify app at developer.spotify.com/dashboard with the redirect URI `https://<your-site>/`.
4. Set `SPOTIFY_CLIENT_ID`, `SITE_URL` and `LIVE_KEY` on the Netlify site and redeploy.
5. Open `https://<your-site>/#key=<LIVE_KEY>` and click Connect Spotify.

## Good to know

- No extra server is needed. The page checks every 5 seconds and keeps its own clock in between. `SKILL.md`
  explains what an optional push server would add.
- It is for one person's own listening. Spotify's Developer Terms restrict apps that sync lyrics to playback:
  keep your site private and read the terms before doing more with it.
- The translation endpoint is Google's free, unofficial one and can stop working.
