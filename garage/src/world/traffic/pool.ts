// A pool of things (the traffic's physics bodies) handed to ids and taken back, made only when none is free: no
// create/destroy churn as vehicles come and go (M2 T2).
export function createPool<T>(make: () => T) {
  const free: T[] = [];
  const used = new Map<number, T>();
  let size = 0;
  const grab = (): T => {
    const item = free.pop();
    if (item) return item;
    size++;
    return make();
  };
  return {
    /** The item bound to `id`, binding a free one (or making one) the first time. */
    acquire(id: number): T {
      let item = used.get(id);
      if (!item) used.set(id, (item = grab()));
      return item;
    },
    release(id: number): T | undefined {
      const item = used.get(id);
      if (item) {
        used.delete(id);
        free.push(item);
      }
      return item;
    },
    /** Makes items until the pool holds `n`. */
    ensure(n: number): void {
      while (size < n) {
        size++;
        free.push(make());
      }
    },
    /** Releases every id not in `ids` (calling `freed` with each item), binds the rest. */
    sync(ids: Iterable<number>, freed?: (item: T) => void): void {
      const keep = new Set(ids);
      for (const id of [...used.keys()]) {
        if (keep.has(id)) continue;
        const item = this.release(id)!;
        freed?.(item);
      }
      for (const id of keep) this.acquire(id);
    },
    has: (id: number) => used.has(id),
    /** The item bound to `id`, if any (without binding one). */
    get: (id: number): T | undefined => used.get(id),
    get size() {
      return size;
    },
    get active() {
      return used.size;
    },
  };
}
