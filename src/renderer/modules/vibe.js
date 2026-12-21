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

// Analyze the original lines only. Ignore LRC headers, timestamps and section labels.
function vibeLyricsLanguage(detect, track, candidates) {
  if (!detect) return '';
  for (const candidate of candidates) {
    const raw = candidate?.lyrics ?? candidate;
    const lyrics = Array.isArray(raw) ? raw.map(line => line?.text ?? line).join('\n') : raw;
    if (typeof lyrics !== 'string' || !lyrics) continue;
    const text = lyrics.slice(0, 12000).replace(/\[[^\]\n]*\]|<[^>\n]*>/g, ' ').trim();
    if ((text.match(/\p{L}/gu) || []).length < 10 || /^instrumental$/i.test(text)) continue;
    const rejected = getRejectedLyricsForTrack(track);
    if (rejected && isLyricsCandidateRejected(lyrics, candidate?.id, rejected)) continue;
    const language = detect(text);
    if (language) return language;
  }
  return '';
}

async function createVibeLanguageFilter(options) {
  if (options.language === 'any') return null;
  const {detect} = await import('../../../node_modules/tinyld/dist/tinyld.normal.browser.js')
    .catch(() => ({}));
  const source = localStorage.getItem('swayin_lyrics_source') || 'auto';
  const matches = language => language && (language === options.native) === (options.language === 'native');
  function localLanguage(track) {
    const id = track.id || (track.artist + ':' + track.title);
    return vibeLyricsLanguage(detect, track, [
      lyricsSessionCache.get(id + ':' + source), track.lyrics, track.syncedLyrics, track.plainLyrics,
      wordsSessionCache.get(id)?.fullLines
    ]);
  }

  // Bound both online fan-out and local disk lookups, even for large libraries.
  let onlineLeft = getAdv('online_lyrics', true) ? 6 : 0;
  let lookupsLeft = 48;
  let onlineDeadline;
  let diskDeadline;
  async function accepts(track) {
    let language = localLanguage(track);
    if (!language && detect && state.serverPort && lookupsLeft > 0 && !diskDeadline?.aborted) {
      onlineDeadline ||= AbortSignal.timeout(2200);
      diskDeadline ||= AbortSignal.timeout(2700);
      lookupsLeft--;
      const online = !onlineDeadline.aborted && onlineLeft > 0 && track.platform !== 'local' && track.artist;
      if (online) onlineLeft--;
      // Avoid the multi-provider auto search for speculative requests.
      const params = new URLSearchParams({
        title: track.title, artist: track.artist || '', duration: track.duration || 0,
        online: online ? '1' : '0', source, preview: '1'
      });
      try {
        const response = await fetch('http://127.0.0.1:' + state.serverPort + '/api/lyrics?' + params,
          {signal: online ? onlineDeadline : diskDeadline, priority:'low'});
        const data = await response.json();
        if (data.success && !data.instrumental) {
          language = vibeLyricsLanguage(detect, track, [data, data.syncedLyrics, data.plainLyrics]);
        }
      } catch {
        // Missing or slow lyrics must not interrupt playback.
      }
    }
    return matches(language || vibeLanguage(track));
  }

  async function select(pool) {
    const selected = [];
    for (let i = 0; i < pool.length && selected.length < 12; i += 6) {
      const group = pool.slice(i, i + 6);
      const accepted = await Promise.all(group.map(accepts));
      selected.push(...group.filter((_, index) => accepted[index]));
    }
    return selected;
  }
  return {select, preferred: track => matches(localLanguage(track) || vibeLanguage(track))};
}

async function buildVibeBatch(options, previous = []) {
  const history = state.history || [];
  const favorites = state.favorites || [];
  const avoid = getWaveAvoid(previous);
  const filter = await createVibeLanguageFilter(options);
  const remote = [];
  if (options.mode !== 'familiar') {
    const profile = await computeTasteProfile(24);
    const preferred = filter ? profile.seeds.filter(filter.preferred) : profile.seeds;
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
    ids.add(id);
    keys.add(k);
    return true;
  }
  let discoveries = filterPickedTracks(remote).filter(track =>
    track && !knownIds.has(getTrackCanonicalId(track)) && !knownKeys.has(key(track)) && eligible(track));
  let familiar = options.mode === 'discover' ? [] : filterPickedTracks(library).filter(eligible);
  // Shuffle familiar songs without disturbing the provider's ranking.
  for (let i = familiar.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [familiar[i], familiar[j]] = [familiar[j], familiar[i]];
  }
  if (filter) {
    discoveries = await filter.select(discoveries);
    familiar = await filter.select(familiar);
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
