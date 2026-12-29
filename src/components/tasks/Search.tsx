import { useState } from "react";
import { Plus } from "lucide-react";
import { dateText, type Task } from "../../lib/tasks";
import { Dialog } from "../ui/Dialog";

interface SearchProps {
  tasks: Task[];
  details: (task: Task) => void;
  create: () => void;
  onClose: () => void;
}

export function Search({ tasks, details, create, onClose }: SearchProps) {
  const [query, setQuery] = useState("");
  const term = query.toLowerCase().trim();
  const results = tasks.filter(task =>
    [task.title, task.category, ...task.subtasks.map(step => step.title)]
      .some(text => text.toLowerCase().includes(term)),
  );

  return (
    <Dialog title="Cari tugas" onClose={onClose}>
      <div className="search" onKeyDown={event => {
        if (event.nativeEvent.isComposing || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
        event.preventDefault();
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input, button"));
        const index = items.findIndex(item => item === event.target);
        const step = event.key === "ArrowDown" ? 1 : -1;
        items[(index + items.length + step) % items.length]?.focus();
      }}>
        <input data-initial-focus aria-label="Kata kunci" placeholder="Cari judul, kategori, atau subtugas"
          value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && results.length) {
              event.preventDefault();
              details(results[0]);
            }
          }} />
        <div className="search-results">
          {!results.length && <p className="empty">Tidak ada tugas yang cocok.</p>}
          {results.map(task => (
            <button className="result" key={task.id} onClick={() => details(task)}>
              <span>{task.title}</span>
              <span className="meta">
                {task.category} · {dateText(task.deadline, "d MMM yyyy, HH:mm")}{task.done && " · Selesai"}
              </span>
            </button>
          ))}
        </div>
        <button className="link" onClick={create}><Plus /> Tambah tugas</button>
      </div>
    </Dialog>
  );
}
