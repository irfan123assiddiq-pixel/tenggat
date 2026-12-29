import { categories, seedTasks, type Subtask, type Task } from "./tasks";

const key = "tenggat.demo.v1";

function isSubtask(value: unknown): value is Subtask {
  if (!value || typeof value !== "object") return false;
  return "id" in value && typeof value.id === "string" && !!value.id &&
    "title" in value && typeof value.title === "string" && !!value.title.trim() &&
    "done" in value && typeof value.done === "boolean";
}

function validTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(new Date(value).getTime());
}

function uniqueIds(items: Subtask[]) {
  return new Set(items.map(item => item.id)).size === items.length;
}

function isTask(value: unknown): value is Task {
  return isSubtask(value) &&
    "category" in value && categories.some(name => name === value.category) &&
    "deadline" in value && validTime(value.deadline) &&
    (!("snoozedUntil" in value) || validTime(value.snoozedUntil)) &&
    "subtasks" in value && Array.isArray(value.subtasks) &&
    value.subtasks.every(isSubtask) && uniqueIds(value.subtasks);
}

interface DemoData {
  tasks: Task[];
  error?: string;
  needsSave?: boolean;
}

export function readTasks(): DemoData {
  try {
    const stored = localStorage.getItem(key);
    if (stored === null) return { tasks: seedTasks(new Date()), needsSave: true };
    const parsed: unknown = JSON.parse(stored);
    if (Array.isArray(parsed)) {
      const tasks = parsed.filter(isTask);
      if (uniqueIds(tasks)) {
        return {
          tasks,
          error: tasks.length === parsed.length ? "" : "Beberapa tugas rusak dan tidak dapat dimuat.",
        };
      }
    }
    return { tasks: [], error: "Format data tugas tidak dikenali." };
  } catch {
    return { tasks: [], error: "Data tugas lokal tidak dapat dibaca." };
  }
}

export function saveTasks(tasks: Task[]) {
  try {
    localStorage.setItem(key, JSON.stringify(tasks));
    return true;
  } catch {
    return false;
  }
}

export function readPreference(name: string) {
  try {
    return localStorage.getItem(`tenggat.${name}`) === "true";
  } catch {
    return false;
  }
}

export function savePreference(name: string, enabled: boolean) {
  try {
    localStorage.setItem(`tenggat.${name}`, String(enabled));
    return true;
  } catch {
    return false;
  }
}
