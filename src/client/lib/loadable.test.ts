import { describe, expect, test } from "bun:test";
import { Component, createElement, Suspense, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createLoadables } from "./loadable";
import { lazyLoadable } from "./lazy-loadable";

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

  test("lazyLoadable fails once without looping, resets on next task, and succeeds on the next mount", async () => {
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

    // First mount rejects cleanly (single attempt; does not spin in an infinite Suspense retry loop).
    const first = await renderHtml(
      createElement(
        Boundary,
        null,
        createElement(Suspense, { fallback: createElement("span", null, "LOADING") }, createElement(LazyMenu, { label: "first" })),
      ),
    );
    expect(attempts).toBe(1);
    expect(first).not.toContain("OK:first");

    // Wait a macrotask for the deferred lazy wrapper reset, then mount again: retries cleanly and renders.
    await Bun.sleep(5);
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
});
