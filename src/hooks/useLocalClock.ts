import { useEffect, useState } from "react";
import { startOfMinute } from "date-fns";

function localMinute() {
  const now = new Date();
  return { time: startOfMinute(now), offset: now.getTimezoneOffset() };
}

// One clock for local dates, urgency, countdowns and banner transitions.
export function useLocalClock() {
  const [clock, setClock] = useState(localMinute);
  useEffect(() => {
    let timer: number | undefined;
    function sync() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const next = localMinute();
      setClock(previous => +previous.time === +next.time && previous.offset === next.offset
        ? previous : next);
      timer = window.setTimeout(sync, 60_000 - Date.now() % 60_000);
    }
    sync();
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", sync);
    document.addEventListener("resume", sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
      document.removeEventListener("visibilitychange", sync);
      document.removeEventListener("resume", sync);
    };
  }, []);
  return clock.time;
}
