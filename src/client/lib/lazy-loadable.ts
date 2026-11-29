import { createElement, lazy, useState, type ComponentType, type LazyExoticComponent } from "react";
import type { Loadable } from "./loadable";

const resetters = new Set<() => void>();
let onlineTarget: { addEventListener: typeof window.addEventListener } | undefined;

export function resetFailedLazyLoadables() {
  for (const reset of resetters) reset();
}

function listenForOnlineRecovery() {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  if (onlineTarget === window) return;
  onlineTarget = window;
  window.addEventListener("online", resetFailedLazyLoadables);
}

/** Wraps a `Loadable` for React without permanently poisoning `React.lazy` (see `specs/lazy_recovery.tla`). */
export function lazyLoadable<M, P extends object>(
  chunk: Loadable<M>,
  select: (module: M) => ComponentType<P>,
): ComponentType<P> {
  let current: LazyExoticComponent<ComponentType<P>>;
  const reset = () => {
    resetters.delete(reset);
    current = make();
  };
  const make = () =>
    lazy(() =>
      chunk.load().then(
        (module) => {
          resetters.delete(reset);
          return { default: select(module) };
        },
        (error) => {
          resetters.add(reset);
          listenForOnlineRecovery();
          throw error;
        },
      ),
    );
  current = make();

  return function LazyLoadable(props: P) {
    const [{ Component }] = useState(() => {
      const loaded = chunk.loaded();
      if (loaded) {
        resetters.delete(reset);
        return { Component: select(loaded) };
      }
      return { Component: current };
    });
    return createElement(Component, props);
  };
}
