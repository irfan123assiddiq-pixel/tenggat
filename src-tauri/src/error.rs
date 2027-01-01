use rusqlite::ErrorCode;
use serde::Serialize;

pub type Result<T> = std::result::Result<T, AppError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct AppError {
    pub code: &'static str,
    pub message: &'static str,
}

impl AppError {
    pub const fn new(code: &'static str, message: &'static str) -> Self {
        Self { code, message }
    }
    pub const INVALID: Self = Self::new(
        "invalid",
        "Data tugas tidak valid. Periksa judul, kategori, waktu dan ID.",
    );
    pub const MISSING: Self =
        Self::new("missing", "Tugas tidak ditemukan. Muat ulang daftar tugas.");
    pub const CONFLICT: Self = Self::new(
        "conflict",
        "Data sudah berubah. Muat ulang dan periksa perubahan sebelum mencoba lagi.",
    );
    pub const STORAGE: Self = Self::new(
        "storage",
        "Penyimpanan tidak tersedia. Periksa izin tulis dan ruang kosong, lalu coba lagi.",
    );
    pub const BACKUP: Self = Self::new(
        "backup",
        "Cadangan gagal dibuat atau diverifikasi. Periksa izin dan ruang penyimpanan. Data asli tetap utuh.",
    );
    pub const CORRUPT: Self = Self::new(
        "corrupt",
        "Basis data tidak dapat diverifikasi. Simpan salinannya dan periksa cadangan sebelum mencoba lagi.",
    );
    pub const VERSION: Self = Self::new(
        "version",
        "Versi basis data tidak didukung. Gunakan Tenggat versi lebih baru.",
    );
    pub const VERIFY: Self = Self::new(
        "verification",
        "Verifikasi impor gagal. Perubahan dibatalkan. Periksa berkas sumber.",
    );
    pub const UNAVAILABLE: Self = Self::new(
        "unavailable",
        "Data lama tidak dapat dibaca. Periksa izin penyimpanan lalu coba lagi.",
    );
}

impl From<rusqlite::Error> for AppError {
    fn from(value: rusqlite::Error) -> Self {
        match value.sqlite_error_code() {
            Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => Self::new(
                "busy",
                "Basis data sedang dipakai. Tutup instance Tenggat lain dan coba lagi.",
            ),
            Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => Self::CORRUPT,
            Some(ErrorCode::ConstraintViolation) => Self::CONFLICT,
            Some(
                ErrorCode::ReadOnly
                | ErrorCode::DiskFull
                | ErrorCode::PermissionDenied
                | ErrorCode::CannotOpen
                | ErrorCode::SystemIoFailure,
            ) => Self::STORAGE,
            _ => Self::new(
                "database",
                "Operasi basis data gagal. Periksa penyimpanan dan coba lagi.",
            ),
        }
    }
}
