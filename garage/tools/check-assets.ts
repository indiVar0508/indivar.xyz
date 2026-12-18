// Validates public/models/m3-gtr.glb against the car asset contract (spec §4.2), public/models/p60b40.glb against
// the engine contract (spec 2026-10-11 §2), and public/models/p60b40-internals.glb against the moving parts' contract
// (spec 2026-10-11 "engine running" §3), and public/models/p60b40-turbo.glb against the game turbo kit's (spec 2026-10-18
// §2), and public/models/drivetrain.glb against the drivetrain's (spec 2026-10-26 §2), each with its budgets; and the
// drive world's area.json and tiles in public/world/mumbai/ against the world's (spec 2026-11-28 §5.2).
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { getBounds, NodeIO, type Document, type Mesh, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { assetErrors, DRIVE_WHEEL_NODES, STEER_NODES } from '../src/car/manifest.ts';
import { CLUTCH_NODES, DOG_NODES, DRIVE_PIVOTS, driveAssetErrors, ROLLER_NODES } from '../src/drive/manifest.ts';
import { ENGINE_PARTS, engineAssetErrors, INTERNALS_NODES, internalsAssetErrors, partNode, turboAssetErrors, type Box } from '../src/engine/manifest.ts';
import type { Vec3 } from '../src/math.ts';
import { decodeCollision, type Area } from '../src/world/format.ts';
import { decodeTetrapods } from '../src/world/tetrapod.ts';
import { decodeShoreField, SHORE_FILE } from '../src/world/shoreField.ts';
import { worldAssetErrors, type WorldTileFacts } from '../src/world/manifest.ts';
import { readPacked, readPackedBuffer, readPackedJson } from './world/packed.ts';

const models = resolve(import.meta.dirname, '../public/models');
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

const meshTriangles = (mesh: Mesh) =>
  mesh.listPrimitives().reduce((sum, primitive) => sum + (primitive.getIndices() ?? primitive.getAttribute('POSITION'))!.getCount() / 3, 0);
const triangleCount = (document: Document) => document.getRoot().listMeshes().reduce((sum, mesh) => sum + meshTriangles(mesh), 0);

async function check(file: string, errorsFor: (document: Document, bytes: number) => string[]): Promise<boolean> {
  const path = resolve(models, file);
  const document = await io.read(path);
  const bytes = statSync(path).size;
  const errors = errorsFor(document, bytes);
  if (errors.length > 0) {
    console.error(`${file} breaks its asset contract:\n${errors.join('\n')}`);
    return false;
  }
  const textures = document.getRoot().listTextures().length;
  console.log(`${file} OK: ${(bytes / 1048576).toFixed(1)} MB, ${Math.round(triangleCount(document))} triangles, ${textures} KTX2 textures.`);
  return true;
}

const car = await check('m3-gtr.glb', (document, bytes) => {
  const root = document.getRoot();
  const named = (names: readonly string[]) => root.listNodes().filter((node) => names.includes(node.getName()));
  const [wheels, steers] = [named(DRIVE_WHEEL_NODES), named(STEER_NODES)];
  const meshesUnder = (node: Node): number => node.listChildren().reduce((sum, child) => sum + (child.getMesh() ? 1 : 0) + meshesUnder(child), 0);
  return assetErrors({
    pivotsWithMeshes: [...wheels, ...steers].filter((node) => node.getMesh()).map((node) => node.getName()),
    wheelMeshes: Object.fromEntries(wheels.map((node) => [node.getName(), meshesUnder(node)])),
    steerChildren: Object.fromEntries(steers.map((node) => [node.getName(), node.listChildren().map((child) => child.getName())])),
    nodeNames: root.listNodes().map((node) => node.getName()),
    bytes,
    triangles: triangleCount(document),
    textureMimeTypes: root.listTextures().map((texture) => texture.getMimeType()),
    paintMeshes: root.listNodes().filter((node) => node.getExtras().role === 'paint').length,
  });
});

const engine = await check('p60b40.glb', (document, bytes) => {
  const root = document.getRoot();
  const nodes = root.listNodes();
  const origin = nodes.find((node) => node.getName() === 'Engine')?.getWorldTranslation() ?? [0, 0, 0];
  const partBounds: Record<string, Box> = {};
  for (const id of ENGINE_PARTS) {
    const node = nodes.find((candidate) => candidate.getName() === partNode(id));
    if (!node) continue;
    const { min, max } = getBounds(node);
    partBounds[partNode(id)] = { min: min.map((v, axis) => v - origin[axis]!) as Vec3, max: max.map((v, axis) => v - origin[axis]!) as Vec3 };
  }
  // A pivot's mesh hangs off a child named <pivot>_mesh; only the pivots themselves count.
  const named = (prefix: string) => nodes.filter((node) => node.getName().startsWith(prefix) && !node.getName().endsWith('_mesh'));
  return engineAssetErrors({
    nodeNames: nodes.map((node) => node.getName()),
    bytes,
    triangles: triangleCount(document),
    textureMimeTypes: root.listTextures().map((texture) => texture.getMimeType()),
    partBounds,
    pivotsWithMeshes: [...named('Spin_'), ...named('Throttle_'), ...named('Tailpipe_')].filter((node) => node.getMesh()).map((node) => node.getName()),
    spinRadii: Object.fromEntries(named('Spin_').map((node) => [node.getName(), node.getExtras().radius])),
    flows: Object.fromEntries(named('Flow_').map((node) => [node.getName(), node.getExtras().points])),
  });
});

const internals = await check('p60b40-internals.glb', (document, bytes) => {
  const nodes = document.getRoot().listNodes();
  return internalsAssetErrors({
    nodeNames: nodes.map((node) => node.getName()),
    bytes,
    triangles: triangleCount(document),
    valveAxes: Object.fromEntries(nodes.filter((node) => node.getName().startsWith('Valve_')).map((node) => [node.getName(), node.getExtras().axis])),
    pivotsWithMeshes: nodes.filter((node) => INTERNALS_NODES.includes(node.getName()) && node.getMesh()).map((node) => node.getName()),
    springLengths: Object.fromEntries(nodes.filter((node) => node.getName().startsWith('Springs_')).map((node) => [node.getName(), node.getExtras().length])),
    flows: Object.fromEntries(nodes.filter((node) => node.getName().startsWith('Flow_')).map((node) => [node.getName(), node.getExtras().points])),
  });
});

const turbo = await check('p60b40-turbo.glb', (document, bytes) => {
  const nodes = document.getRoot().listNodes();
  return turboAssetErrors({
    nodeNames: nodes.map((node) => node.getName()),
    bytes,
    triangles: triangleCount(document),
    pivotsWithMeshes: nodes.filter((node) => /^Compressor_(left|right)$/.test(node.getName()) && node.getMesh()).map((node) => node.getName()),
    flows: Object.fromEntries(nodes.filter((node) => node.getName().startsWith('Flow_')).map((node) => [node.getName(), node.getExtras().points])),
  });
});

const drivetrain = await check('drivetrain.glb', (document, bytes) => {
  const nodes = document.getRoot().listNodes();
  const extra = (names: readonly string[], key: string) => Object.fromEntries(nodes.filter((node) => names.includes(node.getName())).map((node) => [node.getName(), node.getExtras()[key]]));
  return driveAssetErrors({
    nodeNames: nodes.map((node) => node.getName()),
    bytes,
    triangles: triangleCount(document),
    pivotsWithMeshes: nodes.filter((node) => DRIVE_PIVOTS.includes(node.getName()) && node.getMesh()).map((node) => node.getName()),
    dogTravel: extra(DOG_NODES, 'travel'),
    rollerRadii: extra(ROLLER_NODES, 'radius'),
    clutchSpread: extra(CLUTCH_NODES, 'spread'),
  });
});

async function checkWorld(): Promise<boolean> {
  const dir = resolve(import.meta.dirname, '../public/world/mumbai');
  // The world's files are served gzipped (tools/world/packed.ts): `bytes` below is the served size, which is the budget.
  const area = readPackedJson<Area>(join(dir, 'area.json'));
  const tiles: WorldTileFacts[] = [];
  for (const file of readdirSync(join(dir, 'tiles')).filter((name) => name.endsWith('.glb')).sort()) {
    const name = file.slice(0, -'.glb'.length);
    const [glb, col, tet] = [join(dir, 'tiles', file), join(dir, 'tiles', `${name}.col`), join(dir, 'tiles', `${name}.tet`)];
    const meshes = Object.fromEntries((await io.readBinary(new Uint8Array(readPacked(glb)))).getRoot().listMeshes().map((mesh) => [mesh.getName(), meshTriangles(mesh)]));
    const data = existsSync(col) ? statSync(col).size : null;
    const ground = data === null ? 0 : decodeCollision(readPackedBuffer(col), `${name}.col`).ground.length / 9;
    let tetrapods: number | null = null;
    if (existsSync(tet)) tetrapods = decodeTetrapods(readPackedBuffer(tet), `${name}.tet`).length;
    tiles.push({ name, bytes: statSync(glb).size + (data ?? 0) + (existsSync(tet) ? statSync(tet).size : 0), meshes, ground, tetrapods });
  }
  // The coast's baked distance field (LD1, review item 1): a missing or malformed file would make every trip pay the
  // 1.5–2.2 s scan on the main thread again, with nothing in the picture to show for it.
  const shoreFile = join(dir, SHORE_FILE);
  const field = existsSync(shoreFile) ? decodeShoreField(readPackedBuffer(shoreFile)) : null;
  const errors = worldAssetErrors({ area, tiles });
  if (!field) errors.unshift(`${SHORE_FILE} is missing; the coast's field would be rebuilt on the page`);
  else if (field.data.length !== field.frame.width * field.frame.height) errors.unshift(`${SHORE_FILE} does not hold ${field.frame.width}x${field.frame.height} texels`);
  if (errors.length > 0) {
    console.error(`world/mumbai breaks its asset contract:\n${errors.join('\n')}`);
    return false;
  }
  const megabytes = (tiles.reduce((sum, tile) => sum + tile.bytes, 0) + statSync(join(dir, 'area.json')).size + statSync(shoreFile).size) / 1048576;
  const triangles = tiles.reduce((sum, tile) => sum + Object.values(tile.meshes).reduce((a, b) => a + b, 0), 0);
  console.log(`world/mumbai OK: ${tiles.length} tiles, ${megabytes.toFixed(1)} MB, ${triangles} triangles.`);
  return true;
}

const world = await checkWorld();

if (!car || !engine || !internals || !turbo || !drivetrain || !world) process.exit(1);
