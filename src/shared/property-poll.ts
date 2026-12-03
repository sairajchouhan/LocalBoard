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

export type PropertyEntries = Record<string, Issue & { errors?: string[] }>;

export type PropertyPoll = {
  revision: number;
  progress: PropertyProgress;
  sync: SyncHealth;
} & (
  | { kind: "snapshot"; entries: PropertyEntries }
  | { kind: "delta"; entries: PropertyEntries; removed: string[] }
  | { kind: "unchanged" }
);
