import { ArrowUpRight, Bell, Check, Ellipsis, Pencil, Trash2 } from "lucide-react";
import { clsx } from "clsx";
import { dateText, deadlineLabel, urgency, type Task } from "../../lib/tasks";
import { Popover } from "../ui/Popover";

export interface TaskActions {
  details: (task: Task) => void;
  edit: (task: Task) => void;
  toggle: (task: Task) => void;
  remove: (task: Task) => void;
  snooze: (task: Task, option: "hour" | "tomorrow") => void;
}

interface TaskListProps {
  title: string;
  tasks: Task[];
  now: Date;
  actions: TaskActions;
  link?: { label: string; onClick: () => void };
  showCategory?: boolean;
}

export function Progress({ task }: { task: Task }) {
  const count = task.subtasks.length;
  const completed = task.subtasks.filter(step => step.done).length;
  if (!count) return null;
  return (
    <div className="task-progress">
      <div className="track" role="progressbar" aria-label="Progres subtugas"
        aria-valuenow={completed} aria-valuemin={0} aria-valuemax={count}>
        <div style={{ transform: `scaleX(${completed / count})` }} />
      </div>
      {completed}/{count}
    </div>
  );
}

function TaskMenu({ task, actions }: { task: Task; actions: TaskActions }) {
  return (
    <div className="row-actions">
      {!task.done && (
        <Popover label="Tunda pengingat" icon={<Bell />}>
          {close => (
            <>
              <p className="meta">Tunda pengingat demo</p>
              <button onClick={() => { close(); actions.snooze(task, "hour"); }}>1 jam lagi</button>
              <button onClick={() => { close(); actions.snooze(task, "tomorrow"); }}>Besok pukul 08.00</button>
            </>
          )}
        </Popover>
      )}
      <Popover label="Opsi tugas" icon={<Ellipsis />}>
        {close => (
          <>
            <button onClick={() => { close(); actions.edit(task); }}><Pencil />Edit tugas</button>
            <button className="danger" onClick={() => { close(); actions.remove(task); }}>
              <Trash2 />Hapus tugas
            </button>
          </>
        )}
      </Popover>
    </div>
  );
}

export function TaskList({ title, tasks, now, actions, link, showCategory }: TaskListProps) {
  return (
    <section className="task-section" aria-label={title}>
      <header className="section-header">
        <h2>{title}</h2>
        {link && <button className="link" onClick={link.onClick}>{link.label} <ArrowUpRight /></button>}
      </header>
      {!tasks.length && <p className="empty">Belum ada tugas di sini.</p>}
      <ul>
        {tasks.map(task => (
          <li key={task.id} className={clsx("task-row", { completed: task.done })}>
            <button className="complete" aria-pressed={task.done}
              aria-label={`${task.done ? "Buka kembali" : "Selesaikan"} ${task.title}`}
              onClick={() => actions.toggle(task)}>
              <span><Check /></span>
            </button>
            <div className="task-info">
              <button className="task-title" onClick={() => actions.details(task)}>{task.title}</button>
              <Progress task={task} />
              {showCategory && <p className="meta">{task.category} · {dateText(task.deadline, "d MMM yyyy, HH:mm")}</p>}
            </div>
            <TaskMenu task={task} actions={actions} />
            <span className="deadline" data-tone={task.done ? "muted" : urgency(task.deadline, now)}>
              {task.done ? "Selesai" : deadlineLabel(task.deadline, now)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
