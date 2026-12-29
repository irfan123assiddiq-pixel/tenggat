use crate::error::{AppError, Result};
use rusqlite::{Connection, TransactionBehavior, params};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

pub struct Database {
    pub(crate) conn: Connection,
    pub(crate) backups: PathBuf,
    pub(crate) source: String,
}

pub fn now() -> Result<i64> {
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| AppError::INVALID)?;
    i64::try_from(elapsed.as_millis()).map_err(|_| AppError::INVALID)
}

impl Database {
    pub fn open(dir: &Path, source: String) -> Result<Self> {
        fs::create_dir_all(dir).map_err(|_| AppError::STORAGE)?;
        let path = dir.join("tenggat.db");
        // SQLite would otherwise initialize a truncated file as a new database.
        match fs::metadata(&path) {
            Ok(info) if !info.is_file() || info.len() == 0 => return Err(AppError::CORRUPT),
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                return Err(AppError::STORAGE);
            }
            _ => {}
        }
        let mut conn = Connection::open(path)?;
        conn.busy_timeout(Duration::from_secs(3))?;
        conn.pragma_update(None, "foreign_keys", true)?;
        let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if !(0..=1).contains(&version) {
            return Err(AppError::VERSION);
        }
        let check: String = conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0))?;
        if check != "ok" {
            return Err(AppError::CORRUPT);
        }
        let mode: String = conn.query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0))?;
        if mode != "wal" {
            return Err(AppError::STORAGE);
        }
        conn.pragma_update(None, "synchronous", "FULL")?;
        migrate(&mut conn)?;
        Ok(Self {
            conn,
            backups: dir.join("backups"),
            source,
        })
    }
}

fn migrate(conn: &mut Connection) -> Result<()> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: i64 = tx.pragma_query_value(None, "user_version", |r| r.get(0))?;
    match version {
        0 => {
            let occupied: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table')",
                [],
                |r| r.get(0),
            )?;
            if occupied {
                return Err(AppError::CORRUPT);
            }
            tx.execute_batch(include_str!("../migrations/001_initial.sql"))?;
            tx.pragma_update(None, "user_version", 1)?;
        }
        1 => {}
        _ => return Err(AppError::VERSION),
    }
    let time = now()?;
    for (pos, (id, name, color)) in [
        ("kuliah", "Kuliah", "#818CF8"),
        ("proyek", "Proyek", "#F5C568"),
        ("pribadi", "Pribadi", "#8BD991"),
    ]
    .iter()
    .enumerate()
    {
        tx.execute(
            "INSERT INTO categories(id,name,color,position,created_at,updated_at)
          VALUES(?1,?2,?3,?4,?5,?5) ON CONFLICT(id) DO NOTHING",
            params![id, name, color, pos as i64, time],
        )?;
    }
    if tx.prepare("PRAGMA foreign_key_check")?.exists([])? {
        return Err(AppError::CORRUPT);
    }
    tx.commit()?;
    Ok(())
}
