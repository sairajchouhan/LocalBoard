import type { Issue } from "./issue-model";

export const ISSUE_STREAM_TYPE = "application/x-ndjson";
export const ISSUE_BATCH_SIZE = 128;

export type IssueBootFrame =
  | { kind: "initial"; total: number; issues: Issue[] }
  | { kind: "batch"; issues: Issue[] };
