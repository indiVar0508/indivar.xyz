// The Pages-like server's header rule (LD1fix): every type gzipped over GZIP_MIN bytes when the request accepts gzip,
// exactly as GitHub Pages serves the live site. This is the server every wire and load number is measured on, so the
// rule is pinned here: a .glb, a .wasm, a .bin and a .tet are gzipped; a tiny file goes raw; no Accept-Encoding goes raw.
import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { acceptsGzip, contentTypeOf, GZIP_MIN, served } from './serve-pages.ts';

const big = (type: string): Buffer => Buffer.alloc(GZIP_MIN + 100, type);

describe('the Pages-like server’s content types', () => {
  it('names the type GitHub Pages serves each world file as', () => {
    expect(contentTypeOf('garage/dist/models/m3-gtr.glb')).toBe('model/gltf-binary');
    expect(contentTypeOf('world/mumbai/tiles/0_0.col')).toBe('application/octet-stream');
    expect(contentTypeOf('world/mumbai/tiles/0_0.tet')).toBe('application/octet-stream');
    expect(contentTypeOf('world/mumbai/shore.bin')).toBe('application/octet-stream');
    expect(contentTypeOf('world/mumbai/area.json')).toBe('application/json');
    expect(contentTypeOf('assets/world-abc.js')).toBe('text/javascript; charset=utf-8');
    expect(contentTypeOf('favicon.svg')).toBe('image/svg+xml');
    expect(contentTypeOf('rapier_bg.wasm')).toBe('application/wasm');
    expect(contentTypeOf('CNAME')).toBe('application/octet-stream');
  });
});

describe('the Pages-like server gzips everything it can', () => {
  it('gzips a big body of ANY type when the request accepts gzip, and says so', () => {
    // Pages sent Content-Encoding: gzip for a GLB, a wasm, an SVG, JS, JSON and a 275 KB .bin (the manager's HEAD
    // checks). This is what makes the LD1 preview numbers wrong, so the whole measurement rests on it.
    for (const path of ['tiles/0_0.glb', 'rapier_bg.wasm', 'logo.svg', 'world.js', 'area.json', 'shore.bin', 'tiles/0_0.tet']) {
      const reply = served(path, big(path), 'gzip, deflate, br');
      expect(reply.status, path).toBe(200);
      expect(reply.headers['Content-Encoding'], path).toBe('gzip');
      expect(reply.headers['Content-Type'], path).toBe(contentTypeOf(path));
      expect(reply.headers['Content-Length'], path).toBe(reply.body.byteLength);
      expect(reply.body.byteLength).toBeLessThan(big(path).byteLength);
      // The body is a real gzip member: Content-Length is the encoded length a download carries.
      expect(reply.body.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
    }
  });

  it('leaves a small file raw (Pages sent an 11-byte CNAME uncompressed)', () => {
    const reply = served('CNAME', Buffer.from('indivar.xyz'), 'gzip');
    expect(reply.headers['Content-Encoding']).toBeUndefined();
    expect(reply.headers['Content-Length']).toBe(11);
    expect(reply.body.toString()).toBe('indivar.xyz');
  });

  it('leaves a big body raw when the request does not accept gzip', () => {
    const reply = served('area.json', big('json'));
    expect(reply.headers['Content-Encoding']).toBeUndefined();
    expect(reply.headers['Content-Length']).toBe(big('json').byteLength);
  });

  it('reads Accept-Encoding the way a server does: q=0 is a refusal, a wildcard is an acceptance', () => {
    expect(acceptsGzip('gzip')).toBe(true);
    expect(acceptsGzip('deflate, gzip;q=0.8')).toBe(true);
    expect(acceptsGzip('*')).toBe(true);
    expect(acceptsGzip('gzip;q=0')).toBe(false);
    expect(acceptsGzip('deflate, br')).toBe(false);
    expect(acceptsGzip(undefined)).toBe(false);
    // A gzipped-on-disk file is gzipped again, exactly as Pages would: the server never guesses the body's form. Its
    // own bytes are incompressible, so the member is still over GZIP_MIN.
    const packed = gzipSync(randomBytes(GZIP_MIN * 4));
    expect(packed.byteLength).toBeGreaterThanOrEqual(GZIP_MIN);
    const reply = served('tiles/0_0.glb', packed, 'gzip');
    expect(reply.headers['Content-Encoding']).toBe('gzip');
    expect(reply.body.byteLength).toBeGreaterThan(GZIP_MIN);
  });
});
