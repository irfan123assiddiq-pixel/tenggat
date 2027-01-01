import { invoke } from "@tauri-apps/api/core";
import type { Task } from "../lib/tasks";
import { failure, type Input, type Review, type Snapshot, type TaskRepository } from "./taskRepository";

interface State {
  migrated: boolean;
  tasks: { task: Task; revision: number }[];
}
type Response = { kind: "ready"; state: State } | ({ kind: "review" } & Omit<Review, "source" | "stale">);
type Change = { kind: "create"; task: Task }
  | { kind: "update"; task: Task; revision: number }
  | { kind: "delete" | "restore"; id: string; revision: number };

function original() {
  try {
    return localStorage.getItem("tenggat.demo.v1");
  } catch {
    throw { code: "unavailable", message: "Data lama tidak dapat dibaca. Periksa izin penyimpanan dan coba lagi." };
  }
}

export function sqliteTaskRepository(): TaskRepository {
  const revisions = new Map<string, number>();
  let tasks: Task[] = [];

  function ready(state: State): Snapshot {
    revisions.clear();
    tasks = state.tasks.map(item => {
      revisions.set(item.task.id, item.revision);
      return item.task;
    });
    return { tasks };
  }

  async function beginTransfer(source: Input, refresh = false): Promise<Snapshot> {
    const request = refresh && source.kind === "legacy" ? { ...source, kind: "reviewLegacy" } : source;
    const result = await invoke<Response>("transfer_tasks", { source: request, confirmation: null });
    if (result.kind === "ready") return ready(result.state);
    const { token, counts, preview } = result;
    return { tasks, review: { source, token, counts, preview } };
  }

  async function open(review?: Review): Promise<Snapshot> {
    try {
      if (review?.source.kind === "file") return await beginTransfer(review.source);
      const state = await invoke<State>("initialize_database");
      const current = ready(state);
      if (state.migrated) return current;
      const raw = original();
      if (raw === null) return current;
      return await beginTransfer({ kind: "legacy", raw }, !!review);
    } catch (reason) {
      if (review) throw reason;
      return { tasks, recovery: "reload", error: failure(reason) };
    }
  }

  return {
    open, recover: open,
    async change(kind, task) {
      let change: Change;
      if (kind === "create") change = { kind, task };
      else {
        const revision = revisions.get(task.id);
        if (!revision) return { tasks, error: "Versi tugas tidak tersedia. Muat ulang tugas.", recovery: "reload" };
        change = kind === "update" ? { kind, task, revision } : { kind, id: task.id, revision };
      }
      try {
        const saved = await invoke<{ task: Task | null; revision: number }>("change_task", { change });
        revisions.set(task.id, saved.revision);
        tasks = tasks.filter(item => item.id !== task.id);
        if (saved.task) tasks.push(saved.task);
        return { tasks };
      } catch (reason) {
        const reload = reason && typeof reason === "object" && "code" in reason
          && (reason.code === "conflict" || reason.code === "missing");
        return { tasks, error: failure(reason), recovery: reload ? "reload" : undefined };
      }
    },
    transfers: {
      async exportData(kind) {
        if (kind === "current") return invoke<string>("export_tasks", { request: { kind } });
        const raw = original();
        if (raw === null) throw { code: "missing", message: "Tidak ada data lama di lingkungan ini." };
        return invoke<string>("export_tasks", { request: { kind, raw } });
      },
      async inspect(raw) {
        const { review } = await beginTransfer({ kind: "file", raw });
        if (!review) throw new Error();
        return review;
      },
      async confirm({ source, token }, resolution) {
        if (source.kind === "legacy" && original() !== source.raw) {
          throw { code: "conflict", message: "Data lama berubah. Tinjau ulang sebelum melanjutkan." };
        }
        const result = await invoke<Response>("transfer_tasks", {
          source, confirmation: { token, resolution },
        });
        if (result.kind !== "ready") throw new Error();
        return ready(result.state);
      },
    },
  };
}
