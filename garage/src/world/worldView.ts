// The view a drive opened on (C1 fix 1): the opening set, the area's own load and the loading bar's waterfront all read
// the same one, pinned once a world. It is pinned from the CANVAS R3F has measured — never from the window before R3F
// has measured it, where a rotation between mount and measure could freeze the wrong opening set — and it stays null
// until then, so the loading bar has no waterfront count before the world's own view exists (round 2).
import { useSyncExternalStore } from 'react';

/** A world's view: the canvas's aspect, and the name of its opening set (`tier:aspect`, Area.tsx's own key). */
export type WorldView = { aspect: number; view: string };

/** Names a view from its aspect. Area.tsx sets it, so this module carries no scene, tier or three import. */
let nameOf = (aspect: number): string => aspect.toFixed(4);
export const setWorldViewKey = (name: (aspect: number) => string): void => {
  nameOf = name;
};

let pinned: WorldView | null = null;
const listeners = new Set<() => void>();

/** A new world opens: the next measured canvas chooses the view afresh (a drive may open in the other orientation). */
export const unpinWorldView = (): void => {
  pinned = null;
};

/** Pins the view from a canvas's measured aspect. The first pin of a world wins; a rotation later cannot replace it. */
export function pinWorldView(aspect: number): WorldView {
  if (!pinned) {
    pinned = { aspect, view: nameOf(aspect) };
    for (const listener of listeners) listener();
  }
  return pinned;
}

/** The pinned view, or null while no world's canvas has been measured. */
export const pinnedWorldView = (): WorldView | null => pinned;

export function subscribeWorldView(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The view this world opened on (`tier:aspect`), for a component outside the canvas — the loading progress, which
 * mounts before the area and must count the same view it will load. Null until the canvas has been measured: the bar
 * waits for the pin rather than counting a view the world may not open on.
 */
export function useWorldView(): string | null {
  return useSyncExternalStore(subscribeWorldView, () => pinned?.view ?? null);
}
