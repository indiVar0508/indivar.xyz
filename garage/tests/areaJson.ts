// area.json as the tests read it, from a file or over HTTP, now that the world serves it gzipped (LD1,
// src/world/packed.ts). The rule is the page's own: gzip's magic in the first two bytes decides, so a plain file — an
// older build's, the GARAGE_AREA override — is read as it always was. This is not a spec: Playwright collects only
// *.spec.ts here.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { APIResponse } from '@playwright/test';
import type { Area } from '../src/world/format';

const own = (bytes: Buffer): Buffer => (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes);

/** area.json from a path on disk. */
export const areaFromDisk = (path: string): Area => JSON.parse(own(readFileSync(path)).toString('utf8')) as Area;

/** area.json from a `page.request.get` (or any Playwright response): the body as served, then inflated if it is gzipped. */
export async function areaFromResponse(response: APIResponse): Promise<Area> {
  return JSON.parse(own(await response.body()).toString('utf8')) as Area;
}
