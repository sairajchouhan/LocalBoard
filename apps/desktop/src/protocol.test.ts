import { describe, expect, test } from "bun:test";
import {
  allowSchemeRequest,
  appRedirect,
  forwardHeaders,
  forwardRequest,
  forwardTarget,
  isAppRequest,
  isSameOrigin,
  type Forwarder,
} from "./protocol";

const scheme = "localboard";
const listener = "http://127.0.0.1:51900";

describe("forwardTarget", () => {
  test("maps app paths and queries onto the listener", () => {
    expect(forwardTarget("localboard://app/board/1?x=1", scheme, listener)?.href).toBe(`${listener}/board/1?x=1`);
    expect(forwardTarget("localboard://app/api/issues/SYN-1/attachments", scheme, listener)?.href)
      .toBe(`${listener}/api/issues/SYN-1/attachments`);
    expect(forwardTarget("localboard://app/", scheme, listener)?.href).toBe(`${listener}/`);
  });

  test("refuses other schemes, hosts, credentials and encoded separators", () => {
    for (const url of [
      "localboard-dev://app/board/1",
      "localboard://issue/SYN-1",
      "localboard://evil.example/api/issues",
      "localboard://user:pw@app/api",
      "localboard://app/api%2fissues",
      "localboard://app/api%5Cissues",
      "localboard://app/a%00b",
      "localboard://app/%E0%A4%A",
      "https://app/api",
    ]) expect(forwardTarget(url, scheme, listener)).toBeUndefined();
  });

  test("never leaves the listener origin, even for dot segments or a doubled slash", () => {
    expect(forwardTarget("localboard://app/../../etc/passwd", scheme, listener)?.origin).toBe(listener);
    expect(forwardTarget("localboard://app//evil.example/x", scheme, listener)).toBeUndefined();
  });
});

describe("headers", () => {
  test("strips the synthetic origin, fetch metadata, hop-by-hop headers and credentials", () => {
    const stripped = forwardHeaders(new Headers({
      Host: "app", Origin: "localboard://app", Referer: "localboard://app/x", Cookie: "a=1", Authorization: "Basic x",
      "Proxy-Authorization": "x", "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "cors", Connection: "keep-alive",
      "Content-Length": "5", "Accept-Encoding": "gzip", "Content-Type": "multipart/form-data; boundary=b", "X-Write-Id": "w1",
      Range: "bytes=0-9", Accept: "text/event-stream",
    }));
    expect([...stripped.keys()].sort()).toEqual(["accept", "content-type", "range", "x-write-id"]);
  });

  test("a request from another origin or site is not an app request", () => {
    expect(isAppRequest(new Headers(), "localboard://app")).toBe(true);
    expect(isAppRequest(new Headers({ Origin: "localboard://app", "Sec-Fetch-Site": "same-origin" }), "localboard://app")).toBe(true);
    expect(isAppRequest(new Headers({ Origin: "https://evil.example" }), "localboard://app")).toBe(false);
    expect(isAppRequest(new Headers({ Origin: "null" }), "localboard://app")).toBe(false);
    expect(isAppRequest(new Headers({ "Sec-Fetch-Site": "cross-site" }), "localboard://app")).toBe(false);
  });

  test("custom-scheme origins compare by scheme and host, not Node's opaque \"null\"", () => {
    expect(isSameOrigin("localboard://app/inbox", "localboard://app")).toBe(true);
    expect(isSameOrigin("localboard://other/inbox", "localboard://app")).toBe(false);
    expect(isSameOrigin("data:text/html,x", "localboard://app")).toBe(false);
    expect(isSameOrigin("localboard-dev://app/", "localboard://app")).toBe(false);
  });
});

describe("redirects", () => {
  const target = new URL(`${listener}/open?key=SYN-1`);
  test("listener redirects come back on the app origin", () => {
    expect(appRedirect("/issue/SYN-1", target, "localboard://app")).toBe("localboard://app/issue/SYN-1");
    expect(appRedirect(`${listener}/inbox?x=1#c`, target, "localboard://app")).toBe("localboard://app/inbox?x=1#c");
  });
  test("a redirect off the listener is refused", () => {
    expect(appRedirect("https://site.atlassian.net/browse/SYN-1", target, "localboard://app")).toBeUndefined();
    expect(appRedirect("http://127.0.0.1:4747/inbox", target, "localboard://app")).toBeUndefined();
    expect(appRedirect("//evil.example/x", target, "localboard://app")).toBeUndefined();
  });
});

