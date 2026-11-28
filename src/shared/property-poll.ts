import type { Issue } from "./issue-model";

/** Mirror health from /api/sync and each property poll. */
export type SyncHealth = {
  errors: string[];
  syncing: { board: number; loaded: number; total: number }[];
};

export type PropertyProgress = {
  total: number;
  pending: number;
  completed: number;
  errors: number;
};

/** Each entry carries the whole mirrored issue and any current enrichment. */
export type PropertyPoll = {
  entries: Record<string, Issue & { errors?: string[] }>;
  progress: PropertyProgress;
  sync: SyncHealth;
};
