interface SettingsProps {
  reduced: boolean;
  onToggle: () => void;
  desktop: boolean;
  saving: boolean;
  locked: boolean;
  exportPath: string;
  exportData: (kind: "legacy" | "current") => void;
  inspect: (file: File) => void;
}

export function Settings({ reduced, onToggle, desktop, saving, locked, exportPath, exportData, inspect }: SettingsProps) {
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
      <p>{desktop ? "Tenggat menggunakan SQLite di perangkat ini." : "Pratinjau browser memakai penyimpanan terpisah."}
        {" "}Pengingat dan penundaan hanya disimulasikan
        di dalam aplikasi. Tenggat tugas tetap sama saat pengingat ditunda.</p>
      {desktop && (
        <>
          <h2>Transfer dan pemulihan</h2>
          <p className="meta">Versi pengembangan dan rilis menyimpan data terpisah. Ekspor data dari
            versi asal, lalu pilih berkas JSON di versi tujuan untuk meninjau isinya.</p>
          <fieldset className="my-4 flex flex-wrap gap-3" disabled={saving}>
            <button className="secondary" disabled={locked} onClick={() => exportData("current")}>Ekspor tugas SQLite (JSON)</button>
            <button className="secondary" onClick={() => exportData("legacy")}>Ekspor data lama</button>
            <label className="meta flex flex-wrap items-center gap-3">Impor JSON
              <input type="file" accept=".json,application/json" disabled={locked} onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) inspect(file);
              }} />
            </label>
          </fieldset>
          {exportPath && <p role="status" className="meta wrap-anywhere">Berkas tersimpan di {exportPath}</p>}
        </>
      )}
    </section>
  );
}
