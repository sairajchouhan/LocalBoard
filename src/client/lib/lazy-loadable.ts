import { createElement, lazy, useState, type ComponentType, type LazyExoticComponent } from "react";
import type { Loadable } from "./loadable";

/**
 * Wraps a `Loadable` for React without permanently poisoning `React.lazy` when a fetch fails (e.g. while offline).
 * Once loaded, new mounts render the resolved component directly without suspending; the chosen wrapper stays fixed
 * for the lifetime of a mount so a background resolution never remounts an active child.
 */
export function lazyLoadable<M, P extends object>(
  chunk: Loadable<M>,
  select: (module: M) => ComponentType<P>,
): ComponentType<P> {
  let current: LazyExoticComponent<ComponentType<P>>;
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  const make = () =>
    lazy(() =>
      chunk.load().then(
        (module) => ({ default: select(module) }),
        (error) => {
          // Defer resetting the React.lazy wrapper to the next task so React's synchronous recovery render
          // observes the rejection and propagates it to the error boundary instead of looping; later mounts retry cleanly.
          resetTimer ??= setTimeout(() => {
            resetTimer = undefined;
            current = make();
          }, 0);
          throw error;
        },
      ),
    );
  current = make();

  return function LazyLoadable(props: P) {
    const [{ Component }] = useState(() => {
      const loaded = chunk.loaded();
      return { Component: loaded ? select(loaded) : current };
    });
    return createElement(Component, props);
  };
}
