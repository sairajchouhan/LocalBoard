import { expect, test } from "bun:test";

// Isolate browser globals and module mocks from the rest of the Bun suite.
function run(script: string) {
  const result = Bun.spawnSync([process.execPath, "--no-env-file", "-e", script], {
    cwd: import.meta.dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
}

test("desktop streams connect directly without a cross-tab heartbeat; browser streams elect a leader", () => {
  for (const desktop of [true, false]) run(`
    import { mock } from "bun:test";
    import { strict as assert } from "node:assert";
    mock.module("../lib/desktop", () => ({ desktopBridge: ${desktop} ? {} : undefined }));
    let channels = 0, beats = 0, claims = 0;
    const streams = [];
    globalThis.BroadcastChannel = class {
      constructor() { channels++; }
      postMessage() {}
    };
    globalThis.window = { addEventListener() {} };
    Object.defineProperty(globalThis, "navigator", { value: { locks: {
      request: async (_name, _options, callback) => { claims++; await callback({}); }
    } }, configurable: true });
    globalThis.setInterval = () => { beats++; return 1; };
    globalThis.EventSource = class {
      listeners = {};
      closed = false;
      constructor(url) { this.url = url; streams.push(this); }
      addEventListener(name, fn) { this.listeners[name] = fn; }
      close() { this.closed = true; }
    };
    const { openEventStream } = await import("./event-stream");
    const events = [];
    const stream = openEventStream({
      hello: value => events.push(["hello", value]),
      delta: value => events.push(["delta", value]),
      message: value => events.push(["message", value]),
      lost: () => events.push(["lost"]),
    });
    stream.want("");
    assert.equal(channels, ${desktop ? 0 : 1});
    assert.equal(beats, ${desktop ? 0 : 1});
    assert.equal(claims, ${desktop ? 0 : 1});
    assert.equal(streams.length, 1);
    const first = streams[0];
    first.listeners.hello({ data: "v1" });
    first.listeners.delta({ data: "change" });
    first.onmessage({ data: "inbox" });
    first.onerror();
    assert.deepEqual(events, [["hello", "v1"], ["delta", "change"], ["message", "inbox"], ["lost"]]);
    stream.want("");
    assert.equal(streams.length, 1);
    stream.want("?issue=KAN-1");
    assert.equal(first.closed, true);
    assert.equal(streams.at(-1).url, "/api/events${desktop ? "?issue=KAN-1" : "?issues=KAN-1"}");
    stream.want("?hidden=1");
    assert.equal(streams.at(-1).url, "/api/events?hidden=1");
    stream.close();
    assert.equal(streams.at(-1).closed, true);
  `);
});

test("server update polling pauses for desktop ownership and hidden windows, and publishes only changed state", () => run(`
  import { mock } from "bun:test";
  import { strict as assert } from "node:assert";
  let effect, dependencies, snapshot, notifications = 0;
  mock.module("react", () => ({
    useEffect: (fn, deps) => { effect = fn; dependencies = deps; },
    useSyncExternalStore: (subscribe, get) => {
      subscribe(() => notifications++);
      snapshot = get;
      return get();
    },
  }));
  let desktop;
  mock.module("./desktop-updates", () => ({ useDesktopUpdate: () => desktop }));
  const doc = new EventTarget();
  doc.hidden = false;
  globalThis.document = doc;
  const timers = new Map();
  let sequence = 0, gets = 0;
  globalThis.setInterval = (fn, ms) => {
    assert.equal(ms, 10000);
    timers.set(++sequence, fn);
    return sequence;
  };
  globalThis.clearInterval = id => timers.delete(id);
  let response = { status: "available", currentVersion: "1.0", availableVersion: "1.1" };
  let postFails = false;
  globalThis.fetch = async (_url, init) => {
    if (init?.method === "POST") return { ok: !postFails, json: async () => ({ error: "Install failed" }) };
    gets++;
    return { ok: true, json: async () => ({ ...response }) };
  };
  const { useServerUpdates, useServerUpdate, installServerUpdate } = await import("./server-updates");
  const flush = () => new Promise(resolve => queueMicrotask(() => queueMicrotask(resolve)));
  const hide = value => { doc.hidden = value; doc.dispatchEvent(new Event("visibilitychange")); };
  useServerUpdate();
  useServerUpdates();
  assert.deepEqual(dependencies, [false]);
  let cleanup = effect();
  await flush();
  assert.equal(gets, 1);
  assert.equal(notifications, 1);
  assert.equal(timers.size, 1);
  for (const tick of timers.values()) tick();
  await flush();
  assert.equal(gets, 2);
  assert.equal(notifications, 1);
  hide(true);
  assert.equal(timers.size, 0);
  hide(false);
  await flush();
  assert.equal(gets, 3);
  assert.equal(timers.size, 1);
  response.message = "A new message";
  for (const tick of timers.values()) tick();
  await flush();
  assert.equal(notifications, 2);
  await installServerUpdate();
  assert.equal(snapshot().status, "installing");
  for (const tick of timers.values()) tick();
  await flush();
  assert.equal(snapshot().status, "installing");
  response = { status: "idle", currentVersion: "1.1" };
  for (const tick of timers.values()) tick();
  await flush();
  assert.equal(snapshot().status, "idle");
  postFails = true;
  await installServerUpdate();
  assert.equal(snapshot().status, "error");
  assert.equal(snapshot().message, "Install failed");
  cleanup();
  assert.equal(timers.size, 0);
  const before = gets;
  hide(true);
  useServerUpdates();
  cleanup = effect();
  await flush();
  assert.equal(gets, before);
  assert.equal(timers.size, 0);
  cleanup();
  hide(false);
  for (const value of [{ enabled: true }, { enabled: false, notAppliedVersion: "1.1" }]) {
    desktop = value;
    useServerUpdates();
    assert.deepEqual(dependencies, [true]);
    assert.equal(effect(), undefined);
    hide(true);
    hide(false);
    await flush();
    assert.equal(gets, before);
    assert.equal(timers.size, 0);
  }
  desktop = { enabled: false, notAppliedVersion: null };
  useServerUpdates();
  assert.deepEqual(dependencies, [false]);
  cleanup = effect();
  await flush();
  assert.equal(gets, before + 1);
  assert.equal(timers.size, 1);
  cleanup();
  hide(true);
  hide(false);
  assert.equal(timers.size, 0);
  assert.equal(gets, before + 1);
`));
