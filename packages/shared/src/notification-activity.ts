export type NotificationSource = "Jira" | "Confluence";
export type NotificationDecision =
  | "desktop submitted"
  | "Inbox only"
  | "grouped";

export type NotificationObservation = {
  source: NotificationSource;
  id: string;
  thread: string;
  occurredAt: string;
  title: string;
  actor: string;
  message: string;
  preview: string;
  url: string;
  kind: string;
};

export type NotificationActivity = NotificationObservation & {
  sequence: number;
  seenAt: number;
  decision: NotificationDecision;
  reason: string;
  repeats: number;
};

export type NotificationCoverage = {
  source: NotificationSource;
  checkedAt: number;
  /** `unavailable`: this account has no access to the source at all, so nothing from it can arrive (not a fault to retry). */
  status: "connected" | "degraded" | "unavailable";
  detail: string;
};

export type NotificationActivityPage = {
  events: NotificationActivity[];
  before: number | null;
  coverage: NotificationCoverage[];
};
