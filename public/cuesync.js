// Cue-sync core: an anchored playback clock plus binary-search cue lookup.
// Pure logic; the clock is injected (performance.now in the page, a fake in tests).
(function (root) {
  // Index of the last cue whose start <= pos, or -1 before the first cue. A cue is active over [start, nextStart).
  function cueIndexAt(cues, pos) {
    let lo = 0, hi = cues.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  // cueBook: { [trackId]: [{ start, es, en }, ...] } sorted by start.
  function createCueSync({ now, cueBook }) {
    let anchor = null; // { trackId, title, durationMs, positionMs, playing, anchorMono }
    let cues = [];
    let cueOffsetMs = 0; // + = cues later, − = cues earlier; shifts cue lookup only, never the clock

    function setCueOffset(ms) { cueOffsetMs = ms; }

    // obs: { trackId, title, durationMs, positionMs, playing, observedMono? }
    // observedMono = monotonic time the position was sampled; defaults to "now".
    function observe(obs) {
      const anchorMono = obs.observedMono ?? now();
      if (anchor && anchorMono < anchor.anchorMono) return false; // stale: older than the current anchor
      if (!anchor || obs.trackId !== anchor.trackId) cues = cueBook[obs.trackId] || []; // new track: drop old cues
      anchor = {
        trackId: obs.trackId, title: obs.title, durationMs: obs.durationMs,
        positionMs: obs.positionMs, playing: obs.playing, anchorMono,
      };
      return true;
    }

    function positionMs() {
      if (!anchor) return null;
      const p = anchor.playing ? anchor.positionMs + (now() - anchor.anchorMono) : anchor.positionMs;
      return Math.min(Math.max(p, 0), anchor.durationMs);
    }

    function state() {
      if (!anchor) return null;
      const pos = positionMs();
      const i = cueIndexAt(cues, pos - cueOffsetMs);
      return {
        trackId: anchor.trackId, title: anchor.title, durationMs: anchor.durationMs,
        playing: anchor.playing, positionMs: pos, hasCues: cues.length > 0, cueOffsetMs,
        cueIndex: i, cue: i >= 0 ? cues[i] : null,
      };
    }

    return { observe, positionMs, state, setCueOffset };
  }

  // What the page shows, derived from state() so tests can check it without a DOM.
  function view(s) {
    if (!s) return { es: '', en: '', status: 'Waiting for playback state' };
    if (!s.hasCues) return { es: '', en: '', status: 'No cues for this track' };
    if (!s.cue) return { es: '', en: '', status: 'Waiting for first cue' };
    return { es: s.cue.es, en: s.cue.en, status: '' };
  }

  function fmt(ms) {
    const t = Math.floor(ms / 1000);
    return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  }

  const api = { cueIndexAt, createCueSync, view, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CueSync = api;
})(this);
