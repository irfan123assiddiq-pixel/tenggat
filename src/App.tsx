import { useCallback, useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";
import { Sidebar, type Page } from "./components/layout/Sidebar";
import { Header } from "./components/layout/Header";
import { Settings } from "./components/layout/Settings";
import { TaskViews } from "./components/dashboard/TaskViews";
import { Search } from "./components/tasks/Search";
import { TaskDetails, TaskEditor } from "./components/tasks/TaskDialogs";
import type { TaskActions } from "./components/tasks/TaskList";
import { Toast } from "./components/ui/Toast";
import { useLocalClock } from "./hooks/useLocalClock";
import { useDemoTasks } from "./hooks/useDemoTasks";
import { readPreference, savePreference } from "./lib/demoStore";
import { categories } from "./lib/tasks";

type Overlay = { kind: "search" | "create" } | { kind: "edit" | "details"; id: string };

export default function App() {
  const now = useLocalClock();
  const data = useDemoTasks();
  const [page, setPage] = useState<Page>("Ringkasan");
  const [selected, setSelected] = useState<Date | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [collapsed, setCollapsed] = useState(() => readPreference("collapsed"));
  const [reduced, setReduced] = useState(() => readPreference("reducedMotion"));
  const systemReduced = useReducedMotion();
  const { setFeedback } = data;

  const navigate = useCallback((next: Page) => {
    setPage(next);
    setSelected(null);
    window.scrollTo(0, 0);
  }, []);

  const onCollapse = useCallback(() => {
    setCollapsed(!collapsed);
    if (!savePreference("collapsed", !collapsed)) setFeedback({ message: "Preferensi gagal disimpan." });
  }, [collapsed, setFeedback]);

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOverlay(current => current ?? { kind: "search" });
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  const create = () => setOverlay({ kind: "create" });
  const close = () => setOverlay(null);
  const actions: TaskActions = {
    details: task => setOverlay({ kind: "details", id: task.id }),
    edit: task => setOverlay({ kind: "edit", id: task.id }),
    remove: task => { if (data.remove(task)) close(); },
    toggle: task => { if (data.toggle(task)) close(); },
    snooze: data.snooze,
  };
  const current = overlay && "id" in overlay ? data.tasks.find(task => task.id === overlay.id) : undefined;
  const reduceMotion = reduced || !!systemReduced;
  const storageNotice = data.error && (
    <div role="alert" className="mb-4 flex flex-wrap items-center gap-3">
      <p className="danger">{data.error}</p>
      {data.recovery === "backup" && (
        <button type="button" className="secondary" onClick={data.recover}>
          {data.tasks.length ? `Cadangkan dan pulihkan ${data.tasks.length} tugas` : "Cadangkan dan buat daftar kosong"}
        </button>
      )}
      {data.recovery === "reload" && (
        <button type="button" className="secondary" onClick={() => {
          if (overlay?.kind !== "create") close();
          data.recover();
        }}>
          Muat ulang tugas
        </button>
      )}
    </div>
  );

  return (
    <div className="app" data-reduced={reduceMotion}>
      <Sidebar page={page} collapsed={collapsed} onCollapse={onCollapse} navigate={navigate}
        reduced={reduceMotion} />
      <main>
        <Header page={page} now={now} active={data.active} search={() => setOverlay({ kind: "search" })}
          create={create} details={actions.details} />
        {storageNotice}
        <div className="page" key={page}>
          {page === "Pengaturan" ? (
            <Settings reduced={reduced} onToggle={() => {
              setReduced(!reduced);
              if (!savePreference("reducedMotion", !reduced)) setFeedback({ message: "Preferensi gagal disimpan." });
            }} />
          ) : (
            <TaskViews page={page} now={now} tasks={data.tasks} active={data.active} actions={actions}
              create={create} selected={selected} select={setSelected} showAll={() => navigate("Semua Tugas")} />
          )}
        </div>
      </main>
      {overlay?.kind === "search" && <Search tasks={data.tasks} details={actions.details}
        create={create} onClose={close} />}
      {overlay?.kind === "details" && current && <TaskDetails task={current} now={now}
        actions={actions} onUpdate={data.update} onClose={close} storageNotice={storageNotice} />}
      {(overlay?.kind === "create" || overlay?.kind === "edit") && (
        <TaskEditor task={current} category={categories.find(name => name === page)}
          date={selected} onClose={close} storageNotice={storageNotice} onSave={task => {
            if (!data.update(task)) return;
            setFeedback({ message: current ? "Perubahan disimpan." : "Tugas ditambahkan." });
            close();
          }} />
      )}
      <Toast feedback={data.feedback} dismiss={data.dismiss} />
    </div>
  );
}
