import { describe, expect, test } from "bun:test";
import {
  leadingStatus,
  linkedPullRequestEntries,
  pullRequestFromLink,
  reconcilePullRequests,
  sortPullRequests,
  withGitHubPullRequests,
  type PullRequest,
} from "./pull-requests";

const ALL_STATUSES: readonly PullRequest["status"][] = [
  "open",
  "inReview",
  "approved",
  "draft",
  "merged",
  "declined",
];

type SourceName = "github" | "server" | "jira" | "fallback";

function makePr(
  id: number,
  source: SourceName,
  status: PullRequest["status"],
  { url, updated }: { url?: string; updated?: string } = {},
): PullRequest {
  return {
    url: url ?? `https://github.com/acme/app/pull/${id}`,
    title: `${source} #${id} (${status})`,
    number: `#${id}`,
    status,
    repo: "app",
    owner: "acme",
    tool: "GitHub",
    ...(updated ? { updated } : {}),
  };
}

/** Deterministic PRNG (mulberry32) so property tests are reproducible across runs. */
function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], next: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

describe("reconcilePullRequests", () => {
  test("exhaustive precedence: github > jira > fallback across every status & subset combination", () => {
    const maybe: (PullRequest["status"] | undefined)[] = [undefined, ...ALL_STATUSES];
    let cases = 0;

    for (const githubStatus of maybe) {
      for (const jiraStatus of maybe) {
        for (const fallbackStatus of maybe) {
          cases++;
          const github = githubStatus ? [makePr(42, "github", githubStatus)] : [];
          const jira = jiraStatus ? [makePr(42, "jira", jiraStatus)] : [];
          const fallback = fallbackStatus ? [makePr(42, "fallback", fallbackStatus)] : [];

          const result = reconcilePullRequests({ github, jira, fallback });

          if (!githubStatus && !jiraStatus && !fallbackStatus) {
            expect(result).toEqual([]);
            continue;
          }

          expect(result).toHaveLength(1);
          const winner = result[0]!;

          if (githubStatus) {
            expect(winner.status).toBe(githubStatus);
            expect(winner.title).toStartWith("github ");
          } else if (jiraStatus) {
            expect(winner.status).toBe(jiraStatus);
            expect(winner.title).toStartWith("jira ");
          } else {
            expect(winner.status).toBe(fallbackStatus!);
            expect(winner.title).toStartWith("fallback ");
          }

          // A merged PR from GitHub (or from Jira when GitHub is absent) never regresses to "open".
          if (githubStatus === "merged" || (!githubStatus && jiraStatus === "merged")) {
            expect(winner.status).toBe("merged");
          }
        }
      }
    }

    expect(cases).toBe(7 * 7 * 7);
  });

  test("exhaustive client precedence: server always wins over fallback across every status combination", () => {
    for (const serverStatus of ALL_STATUSES) {
      for (const fallbackStatus of ALL_STATUSES) {
        const result = reconcilePullRequests({
          server: [makePr(7, "server", serverStatus)],
          fallback: [makePr(7, "fallback", fallbackStatus)],
        });
        expect(result).toHaveLength(1);
        expect(result[0]!.status).toBe(serverStatus);
        expect(result[0]!.title).toStartWith("server ");
      }
    }
  });

  test("property test: randomized mixes of github, server, jira, and fallback in any order always obey source precedence", () => {
    const next = rng(0x5eed1234);
    const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)]!;

    for (let trial = 0; trial < 250; trial++) {
      const prCount = 1 + Math.floor(next() * 6);
      const github: PullRequest[] = [];
      const server: PullRequest[] = [];
      const jira: PullRequest[] = [];
      const fallback: PullRequest[] = [];

      const expectedWinner = new Map<number, { source: SourceName; status: PullRequest["status"] }>();

      for (let id = 1; id <= prCount; id++) {
        const hasGithub = next() < 0.6;
        const hasServer = next() < 0.4;
        const hasJira = next() < 0.6;
        const hasFallback = next() < 0.7;

        const updatedAt = (offsetHours: number) =>
          new Date(Date.UTC(2026, 10, 1, offsetHours)).toISOString();

        // Include URL casing and suffix variants (e.g. /files) to ensure canonical URL deduplication.
        const urlVariants = [
          `https://github.com/acme/app/pull/${id}`,
          `https://github.com/Acme/App/pull/${id}`,
          `https://github.com/acme/app/pull/${id}/files`,
          `https://github.com/acme/app/pull/${id}#discussion_r1`,
        ];

        let winner: { source: SourceName; status: PullRequest["status"] } | undefined;

        if (hasFallback) {
          const status = next() < 0.75 ? "open" : pick(ALL_STATUSES);
          const rawUrl = pick(urlVariants);
          const entry = pullRequestFromLink(rawUrl, `fallback #${id} (${status})`)!;
          fallback.push({ ...entry, status, updated: updatedAt(Math.floor(next() * 48)) });
          winner = { source: "fallback", status };
        }
        if (hasJira) {
          const status = pick(ALL_STATUSES);
          jira.push(makePr(id, "jira", status, { url: pick(urlVariants), updated: updatedAt(Math.floor(next() * 48)) }));
          winner = { source: "jira", status };
        }
        if (hasServer) {
          const status = pick(ALL_STATUSES);
          server.push(makePr(id, "server", status, { url: pick(urlVariants), updated: updatedAt(Math.floor(next() * 48)) }));
          winner = { source: "server", status };
        }
        if (hasGithub) {
          const status = pick(ALL_STATUSES);
          github.push(makePr(id, "github", status, { url: pick(urlVariants), updated: updatedAt(Math.floor(next() * 48)) }));
          winner = { source: "github", status };
        }

        if (winner) expectedWinner.set(id, winner);
      }

      const reconciled = reconcilePullRequests({
        github: shuffle(github, next),
        server: shuffle(server, next),
        jira: shuffle(jira, next),
        fallback: shuffle(fallback, next),
      });

      // Exact deduplication: one entry per canonical PR id.
      expect(reconciled).toHaveLength(expectedWinner.size);

      // Output is always canonically sorted.
      expect(reconciled).toEqual(sortPullRequests(reconciled));

      // Every PR has the exact winning source and status, and merged never regresses to open.
      for (const pr of reconciled) {
        const id = Number(pr.number.replace("#", ""));
        const expected = expectedWinner.get(id)!;
        expect(pr.status).toBe(expected.status);
        expect(pr.title).toStartWith(`${expected.source} `);
      }

      // Permuting input arrays in any order produces the exact same reconciled list.
      const permuted = reconcilePullRequests({
        fallback: shuffle(fallback, next),
        jira: shuffle(jira, next),
        server: shuffle(server, next),
        github: shuffle(github, next),
      });
      expect(permuted).toEqual(reconciled);
    }
  });
});

