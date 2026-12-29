import { Clock3 } from "lucide-react";
import { countdown, urgency, type Task } from "../../lib/tasks";
import { MountainBanner } from "../../tenggat-banner/MountainBanner";

interface HeroProps {
  now: Date;
  task?: Task;
  details: (task: Task) => void;
  create: () => void;
}

export function Hero({ now, task, details, create }: HeroProps) {
  return (
    <MountainBanner now={now}>
      <p className="eyebrow">Tenggat terdekat</p>
      {task ? (
        <>
          <h2><button onClick={() => details(task)}>{task.title}</button></h2>
          <p className="countdown" data-tone={urgency(task.deadline, now)}>
            <Clock3 /> {countdown(task.deadline, now)}
          </p>
        </>
      ) : (
        <>
          <h2>Tak ada tenggat aktif</h2>
          <button className="link" onClick={create}>Tambah tugas baru</button>
        </>
      )}
    </MountainBanner>
  );
}
