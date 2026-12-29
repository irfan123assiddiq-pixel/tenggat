import { useCallback, useEffect, useMemo, useState } from "react";
import { readTasks, saveTasks } from "../lib/demoStore";
import { dateText, snoozeTime, type Task } from "../lib/tasks";
import type { Feedback } from "../components/ui/Toast";

export function useDemoTasks() {
  const [{ tasks: items, error: readError, needsSave }, setData] = useState(readTasks);
  const [saveError, setSaveError] = useState("");
  const error = readError || saveError;
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const dismiss = useCallback(() => setFeedback(null), []);
  const tasks = useMemo(() => [...items].sort((a, b) => a.deadline - b.deadline), [items]);
  const active = useMemo(() => tasks.filter(task => !task.done), [tasks]);

  useEffect(() => {
    if (!needsSave) return;
    setSaveError(saveTasks(items) ? "" : "Tugas belum tersimpan. Periksa penyimpanan lokal.");
  }, [items, needsSave]);

  function update(task: Task) {
    setData(({ tasks }) => ({
      tasks: [...tasks.filter(item => item.id !== task.id), task], needsSave: true,
    }));
  }

  function remove(task: Task) {
    setData(({ tasks }) => ({ tasks: tasks.filter(item => item.id !== task.id), needsSave: true }));
    setFeedback({
      message: "Tugas dihapus.",
      undo: () => {
        update(task);
        setFeedback({ message: "Tugas dipulihkan." });
      },
    });
  }

  function toggle(task: Task) {
    update({ ...task, done: !task.done });
    setFeedback({ message: task.done ? "Tugas dibuka kembali." : "Tugas selesai." });
  }

  function snooze(task: Task, option: "hour" | "tomorrow") {
    const snoozedUntil = snoozeTime(option);
    update({ ...task, snoozedUntil });
    setFeedback({ message: `Pengingat demo ditunda hingga ${dateText(snoozedUntil, "d MMM, HH:mm")}.` });
  }

  return { tasks, active, error, update, remove, toggle, snooze, feedback, setFeedback, dismiss };
}
