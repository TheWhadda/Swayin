'use strict';

async function buildVibeBatch(options, previous = [], failedStarts = []) {
  const history = state.history || [];
  const favorites = state.favorites || [];
  const avoid = getWaveAvoid(previous);
  const key = track => getTrackNormalizedKey(track.artist, track.title);
  const library = [...favorites, ...history].filter(Boolean);
  const ids = new Set([...avoid.ids, ...previous.map(getTrackCanonicalId), ...failedStarts]);
  const keys = new Set([...avoid.keys, ...previous.map(key)]);
  const artists = new Set(avoid.artists.map(normalizeArtistName).filter(Boolean));
  function eligible(track) {
    if (!track?.title || (!track.id && !track.url)) return false;
    const id = getTrackCanonicalId(track);
    const k = key(track);
    if (ids.has(id) || ids.has(track.id) || keys.has(k) || artists.has(normalizeArtistName(track.artist))) return false;
    if (isTrackBlocked(track) || isArtistBlocked(track.artist) || isTrackFailedOrUnavailable(track)) return false;
    ids.add(id);
    keys.add(k);
    return true;
  }
  function selectDiscoveries(tracks) {
    const unseen = recommendationFilter(library, avoid);
    return filterPickedTracks(tracks).filter(track => track && unseen(track) && eligible(track));
  }
  // Only seed a new wave from personalized picks. Refills must advance beyond the home list.
  const reuseHome = options.mode !== 'familiar' && !previous.length && state.isHotPicks === false;
  let discoveries = reuseHome ? selectDiscoveries(state.vibeTracks || []) : [];
  if (options.mode !== 'familiar' && !discoveries.length) {
    const profile = await computeTasteProfile();
    try {
      const payload = {
        history: history.slice(0, 30).filter(recommendationFilter()),
        favorites: favorites.slice(0, 25).filter(recommendationFilter()),
        scope: 'wave', limit: 16, clientProfile: profile, seeds: profile.seeds, avoid
      };
      // Older library entries can exclude every song in a short first response.
      for (const fastStart of previous.length ? [false] : [true, false]) {
        const response = await fetch('http://127.0.0.1:' + state.serverPort + '/api/vibe', {
          method: 'POST', headers: {'Content-Type':'application/json'},
          body: JSON.stringify({ ...payload, fastStart })
        });
        const data = await response.json();
        if (!data.success || !Array.isArray(data.tracks)) throw new Error('Vibe unavailable');
        discoveries = selectDiscoveries(data.tracks);
        if (discoveries.length || !data.tracks.length) break;
      }
    } catch (error) {
      if (options.mode === 'discover') throw error;
    }
  }

  const familiar = options.mode === 'discover' ? [] : filterPickedTracks(library).filter(eligible)
    .filter(recommendationFilter(previous, avoid));
  options.familiarOnly = options.mode === 'mix' && !discoveries.length && !!familiar.length;
  // Shuffle familiar songs without disturbing the provider's ranking.
  for (let i = familiar.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [familiar[i], familiar[j]] = [familiar[j], familiar[i]];
  }
  const batch = [];
  let last = normalizeArtistName(previous.at(-1)?.artist);
  while (batch.length < 12 && (discoveries.length || familiar.length)) {
    const pools = batch.length % 3 === 1 ? [familiar, discoveries] : [discoveries, familiar];
    let track;
    for (const pool of pools) {
      const index = pool.findIndex(item => normalizeArtistName(item.artist) !== last);
      if (index >= 0) {
        track = pool.splice(index, 1)[0];
        break;
      }
    }
    track ||= discoveries.shift() || familiar.shift();
    last = normalizeArtistName(track.artist);
    if (track._isAutoplay) {
      track = { ...track };
      delete track._isAutoplay;
    }
    batch.push(track);
  }
  return batch;
}

function replenishTunedVibe() {
  const options = state.tunedVibe;
  const queue = state.queue;
  if (options.pending) return options.pending;
  options.pending = buildVibeBatch(options, queue).then(tracks => {
    if (!tracks.length || !state.myWaveActive || state.tunedVibe !== options || state.queue !== queue) return false;
    queue.push(...tracks);
    if (state.isPlaying) prefetchUpcomingQueueStreams();
    updateQueueBadge();
    renderQueueView();
    return true;
  }).catch(() => false).finally(() => { delete options.pending; });
  return options.pending;
}

function initVibePanel(form) {
  if (!form) return;
  const storageKey = 'swayin_vibe_preferences';
  const saved = safeJson(storageKey, {}) || {};
  const { mode } = form.elements;
  mode.value = ['mix', 'familiar', 'discover'].includes(saved.mode) ? saved.mode : 'mix';
  const selection = () => ({mode: mode.value});
  try {
    localStorage.removeItem('swayin_cache_wave_languages_v1');
    if (Object.hasOwn(saved, 'language') || Object.hasOwn(saved, 'native')) {
      localStorage.setItem(storageKey, JSON.stringify(selection()));
    }
  } catch { /* An unavailable profile must not prevent playback. */ }
  const status = form.querySelector('[role=status]');
  const start = form.querySelector('button');
  start.disabled = false;
  let revision = 0;
  let preparing = null;
  const failedStarts = new Set();
  form.addEventListener('change', () => {
    revision++;
    failedStarts.clear();
    if (preparing && preparing === state._pendingTrackSwitch) cancelPendingTrackSwitch();
    preparing = null;
    start.disabled = false;
    status.textContent = '';
    localStorage.setItem(storageKey, JSON.stringify(selection()));
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (start.disabled) return;
    const token = ++revision;
    const epoch = state.loadToken;
    const options = selection();
    start.disabled = true;
    status.textContent = t('Finding tracks…');
    try {
      const tracks = await buildVibeBatch(options, [], failedStarts);
      if (token !== revision) return;
      status.textContent = '';
      if (epoch !== state.loadToken) return;
      if (!tracks.length) {
        failedStarts.clear();
        status.textContent = !state.favorites?.length && !state.history?.length
          ? t('Play a song or add it to Favorites first.') : t('No matches. Try different settings.');
        return;
      }
      const playback = playTrack(tracks[0], tracks, 0, 'tuned-vibe', null, () => {
        state.tunedVibe = options;
        state.myWaveActive = state.isRadioQueue = true;
      });
      if (state._pendingTrackSwitch?.track === tracks[0]) preparing = state._pendingTrackSwitch;
      const started = await playback;
      if (token !== revision) return;
      if (started === false) {
        if (options.mode !== 'familiar' && !options.familiarOnly) failedStarts.add(getTrackCanonicalId(tracks[0]));
        status.textContent = t('Could not load the wave. Try again.');
      } else if (started) {
        failedStarts.clear();
        if (options.familiarOnly) status.textContent = t('Only familiar songs are available right now.');
      }
    } catch {
      if (token === revision) status.textContent = t('Could not load the wave. Try again.');
    } finally {
      if (token === revision) {
        preparing = null;
        start.disabled = false;
      }
    }
  });
}

initVibePanel(document.getElementById('vibe-panel'));
