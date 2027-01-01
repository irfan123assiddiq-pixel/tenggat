import { Bell, Plus, Search } from "lucide-react";
import { dateText, reminderTime, type Task } from "../../lib/tasks";
import { Popover } from "../ui/Popover";
import type { Page } from "./Sidebar";

interface HeaderProps {
  loading: boolean;
  blocked: boolean;
  page: Page;
  now: Date;
  active: Task[];
  search: () => void;
  create: () => void;
  details: (task: Task) => void;
}

export function Header({ page, now, active, search, create, details, loading, blocked }: HeaderProps) {
  return (
    <header className="page-header">
      <div>
        <h1 tabIndex={-1}>{page}</h1>
        <p>{dateText(now)}</p>
      </div>
      <div className="header-actions" inert={loading}>
        <button type="button" aria-label="Cari tugas" aria-keyshortcuts="Control+k" data-tip="Cari tugas (Ctrl+K)"
          className="icon-button" onClick={search}><Search /></button>
        <Popover icon={<Bell />} label="Pengingat">
          {close => (
            <div className="reminders">
              <h2>Pengingat</h2>
              <p className="meta">Simulasi di aplikasi. Tidak ada notifikasi sistem.</p>
              {!active.length && <p className="empty">Tidak ada pengingat.</p>}
              {[...active].sort((a, b) => reminderTime(a) - reminderTime(b)).map(task => (
                <button key={task.id} className="result" onClick={() => {
                  close();
                  details(task);
                }}>
                  <span>{task.title}</span>
                  <span className="meta">
                    {reminderTime(task) < +now ? "Sudah lewat" : task.snoozedUntil ? "Ditunda" : "Tenggat"}
                    {" · "}{dateText(reminderTime(task), "d MMM yyyy, HH:mm")}
                  </span>
                </button>
              ))}
            </div>
          )}
        </Popover>
        <button type="button" className="primary" disabled={blocked} onClick={create}><Plus /> Tambah tugas</button>
      </div>
    </header>
  );
}
