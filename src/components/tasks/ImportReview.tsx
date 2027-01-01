import type { Resolution, Review } from "../../services/taskRepository";

interface Props {
  review: Review;
  saving: boolean;
  confirm: (resolution: Resolution) => void;
  cancel: () => void;
  recover: () => void;
}

export function ImportReview({ review, saving, confirm, cancel, recover }: Props) {
  const { counts, preview } = review;
  const legacy = review.source.kind === "legacy";
  const conflicts = counts.conflicts + counts.deleted;
  const duplicates = counts.duplicateTasks + counts.duplicateSteps;
  return (
    <section className="settings mb-6" aria-label="Tinjau impor">
      <h2>{legacy ? "Periksa data lama" : "Tinjau impor"}</h2>
      <p role="status">
        {counts.malformed ? "Format JSON tidak dikenali. " : ""}
        {counts.new} baru, {counts.identical} identik, {counts.conflicts} konflik, {counts.deleted} pernah dihapus,
        {" "}{counts.invalid} tidak valid.
        {duplicates > 0 && ` Ada ${counts.duplicateTasks} ID tugas dan ${counts.duplicateSteps} ID subtugas ganda. Salinan mendapat ID baru.`}
      </p>
      <p className="meta">Data asli dicadangkan sebelum impor. Data identik dan tidak valid dilewati.
        Tugas yang sudah ada tetap utuh. Penyimpanan tugas dijeda selama peninjauan.</p>
      {counts.invalid > 0 && <p className="meta">Periksa judul, kategori, ID dan waktu pada salinan data asli.
        Kategori yang dikenali adalah Kuliah, Proyek dan Pribadi.</p>}
      {preview.length > 0 && (
        <details className="my-3">
          <summary className="cursor-pointer">Lihat tugas yang dapat dibaca ({preview.length})</summary>
          <ul className="meta wrap-anywhere">
            {preview.map(task => <li key={task.id}>{task.title} · {task.category}</li>)}
          </ul>
        </details>
      )}
      <fieldset disabled={saving} className="mt-4 flex flex-wrap items-center gap-3">
        {!review.stale && !counts.malformed && (counts.new > 0 || !counts.invalid) && (
          <button className="primary whitespace-normal" onClick={() => confirm("skip")}>
            {conflicts ? "Lewati konflik dan tugas terhapus" : "Cadangkan dan impor"}
          </button>
        )}
        {!review.stale && conflicts > 0 && (
          <button className="secondary whitespace-normal" onClick={() => confirm("copy")}>
            Impor baru dan salin {conflicts} tugas konflik atau terhapus dengan ID baru
          </button>
        )}
        {legacy && !review.stale && (
          <button className="secondary" onClick={() => confirm("ignore")}>Cadangkan tanpa impor</button>
        )}
        {(legacy || review.stale) && (
          <button className={review.stale ? "primary" : "link"} onClick={recover}>
            {review.stale ? "Tinjau ulang" : "Baca ulang"}
          </button>
        )}
        {!legacy && <button className="secondary" onClick={cancel}>Batal</button>}
      </fieldset>
    </section>
  );
}
