import { addDays, addHours, addMinutes, endOfDay, format, isSameDay, set, startOfMinute } from "date-fns";
import { id } from "date-fns/locale/id";

export const categories = ["Kuliah", "Proyek", "Pribadi"] as const;
export type Category = (typeof categories)[number];

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface Task extends Subtask {
  category: Category;
  deadline: number;
  subtasks: Subtask[];
  snoozedUntil?: number;
}

export function seedTasks(now: Date): Task[] {
  const start = startOfMinute(now);
  const tomorrow = addDays(start, 1);
  function example(
    title: string, category: Category, deadline: Date, steps: string[], completed: number,
  ): Task {
    return {
      id: crypto.randomUUID(), title, category, deadline: deadline.getTime(), done: false,
      subtasks: steps.map((step, index) => ({
        id: crypto.randomUUID(), title: step, done: index < completed,
      })),
    };
  }

  return [
    example("Laporan Jaringan Komputer", "Kuliah", addMinutes(start, 330), [
      "Kumpulkan data", "Buat diagram jaringan", "Analisis hasil", "Tulis kesimpulan", "Kirim laporan",
    ], 3),
    example("Revisi proposal UAP", "Kuliah",
      new Date(Math.min(+addHours(start, 30), +startOfMinute(endOfDay(tomorrow)))), [
        "Baca masukan dosen", "Perbarui latar belakang", "Periksa referensi", "Kirim revisi",
      ], 1),
    example("Desain widget Tenggat", "Proyek", addDays(start, 5), [
      "Susun sketsa", "Pilih warna", "Uji prototipe",
    ], 2),
  ];
}

export function dateText(time: number | Date, pattern = "EEEE, d MMMM yyyy") {
  return format(time, pattern, { locale: id });
}

export function urgency(deadline: number, now: Date) {
  const hours = (deadline - now.getTime()) / 3_600_000;
  if (hours < 24) return "critical";
  return hours <= 72 ? "warning" : "safe";
}

export function deadlineLabel(deadline: number, now: Date) {
  if (deadline < +now) return "Terlambat";
  if (isSameDay(deadline, now)) return "Hari ini";
  if (isSameDay(deadline, addDays(now, 1))) return "Besok";
  return dateText(deadline, "d MMM");
}

export function countdown(deadline: number, now: Date) {
  const minutes = Math.round((deadline - +now) / 60_000);
  if (!minutes) return "Jatuh tempo sekarang";
  const total = Math.abs(minutes);
  const days = Math.floor(total / 1440);
  const hours = Math.floor(total / 60) % 24;
  const parts = [
    days && `${days} hari`,
    hours && `${hours} jam`,
    total % 60 && `${total % 60} menit`,
  ].filter(Boolean).join(" ");
  return minutes < 0 ? `Terlambat ${parts}` : `${parts} lagi`;
}

export function snoozeTime(option: "hour" | "tomorrow", now = new Date()) {
  return option === "hour"
    ? +startOfMinute(addHours(now, 1))
    : +set(addDays(now, 1), { hours: 8, minutes: 0, seconds: 0, milliseconds: 0 });
}

export function reminderTime(task: Task) {
  return task.snoozedUntil ?? task.deadline;
}
