import type { Server } from "bun";

/** The one origin a browser should use: always IPv4 loopback, never localhost or ::1. */
export const canonicalOrigin = (port: number) => `http://127.0.0.1:${port}`;

/** 308 to the canonical origin, keeping the path and query; undefined when the request already uses it. */
export function canonicalRedirect(req: Request, port: number): Response | undefined {
  const url = new URL(req.url);
  if (url.hostname !== "localhost" && url.hostname !== "[::1]" && url.hostname !== "::1") {
    return undefined;
  }
  return new Response(null, {
    status: 308,
    headers: { Location: `${canonicalOrigin(port)}${url.pathname}${url.search}` },
  });
}

const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

type Handler = (
  this: Server<undefined>,
  req: Request,
  server: Server<undefined>,
) => Response | Promise<Response> | void | undefined;

const guarded = (
  handler: Handler,
  port: () => number,
  track: <T>(work: Promise<T>) => Promise<T>,
): Handler =>
  function (this: Server<undefined>, req, server) {
    const result = canonicalRedirect(req, port()) ?? handler.call(this, req, server);
    return result instanceof Promise ? track(result) : result;
  };

/** Wraps every route handler so a localhost/::1 request redirects before it reaches the app. */
export function withCanonicalHost<Routes extends Record<string, unknown>>(
  routes: Routes,
  port: () => number,
  track: <T>(work: Promise<T>) => Promise<T>,
): Routes {
  const wrapped: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(routes)) {
    if (typeof value === "function") {
      wrapped[path] = guarded(value as Handler, port, track);
    } else if (value && typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>);
      if (entries.length && entries.every(([method]) => HTTP_METHODS.has(method))) {
        wrapped[path] = Object.fromEntries(
          entries.map(([method, handler]) => [
            method,
            typeof handler === "function" ? guarded(handler as Handler, port, track) : handler,
          ]),
        );
      } else {
        wrapped[path] = value;
      }
    } else {
      wrapped[path] = value;
    }
  }
  return wrapped as Routes;
}
