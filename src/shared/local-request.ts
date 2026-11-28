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

export const localOnly =
  <T extends Request>(handler: (req: T) => Response | Promise<Response>) =>
  (req: T) =>
    isLocalRequest(req) ? handler(req) : new Response("Forbidden", { status: 403 });
