import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface PopoverProps {
  label: string;
  icon: ReactNode;
  children: (close: () => void) => ReactNode;
}

export function Popover({ label, icon, children }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (!open || !panel.current || !trigger.current) return;
    const bounds = trigger.current.getBoundingClientRect();
    const space = window.innerHeight - bounds.bottom;
    const above = space < panel.current.offsetHeight + 16 && bounds.top > space;
    panel.current.classList.toggle("above", above);
    panel.current.style.maxHeight = `${(above ? bounds.top : space) - 16}px`;
    panel.current.querySelector("button")?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: Event) {
      if (event.target instanceof Node && !panel.current?.contains(event.target)
        && !trigger.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <div className="popover-anchor"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          close();
        }
      }}>
      <button type="button" ref={trigger} className="icon-button" aria-label={label}
        data-tip={open ? undefined : label} aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}>
        {icon}
      </button>
      {open && (
        <div role="group" aria-label={label} id={id} className="popover" ref={panel}>
          {children(close)}
        </div>
      )}
    </div>
  );
}
