import type { Issue } from "./issue-model";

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

export type PropertyPoll = {
  entries: Record<string, Issue & { errors?: string[] }>;
  progress: PropertyProgress;
  sync: SyncHealth;
};
