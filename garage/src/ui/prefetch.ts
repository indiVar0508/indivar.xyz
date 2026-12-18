// Drive out about to be pressed (pointer over it, focus, a press): the world's chunk starts loading, and with it the
// area's first files, so most of the wait is over by the time the door is up. Skipped on Data Saver.
let started = false;

export function prefetchWorld(): void {
  if (started || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  started = true;
  import('../world')
    .then((world) => world.prefetchArea())
    .catch(() => {
      started = false;
    });
}
