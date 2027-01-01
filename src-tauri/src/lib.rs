mod backup;
mod commands;
mod database;
mod error;
mod models;
mod repository;
mod tasks;
mod transfer;

pub use database::Database;
pub use error::AppError;
pub use models::{Category, Step, Task};
pub use tasks::{Change, Saved};
pub use transfer::{Confirmation, Counts, Export, Resolution, Response, Source, Status};

#[cfg(test)]
mod tests;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(commands::Store::default())
        .invoke_handler(tauri::generate_handler![
            commands::initialize_database,
            commands::change_task,
            commands::transfer_tasks,
            commands::export_tasks
        ])
        .run(tauri::generate_context!());
    if result.is_err() {
        eprintln!("Tenggat gagal dimulai. Periksa instalasi aplikasi.");
    }
}
