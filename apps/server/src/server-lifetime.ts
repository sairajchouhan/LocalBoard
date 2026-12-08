export function createServerLifetime() {
  const pending = new Set<Promise<unknown>>();
  const stoppers: (() => Promise<void>)[] = [];
  const disposals: (() => void)[] = [];
  const controller = new AbortController();

  function track<T>(work: Promise<T>): Promise<T> {
    const tracked = work.finally(() => pending.delete(tracked));
    pending.add(tracked);
    return tracked;
  }

  return {
    signal: controller.signal,
    track,
    onStop(stop: () => Promise<void>) {
      if (controller.signal.aborted) track(stop());
      else stoppers.push(stop);
    },
    onDispose: (dispose: () => void) => disposals.push(dispose),
    async stop() {
      controller.abort();
      for (const stop of stoppers) track(stop());
      // An in-flight request or poll may queue further work before it returns.
      while (pending.size) await Promise.allSettled(pending);
      for (const dispose of disposals) dispose();
    },
  };
}

export type ServerLifetime = ReturnType<typeof createServerLifetime>;
