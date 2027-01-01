import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { dateText, snoozeTime, type Task } from "../lib/tasks";
import type { Feedback } from "../components/ui/Toast";
import { browserTaskRepository } from "../services/browserTaskRepository";
import { sqliteTaskRepository } from "../services/sqliteTaskRepository";
import { failure, type Action, type Resolution, type Snapshot } from "../services/taskRepository";

export function useTasks() {
  const [repository] = useState(() => isTauri() ? sqliteTaskRepository() : browserTaskRepository());
  const startup = useRef<Promise<Snapshot> | null>(null);
  const [data, setData] = useState<Snapshot>({ tasks: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const dismiss = useCallback(() => setFeedback(null), []);
  const tasks = useMemo(() => [...data.tasks].sort((a, b) => a.deadline - b.deadline), [data.tasks]);
  const active = useMemo(() => tasks.filter(task => !task.done), [tasks]);

  useEffect(() => {
    let mounted = true;
    startup.current ??= repository.open();
    startup.current.then(snapshot => {
      if (mounted) setData(snapshot);
    }).catch(reason => {
      if (mounted) setData({ tasks: [], error: failure(reason), recovery: "reload" });
    }).finally(() => {
      if (mounted) {
        startup.current = null;
        setLoading(false);
      }
    });
    return () => { mounted = false; };
  }, [repository]);

  // The ref also guards clicks in the same frame, before disabled controls render.
  async function run(operation: () => Promise<void>) {
    if (loading || busy.current) return false;
    busy.current = true;
    setSaving(true);
    setFeedback(null);
    try {
      await operation();
      return true;
    } catch (reason) {
      setData(previous => ({ ...previous, error: failure(reason) }));
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function commit(action: Action, task: Task, success?: Feedback) {
    if (data.recovery || data.review) return false;
    let saved = false;
    await run(async () => {
      const next = await repository.change(action, task);
      setData(next);
      saved = !next.error;
      if (saved && success) setFeedback(success);
    });
    return saved;
  }

  function remove(task: Task) {
    return commit("delete", task, {
      message: "Tugas dihapus.",
      undo: () => { void commit("restore", task, { message: "Tugas dipulihkan." }); },
    });
  }

  function toggle(task: Task) {
    return commit("update", { ...task, done: !task.done },
      { message: task.done ? "Tugas dibuka kembali." : "Tugas selesai." });
  }

  function snooze(task: Task, option: "hour" | "tomorrow") {
    const snoozedUntil = snoozeTime(option);
    return commit("update", { ...task, snoozedUntil },
      { message: `Pengingat demo ditunda hingga ${dateText(snoozedUntil, "d MMM, HH:mm")}.` });
  }

  function recover() {
    return run(async () => setData(await repository.recover(data.review)));
  }

  const transfers = repository.transfers;
  const [exportPath, setExportPath] = useState("");
  function exportData(kind: "legacy" | "current") {
    if (!transfers) return;
    void run(async () => {
      setExportPath("");
      setExportPath(await transfers.exportData(kind));
      setData(previous => previous.recovery ? previous : { ...previous, error: undefined });
    });
  }

  function inspect(file: File) {
    if (!transfers || data.review || data.recovery) return;
    void run(async () => {
      let raw: string;
      try {
        raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
      } catch {
        throw { code: "file", message: "Berkas tidak dapat dibaca. Pilih berkas JSON dengan teks UTF-8." };
      }
      const review = await transfers.inspect(raw);
      setData({ tasks: data.tasks, review });
    });
  }

  function confirm(resolution: Resolution) {
    const review = data.review;
    if (!transfers || !review || review.stale) return;
    void run(async () => {
      try {
        setData(await transfers.confirm(review, resolution));
      } catch (reason) {
        if (reason && typeof reason === "object" && "code" in reason && reason.code === "conflict") {
          setData({
            tasks: data.tasks,
            review: { ...review, stale: true },
            error: "Data berubah sejak tinjauan terakhir. Tinjau ulang sebelum melanjutkan.",
          });
          return;
        }
        throw reason;
      }
      setFeedback({ message: resolution === "ignore" ? "Data lama dicadangkan." : "Impor selesai." });
    });
  }

  return {
    tasks, active, error: data.error, recovery: data.recovery, review: data.review, recover,
    loading, saving, locked: !!(data.review || data.recovery), commit, remove, toggle, snooze,
    feedback, setFeedback, dismiss, confirm,
    cancel: () => { if (!busy.current && data.review?.source.kind === "file") setData({ tasks: data.tasks }); },
    desktop: !!transfers, exportData, exportPath, inspect,
  };
}
