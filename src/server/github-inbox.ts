import type { InboxFeed, InboxItem } from "@/shared/inbox-model";
import type { NotificationObservation } from "@/shared/notification-activity";

const API = "https://api.github.com";
const ROOT = `${API}/notifications?all=true&is_done=false&per_page=100`;
const DIRECT = new Set(["assign", "mention", "team_mention", "review_requested", "approval_requested"]);
const ACTION: Record<string, string> = {
  assign: "Activity on an item assigned to you",
  mention: "You were mentioned",
  team_mention: "Your team was mentioned",
  review_requested: "Review requested",
  approval_requested: "Deployment approval requested",
  ci_activity: "Workflow activity",
  security_alert: "Security alert",
  state_change: "State changed",
  invitation: "Invitation",
};

const obj = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
const str = (value: unknown) => typeof value === "string" ? value : "";

function target(repo: string, subject: Record<string, unknown>) {
  const home = `https://github.com/${repo}`;
  const prefix = `${API}/repos/${repo}/`;
  const path = str(subject.url);
  if (!path.startsWith(prefix)) return home;
  const resource = path.slice(prefix.length);
  const pull = /^pulls\/(\d+)$/.exec(resource);
  if (pull) return `${home}/pull/${pull[1]}`;
  if (/^issues\/\d+$/.test(resource)) return `${home}/${resource}`;
  if (/^releases\/\d+$/.test(resource)) return `${home}/releases`;
  return home;
}

function commentEndpoint(raw: unknown, row: InboxItem) {
  const latest = str(obj(obj(raw).subject).latest_comment_url);
  const prefix = `${API}/repos/${row.space}/`;
  return latest.startsWith(prefix) && /^(?:issues|pulls)\/comments\/\d+$/.test(latest.slice(prefix.length))
    ? latest
    : undefined;
}

export function gitHubInboxRow(raw: unknown, account: string): InboxItem | null {
  const thread = obj(raw), subject = obj(thread.subject);
  const id = str(thread.id), repo = str(obj(thread.repository).full_name);
  const time = str(thread.updated_at), title = str(subject.title), reason = str(thread.reason);
  if (!/^\d+$/.test(id) || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !title || !Number.isFinite(Date.parse(time))) return null;
  const group = `github:${account}:${id}`;
  const url = target(repo, subject);
  return {
    id: group,
    head: `${group}:${time}`,
    key: "",
    space: repo,
    title,
    actor: null,
    kind: "updated",
    status: "",
    message: ACTION[reason] ?? "GitHub thread updated",
    preview: "",
    commentId: "",
    link: url,
    url,
    unread: thread.unread === true,
    issueType: str(subject.type),
    time,
    category: DIRECT.has(reason) ? "direct" : "watching",
    count: 1,
    others: [],
  };
}

export function mergeGitHubInbox<T extends InboxFeed>(feed: T, rows: readonly InboxItem[], category?: InboxItem["category"]): T {
  const visible = category ? rows.filter((row) => row.category === category) : rows;
  if (visible.length === 0) return feed;
  return {
    ...feed,
    items: [...feed.items, ...visible].sort((a, b) => Date.parse(b.time) - Date.parse(a.time)),
    ...(feed.unread ? {
      unread: [...feed.unread, ...visible.filter((row) => row.unread).map(({ id, head }) => ({ id, head, count: 1 }))],
    } : {}),
  };
}

function observation(row: InboxItem): NotificationObservation {
  return {
    source: "GitHub",
    id: row.head,
    thread: row.id,
    occurredAt: row.time,
    title: row.title,
    actor: row.actor?.name ?? "",
    message: row.message,
    preview: row.preview,
    url: row.link,
    kind: row.issueType || "thread",
  };
}

