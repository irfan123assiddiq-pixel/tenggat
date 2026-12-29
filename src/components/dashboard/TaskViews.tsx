import { useState } from "react";
import { isSameDay } from "date-fns";
import { dateText, type Task } from "../../lib/tasks";
import type { Page } from "../layout/Sidebar";
import { TaskList, type TaskActions } from "../tasks/TaskList";
import { Calendar } from "./Calendar";
import { Hero } from "./Hero";

interface ViewProps {
  page: Page;
  now: Date;
  tasks: Task[];
  active: Task[];
  actions: TaskActions;
  create: () => void;
  showAll: () => void;
  selected: Date | null;
  select: (day: Date | null) => void;
}

export function TaskViews({ page, now, tasks, active, actions, create, showAll, selected, select }: ViewProps) {
  const [filter, setFilter] = useState("Semua");
  const all = { label: "Lihat semua", onClick: showAll };
  const shared = { now, actions };
  const focus = active.slice(0, 3);

  if (page === "Ringkasan" || page === "Kalender") {
    const dashboard = page === "Ringkasan";
    const day = selected ?? (dashboard ? null : now);
    const link = dashboard && day ? { label: "Kembali", onClick: () => select(null) } : all;
    return (
      <>
        {dashboard && <Hero now={now} task={active[0]} details={actions.details} create={create} />}
        <div className="columns">
          <TaskList {...shared} title={day ? dateText(day, "d MMMM yyyy") : "Fokus hari ini"}
            tasks={day ? tasks.filter(task => isSameDay(task.deadline, day)) : focus}
            link={link} showCategory={!dashboard} />
          <Calendar now={now} tasks={tasks} selected={day} onSelect={select} />
        </div>
      </>
    );
  }

  if (page === "Fokus Hari Ini") {
    return <TaskList {...shared} title="Prioritas terdekat" tasks={focus} link={all} showCategory />;
  }
  if (page === "Selesai") {
    return <TaskList {...shared} title="Tugas selesai" tasks={tasks.filter(task => task.done)} showCategory />;
  }

  const group = page === "Semua Tugas" ? tasks : tasks.filter(task => task.category === page);
  const filtered = group.filter(task => filter === "Semua" || task.done === (filter === "Selesai"));
  return (
    <>
      <div className="filters" role="group" aria-label="Status tugas">
        {["Semua", "Aktif", "Selesai"].map(name => (
          <button key={name} aria-pressed={name === filter} onClick={() => setFilter(name)}>{name}</button>
        ))}
      </div>
      <TaskList {...shared} title="Urutan tenggat" tasks={filtered} showCategory />
    </>
  );
}
