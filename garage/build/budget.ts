// Splits a Vite manifest into the garage's JavaScript and the lazily loaded drive world's.
export const BUDGETS = { garage: 450, drive: 2048 }; // KB gzip

export interface ViteManifestChunk {
  file: string;
  isEntry?: boolean;
  css?: string[];
  imports?: string[];
  dynamicImports?: string[];
}
export type ViteManifest = Record<string, ViteManifestChunk>;

/**
 * Drive: every chunk reached through a dynamic import, and everything those import, unless
 * the garage imports it statically too. Garage: every other .js file, including ones that are
 * not part of the entry's import graph (e.g. the KTX2 transcoder three.js loads by URL).
 */
export function splitChunks(manifest: ViteManifest): { garage: string[]; drive: string[] } {
  const walk = (starts: string[], edges: (chunk: ViteManifestChunk) => string[]): Set<string> => {
    const seen = new Set<string>();
    const visit = (key: string): void => {
      if (seen.has(key) || !manifest[key]) return;
      seen.add(key);
      for (const next of edges(manifest[key])) visit(next);
    };
    starts.forEach(visit);
    return seen;
  };
  const entries = Object.keys(manifest).filter((key) => manifest[key].isEntry);
  const staticGarage = walk(entries, (chunk) => chunk.imports ?? []);
  const dynamicTargets = [...staticGarage].flatMap((key) => manifest[key].dynamicImports ?? []);
  const drive = walk(dynamicTargets, (chunk) => [
    ...(chunk.imports ?? []),
    ...(chunk.dynamicImports ?? []),
  ]);
  for (const key of staticGarage) drive.delete(key);

  const result = { garage: [] as string[], drive: [] as string[] };
  for (const [key, chunk] of Object.entries(manifest)) {
    if (!chunk.file.endsWith('.js')) continue;
    (drive.has(key) ? result.drive : result.garage).push(chunk.file);
  }
  return result;
}
