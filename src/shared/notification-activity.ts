export type NotificationSource = "Jira" | "Confluence" | "GitHub";
export type NotificationDecision =
  | "desktop submitted"
  | "Inbox only"
  | "grouped"
  | "suppressed";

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
  suppression?: "own action";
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
  status: "connected" | "degraded" | "not connected";
  detail: string;
};

export type NotificationActivityPage = {
  events: NotificationActivity[];
  before: number | null;
  coverage: NotificationCoverage[];
};
