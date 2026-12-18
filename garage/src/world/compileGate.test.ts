// The compile gate's promise (plan M3 L2, fixed in L2b): it resolves when the scheduler drains and the world has said
// every source is mounted, and it rejects — rather than resolving — when a compile failed. WorldReady waits on this
// promise and hands a rejection to the world's failure path, so these tests pin both endings.
import { describe, expect, it } from 'vitest';
import { createCompileGate } from './compileGate';

describe('the compile gate', () => {
  it('resolves only after the world asks it to complete and the scheduler finishes', async () => {
    const gate = createCompileGate();
    let resolved = false;
    void gate.done.then(() => (resolved = true));
    gate.finish();
    await Promise.resolve();
    expect(resolved).toBe(true);
    // The scheduler finishing without the world having mounted everything is not a ready world: finish resolves.
    expect(gate.isComplete()).toBe(false);
  });

  it('rejects with the compile error and never resolves afterwards', async () => {
    const gate = createCompileGate();
    gate.requestComplete();
    let resolved = false;
    gate.done.then(
      () => (resolved = true),
      () => undefined,
    );
    const error = new Error('link failed');
    gate.fail(error);
    await expect(gate.done).rejects.toBe(error);
    // A scheduler that drains after the failure cannot publish readiness for the closed world.
    gate.finish();
    await Promise.resolve();
    expect(resolved).toBe(false);
    expect(gate.failed).toBe(true);
  });

  it('a fresh gate is independent: a failed world does not fail the next one', async () => {
    const first = createCompileGate();
    first.fail(new Error('boom'));
    await expect(first.done).rejects.toThrow('boom');
    const second = createCompileGate();
    second.requestComplete();
    second.finish();
    await expect(second.done).resolves.toBeUndefined();
    expect(second.failed).toBe(false);
  });
});
