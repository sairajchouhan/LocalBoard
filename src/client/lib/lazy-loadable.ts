import { createElement, lazy, useState, type ComponentType, type LazyExoticComponent } from "react";
import type { Loadable } from "./loadable";

const resetters = new Set<() => void>();
let onlineTarget: { addEventListener: typeof window.addEventListener } | undefined;

/** Resets every currently failed `lazyLoadable` wrapper so later mounts retry cleanly. */
export function resetFailedLazyLoadables() {
  for (const reset of resetters) reset();
}

function listenForOnlineRecovery() {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  if (onlineTarget === window) return;
  onlineTarget = window;
  window.addEventListener("online", resetFailedLazyLoadables);
}

/**
 * Wraps a `Loadable` for React without permanently poisoning `React.lazy` when a fetch fails (e.g. while offline).
 * A rejected `React.lazy` stays rejected through React's recovery render so the nearest `ErrorBoundary` catches it
 * on the first attempt without looping, then resets on reconnect (`online`) or when an `ErrorBoundary` catches/resets.
 * Once loaded, new mounts render the resolved component directly without suspending; the chosen wrapper stays fixed
 * for the lifetime of a mount so a background resolution never remounts an active child.
 */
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
          // Keep `current` rejected until an ErrorBoundary commits/resets or the browser reconnects;
          // swapping `current` on a timer races React 19's client retry render and causes an infinite Suspense loop.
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
