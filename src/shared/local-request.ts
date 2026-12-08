function originMatches(headers: Headers, url: URL): boolean {
  const origin = headers.get("origin");
  return !origin || origin === url.origin;
}

export function isSameOriginRequest(req: Request): boolean {
  return originMatches(req.headers, new URL(req.url));
}

export function isLocalRequest(req: Request): boolean {
  const url = new URL(req.url);
  const host = req.headers.get("host");
  return (
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    (!host || host === url.host) &&
    originMatches(req.headers, url) &&
    [null, "same-origin", "none"].includes(req.headers.get("sec-fetch-site"))
  );
}

/**
 * Like `isLocalRequest`, but also permits top-level GET document navigations (e.g. from `tauri://`
 * cold start or a browser address bar / extension handoff) while still blocking cross-site
 * `fetch()`, XHR, subresources, and iframes.
 */
export function isLocalNavigationRequest(req: Request): boolean {
  if (isLocalRequest(req)) return true;
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const url = new URL(req.url);
  const host = req.headers.get("host");
  return (
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    (!host || host === url.host) &&
    originMatches(req.headers, url) &&
    req.headers.get("sec-fetch-mode") === "navigate" &&
    req.headers.get("sec-fetch-dest") === "document"
  );
}

declare const LOCAL_HANDLER: unique symbol;

export type LocalHandler<T extends Request = Request> = ((req: T) => Response | Promise<Response>) & {
  readonly [LOCAL_HANDLER]: true;
};

type LocalRouteValue<V> =
  V extends LocalHandler<infer _R>
    ? V
    : V extends Record<string, unknown>
      ? { [M in keyof V]: V[M] extends LocalHandler<infer _R> ? V[M] : LocalHandler<Request> }
      : LocalHandler<Request>;

export type LocalApiRoutes<Routes> = {
  [K in keyof Routes]: K extends `/api/${string}` ? LocalRouteValue<Routes[K]> : Routes[K];
};

export const localOnly = <T extends Request = Request>(
  handler: (req: T) => Response | Promise<Response>,
): LocalHandler<T> =>
  ((req: T) =>
    isLocalRequest(req) ? handler(req) : new Response("Forbidden", { status: 403 })) as LocalHandler<T>;

export const localNavigationOnly = <T extends Request = Request>(
  handler: (req: T) => Response | Promise<Response>,
): LocalHandler<T> =>
  ((req: T) =>
    isLocalNavigationRequest(req) ? handler(req) : new Response("Forbidden", { status: 403 })) as LocalHandler<T>;

export function localApiRoutes<Routes extends LocalApiRoutes<Routes>>(routes: Routes): Routes {
  return routes;
}
