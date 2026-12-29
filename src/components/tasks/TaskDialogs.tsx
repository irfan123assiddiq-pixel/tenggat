import { useState, type FormEvent, type ReactNode } from "react";
import { addHours, endOfDay, format, isSameDay, isValid, parseISO, set } from "date-fns";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { categories, countdown, dateText, urgency, type Category, type Subtask, type Task } from "../../lib/tasks";
import { Dialog } from "../ui/Dialog";
import { Progress, type TaskActions } from "./TaskList";

interface EditorProps {
  saving: boolean;
  task?: Task;
  storageNotice?: ReactNode;
  category?: Category;
  date?: Date | null;
  onSave: (task: Task) => void;
  onClose: () => void;
}

const datePattern = "yyyy-MM-dd'T'HH:mm";

function defaultDeadline(date?: Date | null) {
  const now = new Date();
  if (!date) return addHours(now, 1);
  if (isSameDay(date, now)) return Math.min(+addHours(now, 1), +endOfDay(now));
  return set(date, { hours: 18, minutes: 0 });
}

export function TaskEditor({ task, category, date, onSave, onClose, storageNotice, saving }: EditorProps) {
  const [id] = useState(() => task?.id ?? crypto.randomUUID());
  const [title, setTitle] = useState(task?.title ?? "");
  const [group, setGroup] = useState(task?.category ?? category ?? categories[0]);
  const [deadline, setDeadline] = useState(() => format(task?.deadline ?? defaultDeadline(date), datePattern));
  const [steps, setSteps] = useState<Subtask[]>(task?.subtasks ?? []);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");

  function withDraft() {
    return draft.trim()
      ? [...steps, { title: draft.trim(), id: crypto.randomUUID(), done: false }] : steps;
  }

  function addStep() {
    setSteps(withDraft());
    setDraft("");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const due = parseISO(deadline);
    if (!title.trim()) return setError("Masukkan judul tugas.");
    if (!isValid(due) || format(due, datePattern) !== deadline) {
      return setError("Pilih tanggal dan waktu lokal yang valid.");
    }
    if (steps.some(step => !step.title.trim())) return setError("Isi atau hapus subtugas kosong.");
    const timestamp = task && format(task.deadline, datePattern) === deadline ? task.deadline : +due;
    onSave({
      id, title: title.trim(), category: group,
      done: task?.done ?? false, deadline: timestamp,
      snoozedUntil: task?.deadline === timestamp ? task.snoozedUntil : undefined,
      subtasks: withDraft().map(step => ({ ...step, title: step.title.trim() })),
    });
  }

  return (
    <Dialog title={task ? "Edit tugas" : "Tambah tugas"} onClose={onClose}>
      <form className="task-form" onSubmit={submit} aria-busy={saving}>
        <label>Judul tugas
          <input data-initial-focus required maxLength={160} value={title} readOnly={saving}
            placeholder="Apa yang perlu dikerjakan?" onChange={event => setTitle(event.target.value)} />
        </label>
        <div className="form-pair">
          <label>Kategori
            <select value={group} disabled={saving} onChange={event => setGroup(event.target.value as Category)}>
              {categories.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label>Tenggat
            <input type="datetime-local" required readOnly={saving} min="0001-01-01T00:00" max="9999-12-31T23:59"
              value={deadline} onChange={event => setDeadline(event.target.value)} />
          </label>
        </div>
        <fieldset disabled={saving}>
          <legend>Subtugas</legend>
          {steps.map((step, index) => (
            <div key={step.id} className="step-edit">
              <input aria-label={`Subtugas ${index + 1}`} maxLength={160} value={step.title}
                onChange={event => setSteps(steps.map(item => item === step
                  ? { ...item, title: event.target.value } : item))} />
              <button type="button" aria-label={`Hapus subtugas ${index + 1}`} className="icon-button"
                onClick={() => setSteps(steps.filter(item => item !== step))}><X /></button>
            </div>
          ))}
          <div className="step-edit">
            <input aria-label="Subtugas baru" maxLength={160} value={draft} placeholder="Tambah subtugas"
              onChange={event => setDraft(event.target.value)} onKeyDown={event => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  addStep();
                }
              }} />
            <button type="button" aria-label="Tambah subtugas" className="icon-button"
              onClick={addStep} disabled={!draft.trim()}><Plus /></button>
          </div>
        </fieldset>
        {error && <p role="alert" className="danger">{error}</p>}
        {storageNotice}
        <footer className="dialog-actions">
          <button type="button" className="secondary" disabled={saving} onClick={onClose}>Batal</button>
          <button type="submit" className="primary" disabled={saving}>{saving ? "Menyimpan…" : "Simpan tugas"}</button>
        </footer>
      </form>
    </Dialog>
  );
}

interface DetailProps {
  blocked: boolean;
  task: Task;
  storageNotice?: ReactNode;
  now: Date;
  actions: TaskActions;
  onUpdate: (task: Task) => void;
  onClose: () => void;
}

export function TaskDetails({ task, now, actions, onUpdate, onClose, storageNotice, blocked }: DetailProps) {
  return (
    <Dialog title="Detail tugas" onClose={onClose}>
      <div className="detail">
        <p className="meta">{task.category} · {dateText(task.deadline, "EEEE, d MMMM yyyy, HH:mm")}</p>
        <h3>{task.title}</h3>
        {task.done ? <p>Selesai</p> : (
          <p data-tone={urgency(task.deadline, now)}>{countdown(task.deadline, now)}</p>
        )}
        {task.snoozedUntil && !task.done && (
          <p className="meta">Pengingat demo · {dateText(task.snoozedUntil, "d MMM yyyy, HH:mm")}</p>
        )}
        <Progress task={task} />
        {task.subtasks.map(step => (
          <label key={step.id} className="checklist-item">
            <input type="checkbox" checked={step.done} disabled={blocked}
              onChange={() => onUpdate({
                ...task,
                subtasks: task.subtasks.map(item => item === step ? { ...item, done: !item.done } : item),
              })} />
            {step.title}
          </label>
        ))}
        {storageNotice}
        <footer className="dialog-actions">
          <button aria-label="Hapus tugas" disabled={blocked} className="icon-button danger mr-auto"
            onClick={() => actions.remove(task)}><Trash2 /></button>
          <button className="secondary" disabled={blocked} onClick={() => actions.edit(task)}><Pencil />Edit</button>
          <button className="primary" disabled={blocked} onClick={() => actions.toggle(task)}>
            {task.done ? "Buka kembali" : "Selesaikan"}
          </button>
        </footer>
      </div>
    </Dialog>
  );
}
