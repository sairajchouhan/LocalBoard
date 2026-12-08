/**
 * Zero-overhead opt-in render counter for tests and profiling.
 * Inactive unless explicitly enabled via `enableRenderCounter()` or `window.__renderCounter.reset()`.
 * When inactive, `countRender` is a single falsy branch check with zero allocations.
 */

export type RenderSnapshot = {
  /** Total renders per component kind (e.g. `BoardCard`, `ColumnView`, `Sidebar`). */
  components: Record<string, number>;
  /** Per-key renders for keyed components (e.g. `BoardCard` -> `{ "KAN-1": 1 }`, `ColumnView` -> `{ "To Do": 1 }`). */
  byKey: Record<string, Record<string, number>>;
};

export type RenderCounterApi = {
  reset(): void;
  stop(): void;
  snapshot(): RenderSnapshot;
};

let active = false;
const components = new Map<string, number>();
const byKey = new Map<string, Map<string, number>>();

export function countRender(component: string, key?: string): void {
  if (!active) return;
  components.set(component, (components.get(component) ?? 0) + 1);
  if (key !== undefined) {
    let map = byKey.get(component);
    if (!map) {
      map = new Map();
      byKey.set(component, map);
    }
    map.set(key, (map.get(key) ?? 0) + 1);
  }
}

export const renderCounter: RenderCounterApi = {
  reset() {
    components.clear();
    byKey.clear();
    active = true;
  },
  stop() {
    active = false;
  },
  snapshot(): RenderSnapshot {
    const compObj: Record<string, number> = {};
    for (const [k, v] of components) compObj[k] = v;
    const keyObj: Record<string, Record<string, number>> = {};
    for (const [comp, map] of byKey) {
      const inner: Record<string, number> = {};
      for (const [k, v] of map) inner[k] = v;
      keyObj[comp] = inner;
    }
    return { components: compObj, byKey: keyObj };
  },
};

declare global {
  interface Window {
    renderCounter?: RenderCounterApi;
  }
}

if (typeof window !== "undefined") {
  window.renderCounter = renderCounter;
}
