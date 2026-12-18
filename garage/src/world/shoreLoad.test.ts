// The coast's field download (LD1fix, review A1): a slow response is awaited, a failure is retried twice and then built
// ONCE for every later trip, and malformed bytes are never cached as a field. These run at the module's own level — the
// page's promise and its one fallback field — so a second trip can be checked without a browser; one e2e (ld1.spec.ts)
// adds a routed delay on the real page.
import { afterEach, describe, expect, it } from 'vitest';
import { buildShoreField, encodeShoreField, type Point2 } from './shoreField';
import { decodeOrBuild, fetchShore, pageShore, resetPageShore, SHORE_RETRIES } from './shoreLoad';

const shore: Point2[] = [
  [0, 0],
  [120, 0],
];
const kerb: Point2[] = [
  [0, 8],
  [120, 8],
];
const good = (): ArrayBuffer => {
  const bytes = encodeShoreField(buildShoreField(shore, kerb));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};
const sleep = (): Promise<void> => Promise.resolve();

afterEach(() => resetPageShore());

describe('fetchShore', () => {
  it('waits for a slow response and returns its bytes, once', async () => {
    let calls = 0;
    const ready = await fetchShore(
      async () => {
        calls++;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return good();
      },
      { sleep },
    );
    expect(calls).toBe(1);
    expect(ready.bytes).not.toBeNull();
    expect(new Uint8Array(ready.bytes!)[0]).toBe(0x31); // 'S' of SHF1
  });

  it('retries a real failure twice (three attempts in all), then gives up', async () => {
    let calls = 0;
    const ready = await fetchShore(
      async () => {
        calls++;
        throw new Error('HTTP 503');
      },
      { sleep },
    );
    expect(calls).toBe(SHORE_RETRIES + 1);
    expect(ready.bytes).toBeNull();
  });

  it('retries a malformed body, and takes a good one that follows it', async () => {
    let calls = 0;
    const ready = await fetchShore(
      async () => {
        calls++;
        return calls < 3 ? new ArrayBuffer(12) : good();
      },
      { sleep },
    );
    expect(calls).toBe(3);
    expect(ready.bytes).not.toBeNull();
  });

  it('stops at once when the world that asked has closed', async () => {
    let calls = 0;
    const ready = await fetchShore(
      async () => {
        calls++;
        throw new Error('aborted');
      },
      { aborted: () => true, sleep },
    );
    expect(calls).toBe(0);
    expect(ready.bytes).toBeNull();
  });
});

describe('the page’s field', () => {
  it('downloads once across two trips, and decodes it once', async () => {
    let calls = 0;
    const load = async () => {
      calls++;
      return good();
    };
    const first = pageShore(load, { sleep });
    const second = pageShore(load, { sleep });
    expect(second).toBe(first);
    const ready = await first;
    expect(calls).toBe(1);
    const field = decodeOrBuild(ready.bytes, shore, kerb);
    expect(field).toBe(decodeOrBuild(ready.bytes, shore, kerb));
    expect(field!.frame.width).toBeGreaterThan(10);
  });

  it('builds the field ONCE when the download failed, and keeps it for every later trip', async () => {
    const ready = await pageShore(async () => {
      throw new Error('offline');
    }, { sleep });
    expect(ready.bytes).toBeNull();
    const built = decodeOrBuild(ready.bytes, shore, kerb);
    expect(built).not.toBeNull();
    // The same object: no 1.5–2.2 s scan on the second, third or tenth trip.
    expect(decodeOrBuild(null, shore, kerb)).toBe(built);
    expect(decodeOrBuild(ready.bytes, shore, kerb)).toBe(built);
  });
});
