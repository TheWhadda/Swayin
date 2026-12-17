'use strict';

const byId = id => document.getElementById(id);
const send = (action, data = {}) => parent.postMessage({ type: 'swayin-recap-' + action, ...data }, '*');
const content = byId('content');
const duration = 8500;
let stats;
let slide = 0;
let elapsed = 0;
let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
let muted = false;
let lastTrack;

function add(container, tag, text) {
  const item = document.createElement(tag);
  item.textContent = text;
  container.append(item);
  return item;
}

function play(track) {
  if (!track || track === lastTrack) return;
  lastTrack = track;
  send('play', { track, seekMiddle: true, progress: 0.45 });
}

function ranking(entries, playable) {
  if (!entries.length) add(content, 'p', 'Listen to more music to see your favorites.');
  for (const entry of entries) {
    const row = add(content, playable ? 'button' : 'div', '');
    row.className = 'row';
    const art = new Image();
    art.alt = '';
    art.onerror = () => { art.onerror = null; art.src = '../../../assets/swayin-small.svg'; };
    art.src = entry.cover || '../../../assets/swayin-small.svg';
    row.append(art);
    add(row, 'span', playable ? '▶  ' + entry.title + ' · ' + entry.artist : entry.name);
    add(row, 'small', entry.plays + (entry.plays === 1 ? ' play' : ' plays'));
    if (playable) row.onclick = () => play(entry);
  }
}

const pages = [
  ['Time with music', () => {
    add(content, 'strong', stats.minutes.toLocaleString() + ' min');
    add(content, 'p', stats.hours + ' hours of listening');
  }],
  ['Your top artists', () => ranking(stats.topArtists, false)],
  ['Your top tracks', () => ranking(stats.topTracks, true)],
  ['When you listen', () => {
    ['Morning', 'Afternoon', 'Evening', 'Night'].forEach((label, index) => {
      const row = add(content, 'div', '');
      row.className = 'row';
      add(row, 'span', label);
      const bar = add(row, 'progress', '');
      bar.max = 100;
      bar.value = stats.timeOfDay[index];
      bar.setAttribute('aria-label', label);
      add(row, 'small', bar.value + '%');
    });
  }],
  ['Your favorite preset', () => {
    add(content, 'strong', stats.topPreset.name);
    add(content, 'p', stats.topPreset.pct + '% of your listening sessions');
  }]
];

function render(index) {
  if (!stats || index < 0) return;
  if (index >= pages.length) return send('close');
  slide = index;
  elapsed = 0;
  document.body.dataset.slide = slide;
  byId('heading').textContent = pages[slide][0];
  content.replaceChildren();
  pages[slide][1]();
  byId('prev').disabled = slide === 0;
  byId('pause').textContent = paused ? 'Resume' : 'Pause';
  Array.from(byId('progress').children).forEach((bar, i) => { bar.value = Number(i < slide); });
  if (stats.topTracks.length) play(stats.topTracks[slide % stats.topTracks.length]);
}

byId('close').onclick = () => send('close');
byId('prev').onclick = () => render(slide - 1);
byId('next').onclick = () => render(slide + 1);
byId('pause').onclick = () => {
  paused = !paused;
  byId('pause').textContent = paused ? 'Resume' : 'Pause';
};
byId('mute').onclick = () => {
  muted = !muted;
  byId('mute').textContent = muted ? 'Unmute' : 'Mute';
  send('mute', { muted });
};
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') send('close');
  if (event.key === 'ArrowLeft') render(slide - 1);
  if (event.key === 'ArrowRight' || (event.key === ' ' && event.target === document.body)) {
    event.preventDefault();
    render(slide + 1);
  }
});
window.addEventListener('message', event => {
  if (event.source !== parent || event.data?.type !== 'swayin-recap-data' || stats) return;
  stats = event.data.payload;
  byId('period').textContent = stats.periodLabel;
  if (!stats.topTracks.length) {
    byId('heading').textContent = 'No listening history for this period';
    byId('mute').hidden = true;
    document.querySelector('nav').hidden = true;
    stats = null;
    return;
  }
  for (const [label] of pages) {
    const bar = add(byId('progress'), 'progress', '');
    bar.setAttribute('aria-label', label);
  }
  render(0);
  setInterval(() => {
    if (paused || document.hidden) return;
    elapsed += 100;
    byId('progress').children[slide].value = elapsed / duration;
    if (elapsed >= duration) render(slide + 1);
  }, 100);
});
send('ready');
