import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readTasks, recoverTasks, saveTasks, type DemoData } from "../lib/demoStore";
import { dateText, snoozeTime, type Task } from "../lib/tasks";
import type { Feedback } from "../components/ui/Toast";

export function useDemoTasks() {
  const [data, setData] = useState(readTasks);
  const { tasks: items, error, recovery } = data;
  // Undo callbacks can outlive the render that created them.
  const current = useRef(data);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const dismiss = useCallback(() => setFeedback(null), []);
  const tasks = useMemo(() => [...items].sort((a, b) => a.deadline - b.deadline), [items]);
  const active = useMemo(() => tasks.filter(task => !task.done), [tasks]);

  const apply = useCallback((next: DemoData) => {
    current.current = next;
    setData(next);
    if (next.error) setFeedback(null);
    return !next.error;
  }, []);

  useEffect(() => {
    const snapshot = current.current;
    if (snapshot.raw === null && !snapshot.error) apply(saveTasks(snapshot, snapshot.tasks));
  }, [apply, data]);

  function recover() {
    apply(recoverTasks(current.current));
  }

  function update(task: Task) {
    const snapshot = current.current;
    return apply(saveTasks(snapshot, [...snapshot.tasks.filter(item => item.id !== task.id), task]));
  }

  function remove(task: Task) {
    const snapshot = current.current;
    if (!apply(saveTasks(snapshot, snapshot.tasks.filter(item => item.id !== task.id)))) return false;
    setFeedback({
      message: "Tugas dihapus.",
      undo: () => {
        if (update(task)) setFeedback({ message: "Tugas dipulihkan." });
      },
    });
    return true;
  }

  function toggle(task: Task) {
    if (!update({ ...task, done: !task.done })) return false;
    setFeedback({ message: task.done ? "Tugas dibuka kembali." : "Tugas selesai." });
    return true;
  }

  function snooze(task: Task, option: "hour" | "tomorrow") {
    const snoozedUntil = snoozeTime(option);
    if (!update({ ...task, snoozedUntil })) return;
    setFeedback({ message: `Pengingat demo ditunda hingga ${dateText(snoozedUntil, "d MMM, HH:mm")}.` });
  }

  return { tasks, active, error, recovery, recover, update, remove, toggle, snooze, feedback, setFeedback, dismiss };
}