describe("withGitHubPullRequests", () => {
  test("live merged GitHub PR supersedes stale open Jira summary when Jira URLs are covered", () => {
    const url = "https://github.com/acme/app/pull/694";
    const issue: { prCount: number; prStatus?: PullRequest["status"] } = { prCount: 1, prStatus: "open" };
    const projected = withGitHubPullRequests(issue, [makePr(694, "github", "merged", { url })], [url]);
    expect(projected).toEqual({ prCount: 1, prStatus: "merged" });
  });

  test("preserves Jira status when Jira has an additional PR not covered by GitHub", () => {
    const url1 = "https://github.com/acme/app/pull/1";
    const url2 = "https://github.com/acme/app/pull/2";
    const issue: { prCount: number; prStatus?: PullRequest["status"] } = { prCount: 2, prStatus: "open" };
    const projected = withGitHubPullRequests(issue, [makePr(1, "github", "merged", { url: url1 })], [url1, url2]);
    expect(projected).toEqual({ prCount: 2, prStatus: leadingStatus([{ status: "open" }, { status: "merged" }]) });
  });
});

describe("linkedPullRequestEntries", () => {
  test("ignores PR URLs mentioned only in description links, keeping only explicit remoteLinks and resources", () => {
    const mentioned = "https://github.com/acme/app/pull/66";
    const explicitRemote = "https://github.com/acme/app/pull/67";
    const explicitResource = "https://github.com/acme/app/pull/68";

    expect(linkedPullRequestEntries({ links: [mentioned] } as Parameters<typeof linkedPullRequestEntries>[0])).toEqual([]);
    expect(
      linkedPullRequestEntries({
        remoteLinks: [explicitRemote],
        resources: [{ url: explicitResource, title: "Explicit resource PR" }],
        linkTitles: { [explicitRemote]: "Explicit remote PR" },
      }).map((pr) => ({ number: pr.number, title: pr.title })),
    ).toEqual([
      { number: "#68", title: "Explicit resource PR" },
      { number: "#67", title: "Explicit remote PR" },
    ]);
  });
});
