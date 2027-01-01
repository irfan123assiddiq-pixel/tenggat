import type { Task } from "../lib/tasks";

export type Action = "create" | "update" | "delete" | "restore";
export type Resolution = "skip" | "copy" | "ignore";
export type Input = { kind: "legacy" | "file"; raw: string };
export interface Counts {
  new: number;
  identical: number;
  conflicts: number;
  deleted: number;
  invalid: number;
  duplicateTasks: number;
  duplicateSteps: number;
  malformed: boolean;
}
export interface Review {
  source: Input;
  token: string;
  stale?: boolean;
  preview: Task[];
  counts: Counts;
}
export interface Snapshot {
  tasks: Task[];
  error?: string;
  recovery?: "backup" | "reload";
  review?: Review;
}
export interface Transfers {
  exportData: (kind: "legacy" | "current") => Promise<string>;
  inspect: (raw: string) => Promise<Review>;
  confirm: (review: Review, resolution: Resolution) => Promise<Snapshot>;
}
export interface TaskRepository {
  open: () => Promise<Snapshot>;
  recover: (review?: Review) => Promise<Snapshot>;
  change: (action: Action, task: Task) => Promise<Snapshot>;
  transfers?: Transfers;
}

export function failure(reason: unknown): string {
  if (typeof reason === "object" && reason && "code" in reason && "message" in reason
    && typeof reason.message === "string" && typeof reason.code === "string") return reason.message;
  return "Operasi penyimpanan gagal. Coba lagi atau muat ulang tugas.";
}