type Port = {
  token: () => Promise<string | undefined>;
  record: (events: NotificationObservation[]) => void;
  health: (status: "connected" | "degraded" | "not connected", detail: string) => void;
  changed: () => void;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
};
export function createGitHubInbox({ token, record, health, changed, fetch: read = fetch, now = Date.now }: Port) {
  let rows: InboxItem[] = [];
  let ownActions = new Set<string>();
  let nextPoll = 0, account = "", login = "", lastModified = "", held = "";
  let inFlight: Promise<void> | undefined;
  const interval = 60_000;
  const request = (url: string, modified = "") => read(url, {
    headers: {
      Authorization: `Bearer ${held}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "Localboard",
      ...(modified ? { "If-Modified-Since": modified } : {}),
    },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  async function refresh() {
    const current = (await token()) ?? "";
    if (held !== current) {
      held = current;
      account = "";
      login = "";
      lastModified = "";
      ownActions.clear();
      if (rows.length) {
        rows = [];
        changed();
      }
    }
    if (!held) return health("not connected", "No GitHub account is available.");
    if (!account) {
      const user = await request(`${API}/user`);
      const profile = obj(await user.json()), id = profile.id;
      if (!user.ok || typeof id !== "number" || !Number.isSafeInteger(id)) {
        return health("degraded", "GitHub account could not be verified.");
      }
      account = String(id);
      login = str(profile.login);
    }
    const complete: InboxItem[] = [];
    const prior = new Map(rows.map((row) => [row.id, row]));
    const details: { index: number; endpoint: string }[] = [];
    let url: string | undefined = ROOT, modified = "";
    let page = 0;
    while (url && page < 10) {
      const response = await request(url, page === 0 ? lastModified : "");
      const delay = Number(response.headers.get("x-poll-interval")) * 1000;
      const retry = Number(response.headers.get("retry-after")) * 1000;
      const reset = response.headers.get("x-ratelimit-remaining") === "0"
        ? Number(response.headers.get("x-ratelimit-reset")) * 1000 : 0;
      nextPoll = Math.max(nextPoll, now() + (delay || interval), now() + retry, reset);
      if (response.status === 304) return;
      if (!response.ok) return health("degraded", `GitHub notifications returned HTTP ${response.status}.`);
      if (page === 0) modified = response.headers.get("last-modified") ?? "";
      const payload: unknown = await response.json();
      if (!Array.isArray(payload)) return health("degraded", "GitHub returned an unrecognized notification list.");
      for (const raw of payload) {
        const row = gitHubInboxRow(raw, account);
        if (!row) continue;
        const before = prior.get(row.id);
        const endpoint = commentEndpoint(raw, row);
        if (endpoint && before?.head !== row.head && row.unread && Date.parse(row.time) >= now() - 300_000 && details.length < 12) {
          details.push({ index: complete.length, endpoint });
        }
        complete.push(before?.head === row.head ? { ...before, unread: row.unread } : row);
      }
      const next = /<([^>]+)>; rel="next"/.exec(response.headers.get("link") ?? "")?.[1];
      url = next?.startsWith(`${API}/notifications?`) ? next : undefined;
      page++;
    }
    const suppressed = new Set(complete.filter((row) => ownActions.has(row.head)).map((row) => row.head));
    for (const { index, endpoint } of details) {
      const row = complete[index]!;
      const detail = obj(await request(endpoint).then((res) => res.ok ? res.json() : null).catch(() => null));
      const author = obj(detail.user), link = str(detail.html_url), body = str(detail.body);
      if (detail.updated_at !== row.time || typeof author.id !== "number" || !link.startsWith(`${row.url}#`)) continue;
      if (String(author.id) === account) {
        suppressed.add(row.head);
        continue;
      }
      const mentioned = !!login && body.toLowerCase().split(/[^a-z0-9@-]+/).includes(`@${login.toLowerCase()}`);
      complete[index] = {
        ...row,
        actor: { name: str(author.login) },
        preview: body.slice(0, 500),
        kind: mentioned ? "mentioned" : "comment",
        ...(mentioned ? { category: "direct" } : {}),
        message: mentioned ? "Mentioned you in a comment" : "Commented",
        link,
      };
    }
    record(complete.filter((row) => prior.get(row.id)?.head !== row.head && !ownActions.has(row.head)).reverse().map((row) => ({
      ...observation(row),
      ...(suppressed.has(row.head) ? { suppression: "own action" } : {}),
    })));
    lastModified = modified;
    ownActions = suppressed;
    rows = complete.filter((row) => !suppressed.has(row.head));
    health(url ? "degraded" : "connected", url
      ? "GitHub snapshot exceeded the polling window."
      : "Personal GitHub Inbox snapshots. Individual actors and sub-minute delivery are unavailable from this feed.");
    changed();
  }
  return {
    rows: () => rows,
    poll() {
      if (inFlight || now() < nextPoll) return;
      nextPoll = now() + interval;
      inFlight = refresh()
        .catch(() => health("degraded", "Could not refresh GitHub notifications."))
        .finally(() => { inFlight = undefined; });
      return inFlight;
    },
  };
}
