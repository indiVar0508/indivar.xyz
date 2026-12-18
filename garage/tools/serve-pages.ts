// A Pages-like server for measuring the drive against what production actually sends (LD1fix, review B1/§8).
//
// GitHub Pages gzips EVERY content type it serves on the wire — model/gltf-binary, application/wasm, image/svg+xml,
// javascript, json, application/octet-stream — whatever the file is, when the request accepts gzip. Only tiny bodies
// (an 11-byte CNAME) go raw. Vite's preview does not: it leaves a .glb raw, so LD1's "GLB −53% on the wire" was a
// preview artifact. This server serves a dist folder the way Pages does: the right content type for every file, and
// gzip for every response over GZIP_MIN bytes when the request accepts it (it would gzip an already-gzipped file too,
// as Pages does). No dependency: node:http and node:zlib.
//
//   node tools/serve-pages.ts <dist-dir> <port>
//
// A load or wire measurement must use this server, not `vite preview` (tools/perf.ts says so too). `served()` is pure —
// a path, its bytes and the request's Accept-Encoding — so the header rule is unit-tested (serve-pages.test.ts).
import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

/** Every body at least this long is gzipped when the request accepts it: Pages leaves only tiny files raw. */
export const GZIP_MIN = 512;

/** The content types the world and the garage are served as. Anything else is application/octet-stream. */
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ktx2': 'image/ktx2',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.bin': 'application/octet-stream',
  '.col': 'application/octet-stream',
  '.tet': 'application/octet-stream',
};

/** A file's content type, by its extension: what Pages sends for it. */
export const contentTypeOf = (path: string): string => TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';

/** Whether the request accepts gzip: `Accept-Encoding: gzip`, or a wildcard that includes it (`*`, `gzip;q=0` excluded). */
export function acceptsGzip(acceptEncoding: string | undefined): boolean {
  if (!acceptEncoding) return false;
  return acceptEncoding
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .some((part) => {
      const [name, ...params] = part.split(';').map((piece) => piece.trim());
      if (name !== 'gzip' && name !== 'x-gzip' && name !== '*') return false;
      const q = params.find((param) => param.startsWith('q='));
      return q === undefined || Number(q.slice(2)) > 0;
    });
}

export type Served = { status: number; headers: Record<string, string | number>; body: Buffer };

/** A response for one file: its type, and its gzipped form when the body is over GZIP_MIN and the request accepts gzip. */
export function served(path: string, body: Buffer, acceptEncoding?: string): Served {
  const headers: Record<string, string | number> = { 'Content-Type': contentTypeOf(path) };
  const gzip = body.byteLength >= GZIP_MIN && acceptsGzip(acceptEncoding);
  // Vary whether or not this request takes it: the same URL has two representations.
  if (body.byteLength >= GZIP_MIN) headers.Vary = 'Accept-Encoding';
  const encoded = gzip ? gzipSync(body, { level: 9 }) : body;
  if (gzip) headers['Content-Encoding'] = 'gzip';
  headers['Content-Length'] = encoded.byteLength;
  return { status: 200, headers, body: encoded };
}

/** A plain-text error: Pages answers 404 with its own page, which the loaders already treat as a failed file. */
export function notFound(path: string): Served {
  const body = Buffer.from(`Not found: ${path}\n`, 'utf8');
  return { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.byteLength }, body };
}

/** The file a URL path names inside `root`, or null if it escapes the root or names no file. */
export function fileFor(root: string, urlPath: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(urlPath.split('?')[0]!.split('#')[0]!);
  } catch {
    return null;
  }
  if (path.endsWith('/')) path += 'index.html';
  const full = resolve(join(root, normalize(path)));
  if (full !== resolve(root) && !full.startsWith(resolve(root) + sep)) return null;
  try {
    return statSync(full).isFile() ? full : null;
  } catch {
    return null;
  }
}

const [, , dir, portArg] = process.argv;
if (dir && portArg) {
  const root = resolve(dir);
  const port = Number(portArg);
  const server = createServer((request, response) => {
    const file = fileFor(root, request.url ?? '/');
    const reply = file ? served(file, readFileSync(file), request.headers['accept-encoding']) : notFound(request.url ?? '/');
    response.writeHead(reply.status, reply.headers);
    response.end(request.method === 'HEAD' ? undefined : reply.body);
  });
  server.listen(port, () => console.log(`serving ${root} like GitHub Pages on http://localhost:${port}/`));
} else if (process.argv[1]?.endsWith('serve-pages.ts')) {
  console.error('Usage: node tools/serve-pages.ts <dist-dir> <port>');
  process.exit(2);
}
