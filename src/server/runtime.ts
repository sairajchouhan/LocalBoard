import type { Server } from "bun";
import index from "@/client/index.html";
import * as mirror from "./mirror";
import { serverConfiguration, tripsPath } from "./server-config";
import { fetchPreview } from "./link-preview";
import { remoteImage } from "./remote-image";
import { applyOps, uploadAttachment, uploadFailure } from "./jira-writes";
import { jira, canWrite } from "./jira";
import { createJiraBoardCatalog } from "./jira-boards";
import { createJiraIssueSearch } from "./jira-issue-search";
import { searchMentionPeople } from "./jira-people";
import * as inbox from "./notifications";
import { groupActivity } from "./atlassian-notification-activity";
import { mergeGitHubInbox } from "./github-inbox";
import { createRuntimeRoutes, type IssueAttachmentFallback } from "./runtime-routes";
import { tripLog } from "./trip-log";

/** Starts the Jira mirror and inbox prefetch, then returns the full configured route table for `Bun.serve`. */
export async function startRuntime(getServer: () => Server<undefined>) {
  mirror.notificationActivity.check("GitHub", "not connected", "Connecting to the GitHub personal Inbox.");
  inbox.setInboxActivityObserver(
    (events) => {
      mirror.notificationActivity.observe(events);
      for (const source of ["Jira", "Confluence"] as const) {
        mirror.notificationActivity.check(source, "connected", "Shared Atlassian bell. Email-only events are outside this feed.");
      }
    },
    (id, notes) => {
      const context = mirror.notificationActivity.groupContext(id);
      if (context) mirror.notificationActivity.observe(groupActivity(context, notes));
    },
  );
  // Field discovery, then the poll loops; the API serves only once the mirror can project issues.
  await mirror.start();
  // The inbox's first page is read now, so the first browser to open it has rows at once (R4-inbox-D5).
  inbox.refreshKept();
  const availableBoards = createJiraBoardCatalog({
    read: jira,
    configuredBoards: () => mirror.BOARDS,
  });

  return createRuntimeRoutes({
    index,
    site: () => serverConfiguration().site,
    canWrite: () => canWrite(serverConfiguration().site),
    disableTimeout: (req) => getServer().timeout(req, 0),
    availableBoards,
    searchMentionPeople: (query, issue) => searchMentionPeople(jira, query, issue),
    fetchPreview,
    remoteImage,
    tripLog: tripLog(tripsPath),
    views: mirror.views,
    boards: {
      list: mirror.boards,
      add: mirror.addBoard,
      remove: mirror.removeBoard,
      has: (id) => mirror.BOARDS.includes(id),
    },
    events: {
      watch: mirror.watch,
    },
    clientInfo: mirror.clientInfo,
    syncHealth: mirror.syncHealth,
    syncStats: mirror.syncStats,
    inbox: {
      activity: mirror.notificationActivity,
      keptFirstPage: (kind) => {
        const page = inbox.keptFirstPage(kind);
        return page && mergeGitHubInbox(page, mirror.githubInbox.rows(), kind);
      },
      feed: inbox.feed,
      firstPage: async (kind) => {
        const page = await inbox.firstPage(kind).catch((error: unknown) => {
          for (const source of ["Jira", "Confluence"] as const) {
            mirror.notificationActivity.check(source, "degraded", "The shared Atlassian bell could not be read.");
          }
          if (!mirror.githubInbox.rows().length) throw error;
          return inbox.keptFirstPage(kind) ?? { items: [], unseen: 0, more: false, unread: [] };
        });
        return mergeGitHubInbox(page, mirror.githubInbox.rows(), kind);
      },
      group: inbox.group,
      writing: inbox.writing,
      mark: inbox.mark,
      readAll: inbox.readAll,
      clearUnseen: inbox.clearUnseen,
      version: inbox.inboxVersion,
      isNoAnswer: (error) => error instanceof inbox.NoAnswer,
    },
    issues: {
      list: mirror.issues,
      stream: mirror.streamIssues,
      searchText: mirror.searchText,
      search: createJiraIssueSearch({ read: jira, configuredBoards: () => mirror.BOARDS }),
      detail: mirror.issue,
      pullRequests: mirror.pullRequests,
      history: mirror.history,
      properties: mirror.properties,
      options: mirror.options,
      applyOps,
      uploadAttachment,
      uploadFailure,
      readIssueAttachments: (key) =>
        jira<IssueAttachmentFallback>(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=attachment`),
      uploadRecord: (client) => mirror.ledger.made(`upload:${client}`),
      media: mirror.media,
    },
    avatar: mirror.avatar,
    favicon: mirror.favicon,
    smartLinkDetails: mirror.smartLinkDetails,
  });
}
