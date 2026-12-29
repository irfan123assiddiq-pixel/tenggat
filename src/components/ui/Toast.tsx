import { useEffect, useState } from "react";
import { X } from "lucide-react";

export interface Feedback {
  message: string;
  undo?: () => void;
}

interface ToastProps {
  feedback: Feedback | null;
  dismiss: () => void;
}

export function Toast({ feedback, dismiss }: ToastProps) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (!feedback || paused) return;
    const timer = window.setTimeout(dismiss, feedback.undo ? 8000 : 3500);
    return () => window.clearTimeout(timer);
  }, [feedback, paused, dismiss]);

  return (
    <div aria-live="polite" className="toast-region">
      {feedback && (
        <div className="toast" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
          {feedback.message}
          {feedback.undo && <button className="link" onClick={feedback.undo}>Urungkan</button>}
          <button className="icon-button" aria-label="Tutup pesan" onClick={() => {
            setPaused(false);
            dismiss();
          }}><X /></button>
        </div>
      )}
    </div>
  );
}
