interface SettingsProps {
  reduced: boolean;
  onToggle: () => void;
}

export function Settings({ reduced, onToggle }: SettingsProps) {
  return (
    <section className="settings">
      <h2>Tampilan</h2>
      <label className="flex items-center justify-between gap-6">
        <span>Kurangi animasi
          <span className="meta block">Preferensi pengurangan gerakan dari sistem selalu diikuti.</span>
        </span>
        <input type="checkbox" role="switch" checked={reduced} onChange={onToggle} />
      </label>
      <h2>Data dan pengingat</h2>
      <p>Tugas demo tersimpan di perangkat ini. Pengingat dan penundaan hanya disimulasikan
        di dalam aplikasi. Tenggat tugas tetap sama saat pengingat ditunda.</p>
    </section>
  );
}
