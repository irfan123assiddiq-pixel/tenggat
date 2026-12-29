import { useEffect, useState, type ReactNode } from "react";
import { phase } from "./phase";
import morning from "./morning.webp";
import day from "./day.webp";
import evening from "./evening.webp";
import night from "./night.webp";

const images = { morning, day, evening, night };
type Period = keyof typeof images;

export function MountainBanner({ now, children }: { now: Date; children: ReactNode }) {
  const period = phase(now);
  const [background, setBackground] = useState<Period>(period);
  const [overlay, setOverlay] = useState<Period>();

  useEffect(() => {
    if (background === period) return;
    const image = new Image();
    image.onload = () => setOverlay(period);
    image.src = images[period];
    return () => { image.onload = null; };
  }, [period, background]);

  return (
    <section className="mountain" data-period={period} aria-label="Tenggat terdekat"
      style={{ backgroundImage: `url(${images[background]})` }}>
      {overlay && overlay === period && (
        <div key={overlay} className="mountain-layer" aria-hidden="true"
          style={{ backgroundImage: `url(${images[overlay]})` }}
          onAnimationEnd={() => {
            setBackground(overlay);
            setOverlay(undefined);
          }} />
      )}
      <div className="mountain-copy">{children}</div>
    </section>
  );
}
