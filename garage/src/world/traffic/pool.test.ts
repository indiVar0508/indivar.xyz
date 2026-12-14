import { describe, expect, it } from 'vitest';
import { createPool } from './pool';

describe('the body pool', () => {
  it('makes an item the first time a slot is needed and reuses it after', () => {
    let made = 0;
    const pool = createPool(() => ({ n: ++made }));
    const a = pool.acquire(1);
    const b = pool.acquire(2);
    expect(made).toBe(2);
    expect(pool.acquire(1)).toBe(a);
    pool.release(1);
    const c = pool.acquire(3);
    expect(c).toBe(a);
    expect(made).toBe(2);
    expect(pool.acquire(2)).toBe(b);
  });

  it('sync takes the ids now present: frees the gone, binds the new, and reports what it freed', () => {
    let made = 0;
    const pool = createPool(() => ({ n: ++made }));
    pool.sync([1, 2, 3]);
    expect(made).toBe(3);
    const freed: number[] = [];
    pool.sync([2, 4], (item) => freed.push(item.n));
    expect(made).toBe(3);
    expect(freed.length).toBe(2);
    expect(pool.size).toBe(3);
    expect(pool.active).toBe(2);
  });

  it('prewarms to a size', () => {
    let made = 0;
    const pool = createPool(() => ({ n: ++made }));
    pool.ensure(5);
    expect(made).toBe(5);
    pool.sync([1, 2, 3, 4, 5]);
    expect(made).toBe(5);
  });
});
