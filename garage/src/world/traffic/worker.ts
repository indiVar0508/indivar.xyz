/// <reference lib="webworker" />
// The traffic sim, off the render thread (M2 T2, R12): builds the lanes from the roads the page hands it (about a
// second; the page has the area already, so the worker never asks the network for it) and runs the sim at 30 Hz, sending each step's vehicles to the page as a transferable Float32Array.
import type { FromWorker, ToWorker } from './client';
import { buildLanes } from './lanes';
import { unpackRoads } from './roads';
import { createRunner } from './runner';
import type { Player } from './sim';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (message: FromWorker, transfer: Transferable[] = []) => scope.postMessage(message, transfer);

let target = 0;
let player: Player = { x: 0, z: 0, heading: 0, speed: 0 };
let runner: ReturnType<typeof createRunner> | null = null;
/** The sim waits for the page's first word of where the player is, so its first population is seeded around the car. */
let havePlayer = false;
let held = false;

function start({ seed, roads, roadInfo, player: spawn }: Extract<ToWorker, { type: 'start' }>): void {
  try {
    // The baked spawn is the first word of where the player is: the sim seeds around it and sends its first snapshot
    // before the page has drawn a frame (the compile can hold the world for seconds), so the world never waits on it.
    player = spawn;
    havePlayer = true;
    runner = createRunner(buildLanes(unpackRoads(roads), roadInfo), seed, target);
    runner.setPlayer(player);
    runner.hold(held);
    send({ type: 'ready' });
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      if (!havePlayer) return void (last = now);
      const data = runner!.advance(now - last);
      last = now;
      if (data) send({ type: 'snapshot', data }, [data.buffer]);
    }, 15);
  } catch (error) {
    send({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

scope.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === 'start') {
    target = data.target;
    start(data);
  } else if (data.type === 'hold') {
    runner?.hold(data.hold);
    held = data.hold;
  } else if (data.type === 'adopt') {
    // Answered at once, in a snapshot of its own (C1 fix 7): the page holds one request a vehicle and waits for this.
    runner?.adopt(data.id, data.body);
    const reply = runner?.flush();
    if (reply) send({ type: 'snapshot', data: reply }, [reply.buffer]);
  } else if (data.type === 'target') {
    target = data.target;
    runner?.setTarget(target);
  } else {
    player = data.player;
    havePlayer = true;
    runner?.setPlayer(player);
  }
};
