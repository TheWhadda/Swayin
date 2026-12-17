/**
 * @name Track notice
 * @author Swayin
 * @version 1.0.0
 * @description See the title and artist when the next track starts.
 */
const stop = Swayin.on('trackchange', track => {
  if (track?.title) Swayin.toast([track.title, track.artist].filter(Boolean).join(' — '));
});
return { stop };
