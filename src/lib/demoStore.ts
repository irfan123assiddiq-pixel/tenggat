import { categories, seedTasks, type Subtask, type Task } from "./tasks.ts";

// Only used by the standalone browser preview. The desktop legacy key is read-only.
const key = "tenggat.preview.v1";

function previewSource() {
  return localStorage.getItem(key) ?? localStorage.getItem("tenggat.demo.v1");
}

function isSubtask(value: unknown): value is Subtask {
  if (!value || typeof value !== "object") return false;
  return "id" in value && typeof value.id === "string" && !!value.id &&
    "title" in value && typeof value.title === "string" && !!value.title.trim() &&
    "done" in value && typeof value.done === "boolean";
}

function validTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(new Date(value).getTime());
}

function isTask(value: unknown): value is Task {
  return isSubtask(value) &&
    "category" in value && categories.some(name => name === value.category) &&
    "deadline" in value && validTime(value.deadline) &&
    (!("snoozedUntil" in value) || validTime(value.snoozedUntil)) &&
    "subtasks" in value && Array.isArray(value.subtasks) &&
    value.subtasks.every(isSubtask);
}

// Only repair the in-memory preview. Recovery must back up the original first.
function repairDuplicateIds(items: Subtask[]) {
  const ids = new Set<string>();
  let repaired = false;
  for (const item of items) {
    if (ids.has(item.id)) {
      item.id = crypto.randomUUID();
      repaired = true;
    }
    ids.add(item.id);
  }
  return repaired;
}

export interface DemoData {
  tasks: Task[];
  raw: string | null;
  error?: string;
  recovery?: "backup" | "reload";
}

export function readTasks(): DemoData {
  let raw: string | null;
  try {
    raw = previewSource();
  } catch {
    return { tasks: [], raw: null, recovery: "reload", error: "Penyimpanan lokal tidak dapat dibaca." };
  }
  if (raw === null) return { tasks: seedTasks(new Date()), raw };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }

  const tasks = Array.isArray(parsed) ? parsed.filter(isTask) : [];
  let repaired = repairDuplicateIds(tasks);
  for (const task of tasks) {
    if (repairDuplicateIds(task.subtasks)) repaired = true;
  }
  if (Array.isArray(parsed) && tasks.length === parsed.length && !repaired) return { tasks, raw };
  return {
    tasks, raw, recovery: "backup",
    error: "Data tugas tidak valid atau memiliki ID ganda. Penyimpanan dikunci sampai data dipulihkan.",
  };
}

function backupTasks(raw: string) {
  // Reuse a completed backup if writing the repaired list previously failed.
  for (let index = 1; ; index++) {
    const backupKey = `${key}.backup.${index}`;
    const backup = localStorage.getItem(backupKey);
    if (backup === raw) return;
    if (backup === null) {
      localStorage.setItem(backupKey, raw);
      return;
    }
  }
}

function writeTasks(data: DemoData, tasks: Task[]): DemoData {
  try {
    if (previewSource() !== data.raw) {
      return { ...data, recovery: "reload", error: "Data tugas telah berubah. Muat ulang sebelum menyimpan." };
    }
    if (data.recovery === "backup" && data.raw !== null) backupTasks(data.raw);
    const raw = JSON.stringify(tasks);
    localStorage.setItem(key, raw);
    return { tasks, raw };
  } catch {
    const error = data.recovery === "backup"
      ? "Pemulihan gagal. Data asli tetap tersimpan. Periksa ruang penyimpanan lokal."
      : "Tugas gagal disimpan. Periksa penyimpanan lokal dan coba lagi.";
    return { ...data, error };
  }
}

export function saveTasks(data: DemoData, tasks: Task[]): DemoData {
  return data.recovery ? data : writeTasks(data, tasks);
}

export function recoverTasks(data: DemoData): DemoData {
  if (data.recovery === "reload") return readTasks();
  return data.recovery === "backup" ? writeTasks(data, data.tasks) : data;
}

type Preference = "collapsed" | "reducedMotion";

export function readPreference(name: Preference) {
  try {
    return localStorage.getItem(`tenggat.${name}`) === "true";
  } catch {
    return false;
  }
}

export function savePreference(name: Preference, enabled: boolean) {
  try {
    localStorage.setItem(`tenggat.${name}`, String(enabled));
    return true;
  } catch {
    return false;
  }
}
