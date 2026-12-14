// Fails when the garage's or the drive world's JavaScript exceeds its gzip budget (spec §7).
// A .js file that is not a manifest chunk (e.g. the KTX2 transcoder three.js loads by URL)
// is loaded by the garage, so it counts toward the garage.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { BUDGETS, splitChunks, type ViteManifest } from '../build/budget.ts';

const dist = resolve(import.meta.dirname, '../dist');
const manifest: ViteManifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8'));
const { drive } = splitChunks(manifest);
// The drive world's Web Workers (the traffic sim) are built beside the chunks but are not in the manifest: they load only from the drive world.
const driveFiles = new Set(drive);
const assets = readdirSync(join(dist, 'assets')).filter((file) => file.endsWith('.js'));
const isWorker = (file: string) => /^traffic-worker-.*\.js$/.test(file);
const groups = {
  garage: assets.filter((file) => !driveFiles.has(`assets/${file}`) && !isWorker(file)),
  drive: assets.filter((file) => driveFiles.has(`assets/${file}`) || isWorker(file)),
};

let failed = false;
for (const name of ['garage', 'drive'] as const) {
  let total = 0;
  for (const file of groups[name]) {
    const kb = gzipSync(readFileSync(join(dist, 'assets', file))).length / 1024;
    total += kb;
    console.log(`${name}: ${file}: ${kb.toFixed(0)} KB gzip`);
  }
  const budget = BUDGETS[name];
  console.log(`${name} ${total.toFixed(0)} KB of ${budget}`);
  if (total > budget) {
    console.error(`The ${name}'s JavaScript is ${total.toFixed(0)} KB gzip; the budget is ${budget} KB.`);
    failed = true;
  }
}
if (failed) process.exit(1);
