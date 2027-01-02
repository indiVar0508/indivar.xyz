const frame = document.querySelector('.game-stage iframe');
const start = document.getElementById('game-start');
const fullscreen = document.getElementById('game-fullscreen');
const message = document.getElementById('game-status');

start.hidden = false;
start.addEventListener('click', async () => {
  start.disabled = true;
  message.textContent = 'Connecting to the game…';
  try {
    // A failed cross-origin iframe navigation cannot be detected from its load event.
    const icon = new Image();
    icon.src = new URL('index.icon.png', frame.dataset.src);
    await icon.decode();
  } catch {
    message.textContent = 'The game server is unavailable. Please try again later.';
    start.disabled = false;
    return;
  }
  document.getElementById('game-cover').hidden = true;
  frame.hidden = false;
  frame.src = frame.dataset.src;
  fullscreen.hidden = !document.fullscreenEnabled;
  frame.focus();
});

fullscreen.addEventListener('click', async () => {
  try {
    await frame.requestFullscreen();
    frame.focus();
  } catch {
    fullscreen.textContent = 'Fullscreen unavailable';
    fullscreen.disabled = true;
  }
});
