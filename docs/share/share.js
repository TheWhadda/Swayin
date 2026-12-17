'use strict';

const params = new URLSearchParams(location.search);
const byId = id => document.getElementById(id);
const title = params.get('n') || 'Untitled';
const artist = params.get('a') || '';
const query = [artist, title].filter(Boolean).join(' ');

function publicUrl(key) {
  try {
    const url = new URL(params.get(key));
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (/^(localhost|127\.|0\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

const source = publicUrl('url');
const stream = publicUrl('stream');
const host = source?.hostname || '';
const youtube = /(^|\.)youtube\.com$/.test(host) || host === 'youtu.be';
const soundcloud = /(^|\.)soundcloud\.com$/.test(host);
const video = youtube && (source.searchParams.get('v') || source.pathname.split('/').pop());
const videoId = /^[\w-]{11}$/.test(video) ? video : '';
const artwork = publicUrl('img');
const player = byId('player');
const feedback = byId('feedback');

function showCover(url) {
  if (!url) return;
  const image = byId('cover');
  image.onload = () => { image.hidden = false; };
  image.src = url;
}

function providerPlayer() {
  player.replaceChildren();
  byId('transport').hidden = !videoId && !soundcloud;
  byId('repeat').hidden = soundcloud;
  if (!videoId && !soundcloud) return;
  const frame = document.createElement('iframe');
  frame.title = 'Listen to ' + title;
  frame.src = videoId
    ? 'https://www.youtube-nocookie.com/embed/' + videoId
    : 'https://w.soundcloud.com/player/?auto_play=false&url=' + encodeURIComponent(source.href);
  if (videoId && byId('repeat').ariaPressed === 'true') frame.src += '?loop=1&playlist=' + videoId;
  player.append(frame);
}

function showPlayer() {
  const audioUrl = stream || (/\.(mp3|m4a|aac|ogg|opus|flac|wav)$/i.test(source?.pathname) && source);
  if (!audioUrl) return providerPlayer();
  const audio = new Audio();
  audio.preload = 'none';
  audio.controls = true;
  audio.src = audioUrl.href;
  audio.addEventListener('error', () => {
    feedback.textContent = 'This audio link has expired. Try the original source.';
    providerPlayer();
  }, { once: true });
  byId('transport').hidden = false;
  player.append(audio);
}

// Keep links in this tab only. A shared page can be revisited without a Swayin account.
function initQueue() {
  const key = 'swayin:shared';
  const address = location.pathname + location.search;
  let previous = [];
  try {
    previous = JSON.parse(sessionStorage.getItem(key) || '[]');
  } catch {}
  const recent = [address];
  if (Array.isArray(previous)) {
    for (const item of previous) {
      if (typeof item === 'string' && item.startsWith(location.pathname + '?') && item !== address) recent.push(item);
    }
  }
  recent.length = Math.min(20, recent.length);
  try { sessionStorage.setItem(key, JSON.stringify(recent)); } catch {}
  const list = byId('queue');
  const filter = byId('filter');
  const sort = byId('sort');
  const shuffle = byId('shuffle');
  const repeat = byId('repeat');
  const tracks = recent.map(item => {
    const url = new URL(item, location.href);
    const label = [url.searchParams.get('n'), url.searchParams.get('a')].filter(Boolean).join(' · ');
    return {href: url.href, label: label || 'Untitled'};
  });
  const current = tracks[0];
  const multi = tracks.length > 1;
  byId('history').hidden = !multi;
  shuffle.hidden = !multi;
  byId('next').hidden = !multi;

  function renderQueue() {
    const search = filter.value.trim().toLowerCase();
    const rows = tracks.filter(t => t.label.toLowerCase().includes(search));
    if (sort.value === 'title') rows.sort((a,b) => a.label.localeCompare(b.label));
    list.replaceChildren();
    for (const track of rows) {
      const row = document.createElement('a');
      row.href = track.href;
      row.textContent = track.label;
      if (track === current) row.setAttribute('aria-current','page');
      list.append(row);
    }
  }
  function nextTrack() {
    if (!multi) return;
    const index = shuffle.ariaPressed === 'true' ? 1 + Math.floor(Math.random() * (tracks.length - 1)) : tracks.length - 1;
    location.assign(tracks[index].href);
  }
  filter.oninput = sort.onchange = renderQueue;
  renderQueue();
  shuffle.onclick = () => { shuffle.ariaPressed = String(shuffle.ariaPressed !== 'true'); };
  byId('next').onclick = nextTrack;
  byId('restart').onclick = () => {
    const audio = player.querySelector('audio');
    if (audio) audio.currentTime = 0;
    else providerPlayer();
  };
  repeat.onclick = () => {
    repeat.ariaPressed = String(repeat.ariaPressed !== 'true');
    const audio = player.querySelector('audio');
    if (audio) audio.loop = repeat.ariaPressed === 'true';
    else providerPlayer();
  };
  player.addEventListener('ended', nextTrack, true);
}

if (!params.has('n') && !source && !stream) {
  byId('artist').textContent = 'Open a shared track link to listen here.';
  byId('open').href = 'https://github.com/TheWhadda/Swayin/releases/latest';
  byId('open').textContent = 'Download Swayin';
  byId('copy').hidden = true;
} else {
  document.title = [title, artist, 'Swayin'].filter(Boolean).join(' · ');
  byId('title').textContent = title;
  byId('artist').textContent = artist;
  const duration = Math.floor(Number(params.get('dur')));
  const time = duration > 0 && duration < 86400
    ? Math.floor(duration / 60) + ':' + String(duration % 60).padStart(2, '0') : '';
  const provider = youtube ? 'YouTube' : soundcloud ? 'SoundCloud' : 'Shared track';
  byId('source').textContent = [provider, time].filter(Boolean).join(' · ');
  byId('open').href = 'swayin://share?q=' + encodeURIComponent(query);
  const original = byId('original');
  original.href = source?.href || 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query);
  original.textContent = source ? 'Open ' + host + ' ↗' : 'Find on YouTube ↗';
  showCover(artwork?.href || (videoId && 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg'));
  showPlayer();
  initQueue();
  byId('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      feedback.textContent = 'Link copied';
    } catch {
      feedback.textContent = 'Copy the link from your address bar.';
    }
  });
}
