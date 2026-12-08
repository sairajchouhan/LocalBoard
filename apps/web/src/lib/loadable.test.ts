import { describe, expect, test } from "bun:test";
import { createLoadables } from "./loadable";

describe("createLoadables", () => {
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
});
