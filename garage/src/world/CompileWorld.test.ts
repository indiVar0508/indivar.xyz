// What CompileWorld hands the scheduler (plan M3 L2, fixed in L2b). three compiles an object's children recursively and
// keys programs by the material/geometry/light state, so the work must be childless representatives (the hood's primer
// children are not another program), deduped by three's real cache key, with the textures inside shader uniforms queued
// too — not just the direct material maps.
import { describe, expect, it } from 'vitest';
import { BufferGeometry, Group, Mesh, MeshStandardMaterial, ShaderMaterial, Texture, type Material, type WebGLRenderer } from 'three';
import { sceneWork } from './CompileWorld';

type Fake = { gl: WebGLRenderer; programs: Map<Material, string> };

/** A renderer stub: three's properties hold the material's current program key once the test says it is linked. */
function fakeRenderer(keys: Map<Material, string>): Fake {
  return {
    programs: keys,
    gl: {
      properties: {
        get: (material: Material) => ({ currentProgram: keys.has(material) ? { cacheKey: keys.get(material) } : undefined }),
      },
    } as unknown as WebGLRenderer,
  };
}

describe("the drive world's compile work", () => {
  it('compiles childless representatives, deduped by the real program key', () => {
    const a = new MeshStandardMaterial({ name: 'blinn10-paint' });
    const b = new MeshStandardMaterial({ name: 'blinn8-paint' });
    const scene = new Group();
    const parent = new Mesh(new BufferGeometry(), a);
    parent.add(new Mesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'primer' })));
    scene.add(parent);
    scene.add(new Mesh(new BufferGeometry(), b));
    // Both paint panels link the same program: one work item, keyed by three's key, and it has no children.
    const { gl } = fakeRenderer(new Map<Material, string>());
    const work = sceneWork(gl, scene, new Map());
    const programs = work.filter((item) => item.kind === 'program');
    // Three materials: the two paint panels and the primer child (its own material, compiled on its own, never as a
    // recursive extra of the hood's paint compile). Every representative is childless.
    expect(programs).toHaveLength(3);
    expect(programs.every((item) => item.object.children.length === 0)).toBe(true);
    expect(programs.map((item) => (item.kind === 'program' ? item.material?.name : ''))).toEqual(['blinn10-paint', 'primer', 'blinn8-paint']);

    const linked = new Map<Material, string>([
      [a, 'same-key'],
      [b, 'same-key'],
    ]);
    const after = fakeRenderer(linked);
    const deduped = sceneWork(after.gl, scene, new Map()).filter((item) => item.kind === 'program');
    // The two panels are one program (three's key); the primer is still its own (it has a different side and no map).
    expect(deduped).toHaveLength(2);
    expect(deduped.map((item) => item.key)).toContain('program:same-key');
  });

  it('queues textures inside shader uniforms, not only direct material maps', () => {
    const map = new Texture();
    map.name = 'direct';
    const uniform = new Texture();
    uniform.name = 'uniform';
    const standard = new MeshStandardMaterial({ name: 'trim', map });
    const shader = new ShaderMaterial({ uniforms: { tint: { value: uniform } } });
    const scene = new Group();
    scene.add(new Mesh(new BufferGeometry(), standard));
    scene.add(new Mesh(new BufferGeometry(), shader));
    const { gl } = fakeRenderer(new Map());
    const textures = sceneWork(gl, scene, new Map())
      .filter((item) => item.kind === 'texture')
      .map((item) => (item.kind === 'texture' ? item.texture.name : ''));
    expect(textures).toContain('direct');
    expect(textures).toContain('uniform');
  });
});
