use crate::{
    database::now,
    error::{AppError, Result},
};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::Path,
};
use uuid::Uuid;

pub fn write(dir: &Path, prefix: &str, raw: &str) -> Result<String> {
    let name = format!("{}-{}-{}.json", prefix, now()?, Uuid::new_v4());
    let path = dir.join(&name);
    fs::create_dir_all(dir).map_err(|_| AppError::BACKUP)?;
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&path)
        .map_err(|_| AppError::BACKUP)?;
    file.write_all(raw.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|_| AppError::BACKUP)?;
    drop(file);
    if fs::read(&path).map_err(|_| AppError::BACKUP)? != raw.as_bytes() {
        return Err(AppError::BACKUP);
    }
    Ok(name)
}
