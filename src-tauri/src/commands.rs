use crate::{
    database::Database,
    error::{AppError, Result},
    tasks::{Change, Saved},
    transfer::{Confirmation, Export, Response, Source, Status},
};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{Manager, Runtime, State, WebviewWindow};

#[derive(Default)]
pub struct Store(Arc<Mutex<Option<Database>>>);

const DEVELOPMENT: bool = cfg!(debug_assertions) || tauri::is_dev();

fn data_dir<R: Runtime>(window: &WebviewWindow<R>) -> Result<PathBuf> {
    let mut dir = window
        .path()
        .app_local_data_dir()
        .map_err(|_| AppError::STORAGE)?;
    if DEVELOPMENT {
        dir.push("development");
    }
    Ok(dir)
}

async fn run<R: Runtime, T: Send + 'static>(
    window: WebviewWindow<R>,
    store: State<'_, Store>,
    work: impl FnOnce(&mut Database) -> Result<T> + Send + 'static,
) -> Result<T> {
    if window.label() != "main" {
        return Err(AppError::INVALID);
    }
    let state = Arc::clone(&store.0);
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = state.lock().map_err(|_| AppError::STORAGE)?;
        if guard.is_none() {
            let dir = data_dir(&window)?;
            let url = window.url().map_err(|_| AppError::STORAGE)?;
            let host = url.host_str().ok_or(AppError::INVALID)?;
            let source = format!(
                "legacy:{}:{}://{}:{}",
                if DEVELOPMENT { "dev" } else { "release" },
                url.scheme(),
                host,
                url.port_or_known_default().unwrap_or_default()
            );
            *guard = Some(Database::open(&dir, source)?);
        }
        work(guard.as_mut().ok_or(AppError::STORAGE)?)
    })
    .await
    .map_err(|_| AppError::STORAGE)?
}

#[tauri::command]
pub async fn initialize_database<R: Runtime>(
    window: WebviewWindow<R>,
    store: State<'_, Store>,
) -> Result<Status> {
    run(window, store, Database::status).await
}

#[tauri::command]
pub async fn change_task<R: Runtime>(
    window: WebviewWindow<R>,
    store: State<'_, Store>,
    change: Change,
) -> Result<Saved> {
    run(window, store, move |db| db.change(change)).await
}

#[tauri::command]
pub async fn transfer_tasks<R: Runtime>(
    window: WebviewWindow<R>,
    store: State<'_, Store>,
    source: Source,
    confirmation: Option<Confirmation>,
) -> Result<Response> {
    run(window, store, move |db| db.transfer(source, confirmation)).await
}

#[tauri::command]
pub async fn export_tasks<R: Runtime>(
    window: WebviewWindow<R>,
    store: State<'_, Store>,
    request: Export,
) -> Result<String> {
    // Legacy recovery must still work when SQLite itself cannot be opened.
    if let Export::Legacy { raw } = request {
        if window.label() != "main" {
            return Err(AppError::INVALID);
        }
        return tauri::async_runtime::spawn_blocking(move || {
            let folder = data_dir(&window)?.join("backups");
            let name = crate::backup::write(&folder, "legacy-tasks", &raw)?;
            Ok(folder.join(name).to_string_lossy().into_owned())
        })
        .await
        .map_err(|_| AppError::STORAGE)?;
    }
    run(window, store, move |db| {
        let name = db.export(request)?;
        Ok(db.backups.join(name).to_string_lossy().into_owned())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use tauri::{
        ipc::CallbackFn,
        test::{INVOKE_KEY, get_ipc_response, mock_builder, mock_context, noop_assets},
        webview::InvokeRequest,
    };

    #[test]
    fn ipc_routes_legacy_import_and_versioned_edits_to_a_temporary_database() {
        let dir = tempfile::tempdir().unwrap();
        let database = Database::open(dir.path(), "legacy:mock".into()).unwrap();
        let store = Store(Arc::new(Mutex::new(Some(database))));
        let app = mock_builder()
            .manage(store)
            .invoke_handler(tauri::generate_handler![
                initialize_database,
                transfer_tasks,
                change_task,
                export_tasks
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .data_directory(dir.path().join("webview"))
            .build()
            .unwrap();
        let invoke = |name: &str, args: Value| {
            get_ipc_response(
                &window,
                InvokeRequest {
                    cmd: name.to_string(),
                    callback: CallbackFn(0),
                    error: CallbackFn(1),
                    url: "http://tauri.localhost".parse().unwrap(),
                    body: args.into(),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.to_string(),
                },
            )
            .map(|response| response.deserialize::<Value>().unwrap())
        };
        assert_eq!(
            invoke("initialize_database", json!({})).unwrap(),
            json!({"tasks":[],"migrated":false})
        );
        let mut task = json!({"id":"a","title":"IPC","deadline":1000,"snoozedUntil":2000,
            "category":"Proyek","done":false,"subtasks":[]});
        let response = invoke(
            "transfer_tasks",
            json!({"source":{"kind":"legacy","raw":json!([task]).to_string()},"confirmation":null}),
        )
        .unwrap();
        assert_eq!(response["kind"], "ready");
        assert_eq!(response["state"]["tasks"][0]["task"], task);
        task["done"] = json!(true);
        let change = json!({"change":{"kind":"update","task":task,"revision":1}});
        assert_eq!(
            invoke("change_task", change.clone()).unwrap(),
            json!({"task":task,"revision":2})
        );
        assert_eq!(
            invoke("change_task", change).unwrap_err()["code"],
            "conflict"
        );
        let file = invoke("export_tasks", json!({"request":{"kind":"current"}})).unwrap();
        assert!(
            std::path::Path::new(file.as_str().unwrap()).starts_with(dir.path().join("backups"))
        );
    }
}
