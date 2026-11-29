import { describe, expect, test } from "bun:test";
import { Component, createElement, Suspense, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createLoadables } from "./loadable";
import { lazyLoadable, resetFailedLazyLoadables } from "./lazy-loadable";

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    return this.state.error ? createElement("span", null, `ERR:${this.state.error.message}`) : this.props.children;
  }
}

async function renderHtml(node: ReactNode): Promise<string> {
  const stream = await renderToReadableStream(node, { onError: () => {} });
  await stream.allReady;
  return new Response(stream).text();
}

describe("createLoadables and lazyLoadable", () => {
  test("forgets a rejected load so a later call retries and populates loaded()", async () => {
    const loadables = createLoadables(async (factory) => factory());
    let attempts = 0;
    const chunk = loadables.loadable(
      "media-renderer",
      async () => {
        attempts++;
        if (attempts === 1) throw new Error("Offline");
        return { ready: true };
      },
      "skip",
    );

    expect(chunk.loaded()).toBeUndefined();
    await expect(chunk.load()).rejects.toThrow("Offline");
    expect(chunk.loaded()).toBeUndefined();

    expect(await chunk.load()).toEqual({ ready: true });
    expect(chunk.loaded()).toEqual({ ready: true });
    expect(await chunk.load()).toEqual({ ready: true });
    expect(attempts).toBe(2);
  });

  test("lazyLoadable keeps a rejected wrapper across retries until explicitly reset, then recovers on the next mount", async () => {
    const loadables = createLoadables(async (factory) => factory());
    let attempts = 0;
    const chunk = loadables.loadable(
      "filter-menu",
      async () => {
        attempts++;
        await Bun.sleep(10);
        if (attempts === 1) throw new Error("Offline chunk");
        return { default: ({ label }: { label: string }) => createElement("span", null, `OK:${label}`) };
      },
      "skip",
    );
    const LazyMenu = lazyLoadable(chunk, (m) => m.default);

    // First mount rejects once.
    const first = await renderHtml(
      createElement(
        Boundary,
        null,
        createElement(Suspense, { fallback: createElement("span", null, "LOADING") }, createElement(LazyMenu, { label: "first" })),
      ),
    );
    expect(attempts).toBe(1);
    expect(first).not.toContain("OK:first");

    // Waiting without an explicit reset or online event must NOT swap the rejected wrapper (prevents React 19 client retry loops).
    await Bun.sleep(25);
    const stillRejected = await renderHtml(
      createElement(
        Boundary,
        null,
        createElement(Suspense, { fallback: createElement("span", null, "LOADING") }, createElement(LazyMenu, { label: "retry" })),
      ),
    );
    expect(attempts).toBe(1);
    expect(stillRejected).not.toContain("OK:retry");

    // Once an ErrorBoundary catches/resets (or the browser reconnects), the next mount retries cleanly and renders.
    resetFailedLazyLoadables();
    const second = await renderHtml(
      createElement(
        Boundary,
        null,
        createElement(Suspense, { fallback: createElement("span", null, "LOADING") }, createElement(LazyMenu, { label: "second" })),
      ),
    );
    expect(attempts).toBe(2);
    expect(second).toContain("OK:second");

    // Third mount uses the loaded component synchronously without triggering another load.
    const third = await renderHtml(createElement(LazyMenu, { label: "third" }));
    expect(attempts).toBe(2);
    expect(third).toContain("OK:third");
  });

  test("lazyLoadable resets failed wrappers on window online event", async () => {
    const listeners: Array<() => void> = [];
    const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        addEventListener(type: string, listener: () => void) {
          if (type === "online") listeners.push(listener);
        },
      },
    });
    try {
      const loadables = createLoadables(async (factory) => factory());
      let attempts = 0;
      const chunk = loadables.loadable(
        "due-date-dialog",
        async () => {
          attempts++;
          if (attempts === 1) throw new Error("Offline");
          return { default: () => createElement("span", null, "RECOVERED") };
        },
        "skip",
      );
      const LazyDialog = lazyLoadable(chunk, (m) => m.default);

      await renderHtml(
        createElement(Boundary, null, createElement(Suspense, { fallback: "LOADING" }, createElement(LazyDialog))),
      );
      expect(attempts).toBe(1);
      expect(listeners).toHaveLength(1);

      // Simulate browser reconnect.
      for (const listener of listeners) listener();

      const recovered = await renderHtml(
        createElement(Boundary, null, createElement(Suspense, { fallback: "LOADING" }, createElement(LazyDialog))),
      );
      expect(attempts).toBe(2);
      expect(recovered).toContain("RECOVERED");
    } finally {
      if (hadWindow && originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
      else delete (globalThis as { window?: unknown }).window;
    }
  });
});
