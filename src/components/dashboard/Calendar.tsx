import { useMemo, useState } from "react";
import {
  addMonths, eachDayOfInterval, endOfMonth, getISODay, isSameDay, isSameMonth, startOfMonth,
} from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { dateText, urgency, type Task } from "../../lib/tasks";

interface CalendarProps {
  now: Date;
  selected: Date | null;
  tasks: Task[];
  onSelect: (date: Date) => void;
}

const weekdays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

export function Calendar({ now, selected, tasks, onSelect }: CalendarProps) {
  const [view, setView] = useState<Date | null>(null);
  const month = startOfMonth(view ?? selected ?? now);
  const days = eachDayOfInterval({ start: month, end: endOfMonth(month) });
  const byDate = useMemo(() => {
    const groups = new Map<string, Task[]>();
    for (const task of tasks) {
      const key = new Date(task.deadline).toDateString();
      const group = groups.get(key);
      if (group) group.push(task);
      else groups.set(key, [task]);
    }
    return groups;
  }, [tasks, now.getTimezoneOffset()]);

  function changeMonth(step: number) {
    setView(addMonths(month, step));
  }

  return (
    <section className="calendar" aria-label="Kalender tugas">
      <header className="section-header">
        <button className="icon-button" aria-label="Bulan sebelumnya" onClick={() => changeMonth(-1)}>
          <ChevronLeft />
        </button>
        <h2 aria-live="polite">{dateText(month, "MMMM yyyy")}</h2>
        <button className="icon-button" aria-label="Bulan berikutnya" onClick={() => changeMonth(1)}>
          <ChevronRight />
        </button>
      </header>
      <div className="weekdays" aria-hidden="true">
        {weekdays.map(day => <span key={day}>{day}</span>)}
      </div>
      <div className="dates" key={+month}>
        {days.map(day => {
          const items = byDate.get(day.toDateString()) ?? [];
          return (
            <button type="button" key={+day} className="date"
              style={day.getDate() === 1 ? { gridColumnStart: getISODay(day) } : undefined}
              aria-label={`${dateText(day)}, ${items.length} tugas`}
              aria-pressed={!!selected && isSameDay(day, selected)}
              aria-current={isSameDay(day, now) ? "date" : undefined}
              onClick={() => onSelect(day)}>
              <span className="date-number">{day.getDate()}</span>
              <span className="indicators" aria-hidden="true">
                {items.slice(0, 3).map(task => (
                  <i key={task.id} data-tone={task.done ? "muted" : urgency(task.deadline, now)} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
      {(!isSameMonth(month, now) || (selected && !isSameDay(selected, now))) && (
        <button className="link today-link" onClick={() => {
          setView(null);
          onSelect(now);
        }}>Kembali ke hari ini</button>
      )}
    </section>
  );
}
