import {
  isAtlassianHost,
  parseHttpUrl,
  parseJiraIssueKey,
  parseJiraIssueUrl,
  withLocalboardWebBypass,
} from "@localboard/shared/jira-link";

export type OpenLinkProfile = {
  id: string;
  site: string;
};

const COMMENT_ID_RE = /^\d+$/;

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
    },
  });
}

function badRequest(message: string): Response {
  return new Response(message, {
    status: 400,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function profileHost(site: string): string | null {
  return parseHttpUrl(site)?.hostname.toLowerCase() ?? null;
}

function issueLocation(profileId: string, key: string, commentId?: string): string {
  const prefix = profileId === "default" ? "" : `/p/${encodeURIComponent(profileId)}`;
  const hash = commentId && COMMENT_ID_RE.test(commentId) ? `#comment-${encodeURIComponent(commentId)}` : "";
  return `${prefix}/issue/${encodeURIComponent(key)}${hash}`;
}

/**
 * Resolves `GET /open?url=<jira-url>` or `GET /open?key=<KEY>&profile=<id>` to a local issue route,
 * or safely redirects unmatched/non-issue http(s) URLs back to the web with `localboard_web=1`.
 */
export function resolveOpenLink(req: Request, profiles: Iterable<OpenLinkProfile>): Response {
  const requestUrl = new URL(req.url);
  const profileList = [...profiles];
  const rawUrl = requestUrl.searchParams.get("url");

  if (rawUrl !== null) {
    const safeUrl = parseHttpUrl(rawUrl);
    if (!safeUrl) {
      return badRequest("Invalid or unsupported URL.");
    }

    const parsed = parseJiraIssueUrl(safeUrl.toString());
    if (parsed) {
      const matched = profileList.find((profile) => profileHost(profile.site) === parsed.host);
      if (matched) {
        return redirect(issueLocation(matched.id, parsed.key, parsed.commentId));
      }
    }

    const host = safeUrl.hostname.toLowerCase();
    const isKnownJiraHost =
      isAtlassianHost(host) || profileList.some((profile) => profileHost(profile.site) === host);
    if (!isKnownJiraHost) {
      return badRequest("Unsupported host.");
    }

    return redirect(withLocalboardWebBypass(safeUrl.toString()));
  }

  const rawKey = requestUrl.searchParams.get("key");
  if (rawKey !== null) {
    const key = parseJiraIssueKey(rawKey);
    if (!key) {
      return badRequest("Invalid Jira issue key.");
    }
    const requestedProfile = requestUrl.searchParams.get("profile")?.trim() || "default";
    const matched = profileList.find((profile) => profile.id === requestedProfile);
    if (!matched) {
      return badRequest("Unknown profile.");
    }
    const rawCommentId = requestUrl.searchParams.get("commentId") ?? undefined;
    const commentId = rawCommentId && COMMENT_ID_RE.test(rawCommentId) ? rawCommentId : undefined;
    return redirect(issueLocation(matched.id, key, commentId));
  }

  return badRequest("Missing url or key parameter.");
}