describe("forwardRequest", () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const answering = (response: () => Response): Forwarder => async (url, init) => {
    calls.push({ url, init });
    return response();
  };

  test("forwards the body, method and safe headers, and streams the response back with its status", async () => {
    calls.length = 0;
    const body = new Uint8Array(256 * 1024).map((_, i) => i % 251);
    const response = await forwardRequest({
      request: new Request("localboard://app/api/issues/SYN-1/attachments", {
        method: "POST", body, headers: { "Content-Type": "application/octet-stream", Cookie: "x=1" },
      }),
      scheme,
      listener: () => listener,
      fetch: answering(() => new Response("created", { status: 201, headers: { "X-Kept": "1", "Set-Cookie": "s=1" } })),
    });
    expect(response.status).toBe(201);
    expect(await response.text()).toBe("created");
    expect(response.headers.get("x-kept")).toBe("1");
    expect(response.headers.get("set-cookie")).toBeNull();
    const [call] = calls;
    expect(call!.url).toBe(`${listener}/api/issues/SYN-1/attachments`);
    expect(call!.init.method).toBe("POST");
    expect(call!.init.redirect).toBe("manual");
    expect(new Headers(call!.init.headers).get("cookie")).toBeNull();
    expect(new Uint8Array(await new Response(call!.init.body).arrayBuffer())).toEqual(body);
  });

  test("an event stream passes through chunk by chunk", async () => {
    let push: (text: string) => void = () => {};
    const stream = new ReadableStream<Uint8Array>({ start: (controller) => { push = (text) => controller.enqueue(new TextEncoder().encode(text)); } });
    const response = await forwardRequest({
      request: new Request("localboard://app/api/events", { headers: { Accept: "text/event-stream" } }),
      scheme, listener: () => listener,
      fetch: async () => new Response(stream, { headers: { "Content-Type": "text/event-stream" } }),
    });
    const reader = response.body!.getReader();
    push("event: hello\n\n");
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("event: hello\n\n");
    push("data: inbox\n\n");
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: inbox\n\n");
    await reader.cancel();
  });

  test("a renderer that drops an event stream aborts the listener fetch, so its socket is released", async () => {
    let signal: AbortSignal | undefined;
    const response = await forwardRequest({
      request: new Request("localboard://app/api/events"), scheme, listener: () => listener,
      fetch: async (_url, init) => {
        signal = init.signal ?? undefined;
        return new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(": open\n\n")) }));
      },
    });
    const reader = response.body!.getReader();
    await reader.read();
    expect(signal?.aborted).toBe(false);
    await reader.cancel();
    expect(signal?.aborted).toBe(true);
  });

  test("rewrites listener redirects and refuses foreign ones", async () => {
    const redirect = (location: string) => forwardRequest({
      request: new Request("localboard://app/open?key=SYN-1"), scheme, listener: () => listener,
      fetch: async () => new Response(null, { status: 302, headers: { Location: location } }),
    });
    const local = await redirect("/issue/SYN-1");
    expect(local.status).toBe(302);
    expect(local.headers.get("location")).toBe("localboard://app/issue/SYN-1");
    expect((await redirect("https://site.atlassian.net/browse/SYN-1")).status).toBe(502);
  });

  test("no listener, or a listener that cannot be reached, is a network error the renderer retries", async () => {
    const request = () => new Request("localboard://app/api/events");
    await expect(forwardRequest({ request: request(), scheme, listener: () => undefined, fetch: answering(() => new Response()) }))
      .rejects.toThrow("not running");
    await expect(forwardRequest({
      request: request(), scheme, listener: () => listener, fetch: async () => { throw new TypeError("ECONNREFUSED"); },
    })).rejects.toThrow("ECONNREFUSED");
  });

  test("refuses foreign origins, unknown methods and malformed paths without calling the listener", async () => {
    calls.length = 0;
    const fetch = answering(() => new Response());
    const forward = (request: Request) => forwardRequest({ request, scheme, listener: () => listener, fetch });
    expect((await forward(new Request("localboard://app/api/issues", { method: "POST", headers: { Origin: "https://evil.example" } }))).status).toBe(403);
    expect((await forward(new Request("localboard://app/api", { method: "TRACE" }))).status).toBe(403);
    expect((await forward(new Request("localboard://app/api%2fissues"))).status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});

describe("allowSchemeRequest", () => {
  const app = 7;
  const request = (overrides: Partial<Parameters<typeof allowSchemeRequest>[0]>) => ({
    url: "localboard://app/api/user-state", resourceType: "xhr", webContentsId: app, frame: { origin: "localboard://app" }, ...overrides,
  });
  test("the app window's own frames may use the scheme", () => {
    expect(allowSchemeRequest(request({}), app, scheme)).toBe(true);
    expect(allowSchemeRequest(request({ resourceType: "mainFrame", frame: { origin: "null" } }), app, scheme)).toBe(true);
  });
  test("foreign frames, other windows and frameless requests may not", () => {
    expect(allowSchemeRequest(request({ frame: { origin: "null" } }), app, scheme)).toBe(false);
    expect(allowSchemeRequest(request({ frame: { origin: "https://www.youtube.com" } }), app, scheme)).toBe(false);
    expect(allowSchemeRequest(request({ frame: null }), app, scheme)).toBe(false);
    expect(allowSchemeRequest(request({ webContentsId: 8 }), app, scheme)).toBe(false);
    expect(allowSchemeRequest(request({}), undefined, scheme)).toBe(false);
  });
  test("other schemes are not its concern", () => {
    expect(allowSchemeRequest(request({ url: "https://example.com/x", frame: { origin: "null" } }), app, scheme)).toBe(true);
  });
});
