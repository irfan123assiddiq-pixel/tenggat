import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

interface DialogProps {
  title: string;
  children: ReactNode;
  onClose: () => void;
}

export function Dialog({ title, children, onClose }: DialogProps) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const previous = document.activeElement;
    element.showModal();
    element.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={event => {
      event.preventDefault();
      onClose();
    }} onClick={event => {
      if (event.target === event.currentTarget) onClose();
    }} onKeyDown={event => {
      if (event.key !== "Tab") return;
      const items = event.currentTarget.querySelectorAll<HTMLElement>(
        "button:enabled, input:enabled, select:enabled, textarea:enabled, [tabindex='0']",
      );
      const first = items[0];
      const last = items[items.length - 1];
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }}>
      <div className="dialog-body">
        <header className="flex items-center justify-between gap-4">
          <h2 id={id}>{title}</h2>
          <button className="icon-button" type="button" aria-label="Tutup" onClick={onClose}><X /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
