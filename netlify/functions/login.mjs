// GET /api/login — start the one-time Spotify login (PKCE: no client secret anywhere).
import { CLIENT_ID, REDIRECT, SCOPES, b64url } from '../lib/live.mjs';

export default async () => {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const url = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    response_type: 'code', client_id: CLIENT_ID, scope: SCOPES, redirect_uri: REDIRECT,
    code_challenge_method: 'S256', code_challenge: challenge, state,
  });
  return new Response(null, {
    status: 302,
    headers: { location: url, 'set-cookie': `pkce=${state}.${verifier}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600` },
  });
};

export const config = { path: '/api/login' };
