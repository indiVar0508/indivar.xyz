import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { garagePlugin } from './build/garagePlugin.ts';
import { garageCanonical } from './build/siteUrl.ts';

const siteConfig = readFileSync(new URL('../_config.yml', import.meta.url), 'utf8');
const canonical = garageCanonical(siteConfig, process.env.SITE_BASEURL || undefined);
const world = (file: string) => fileURLToPath(new URL(`./src/world/${file}`, import.meta.url));

export default defineConfig({
  base: './',
  plugins: [react(), garagePlugin({ canonical })],
  resolve: {
    alias: [
      // runek core asks for three's tiled lighting under WebGPU only; three 0.186 renamed it.
      { find: /^three\/addons\/(lighting\/TiledLighting|tsl\/lighting\/TiledLightsNode)\.js$/, replacement: world('noTiledLighting.ts') },
      // Rapier's normal build (a separate .wasm) in place of the compat build's inlined WebAssembly.
      { find: /^@dimforge\/rapier3d-compat$/, replacement: world('rapierShim.ts') },
    ],
  },
  build: { target: 'es2022', manifest: true, chunkSizeWarningLimit: 1600 },
  // The traffic worker's chunk has a name of its own: tools/check-bundle.ts counts it toward the drive world by it.
  worker: { format: 'es', rolldownOptions: { output: { entryFileNames: 'assets/traffic-worker-[hash].js' } } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'build/**/*.test.ts', 'tools/**/*.test.ts'],
    // Physics tests import Rapier's normal build (`@dimforge/rapier3d/rapier.js`); through Vite its .wasm loads as it
    // does on the page, where Node would need its experimental WebAssembly modules.
    server: { deps: { inline: [/@dimforge\/rapier3d\//] } },
  },
});
