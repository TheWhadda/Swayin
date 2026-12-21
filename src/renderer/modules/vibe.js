'use strict';

function vibeLanguage(track) {
  const code = String(track.language || track.languageCode || '').toLowerCase().split(/[-_]/)[0];
  if (/^[a-z]{2}$/.test(code)) return code;
  const title = track.title.replace(/\([^)]*\)|\[[^\]]*\]/g, '');
  if (/[іїєґ]/iu.test(title)) return 'uk';
  if (/\p{Script=Cyrillic}/u.test(title)) return 'ru';
  if (/\p{Script=Latin}/u.test(title)) return 'en';
  return /\p{L}/u.test(title) ? 'other' : '';
}

async function buildVibeBatch(options, previous = []) {
  const history = state.history || [];
  const favorites = state.favorites || [];
  const avoid = getWaveAvoid(previous);
  const matches = track => {
    if (options.language === 'any') return true;
    const lang = vibeLanguage(track);
    return lang && (lang === options.native) === (options.language === 'native');
  };
  const remote = [];
  if (options.mode !== 'familiar') {
    const profile = await computeTasteProfile(24);
    const preferred = profile.seeds.filter(matches);
    try {
      const response = await fetch('http://127.0.0.1:' + state.serverPort + '/api/vibe', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          history: history.slice(0,30), favorites: favorites.slice(0,25),
          limit: 16, clientProfile: profile,
          seeds: (preferred.length ? preferred : profile.seeds).slice(0,8), avoid
        })
      });
      const data = await response.json();
      if (data.success && Array.isArray(data.tracks)) remote.push(...data.tracks);
      else throw new Error('Vibe unavailable');
    } catch (error) {
      if (options.mode === 'discover') throw error;
    }
  }

  const key = track => getTrackNormalizedKey(track.artist, track.title);
  const library = [...favorites, ...history].filter(Boolean);
  const knownIds = new Set(library.map(getTrackCanonicalId));
  const knownKeys = new Set(library.map(key));
  const ids = new Set([...avoid.ids, ...previous.map(getTrackCanonicalId)]);
  const keys = new Set([...avoid.keys, ...previous.map(key)]);
  const artists = new Set(avoid.artists.map(normalizeArtistName).filter(Boolean));
  function eligible(track) {
    if (!track?.title || (!track.id && !track.url)) return false;
    const id = getTrackCanonicalId(track);
    const k = key(track);
    if (ids.has(id) || ids.has(track.id) || keys.has(k) || artists.has(normalizeArtistName(track.artist))) return false;
    if (isTrackBlocked(track) || isArtistBlocked(track.artist) || isTrackFailedOrUnavailable(track)) return false;
    if (!matches(track)) return false;
    ids.add(id);
    keys.add(k);
    return true;
  }
  const discoveries = filterPickedTracks(remote).filter(track =>
    track && !knownIds.has(getTrackCanonicalId(track)) && !knownKeys.has(key(track)) && eligible(track));
  const familiar = options.mode === 'discover' ? [] : filterPickedTracks(library).filter(eligible);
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
  const { mode, language, native } = form.elements;
  mode.value = saved.mode || 'mix';
  language.value = saved.language || 'any';
  native.value = saved.native || localStorage.getItem('swayin_ui_lang') || navigator.language.split('-')[0];
  if (!native.value) native.value = 'en';
  const status = form.querySelector('[role=status]');
  const start = form.querySelector('button');
  start.disabled = false;
  const selection = () => ({mode: mode.value, language: language.value, native: native.value});
  const sync = () => { native.parentElement.hidden = language.value === 'any'; };
  sync();
  let revision = 0;
  form.addEventListener('change', () => {
    revision++;
    start.disabled = false;
    status.textContent = '';
    sync();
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
      const tracks = await buildVibeBatch(options);
      if (token !== revision) return;
      status.textContent = '';
      if (epoch !== state.loadToken) return;
      if (!tracks.length) {
        status.textContent = t('No matches. Try different settings.');
        return;
      }
      state.tunedVibe = options;
      state.myWaveActive = state.isRadioQueue = true;
      playTrack(tracks[0], tracks, 0, 'tuned-vibe');
    } catch {
      if (token === revision) status.textContent = t('Could not load the wave. Try again.');
    } finally {
      if (token === revision) start.disabled = false;
    }
  });
}

initVibePanel(document.getElementById('vibe-panel'));
