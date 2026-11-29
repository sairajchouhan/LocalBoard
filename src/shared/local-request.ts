function originMatches(headers: Headers, url: URL): boolean {
  const origin = headers.get("origin");
  return !origin || origin === url.origin;
}

/** A browser's Origin must match the request. Local clients may omit it. */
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

export function localApiRoutes<Routes extends LocalApiRoutes<Routes>>(routes: Routes): Routes {
  return routes;
}
