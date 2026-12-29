use rusqlite::Connection;
use serde_json::{Value, json};
use std::fs;
use tempfile::TempDir;
use tenggat_lib::{
    AppError, Change, Confirmation, Counts, Database, Export, Resolution, Response, Source, Task,
};

fn task(id: &str) -> Value {
    json!({"id":id,"title":"  Rapat • jadwal  ","category":"Pribadi","deadline":1_912_345_678_901_i64,
    "snoozedUntil":1_900_111_999_123_i64,"done":true,"subtasks":[
        {"id":"z","title":"Step B","done":true},{"id":"a","title":"Step A","done":false}
    ]})
}

fn fixture() -> (TempDir, Database) {
    let dir = tempfile::tempdir().unwrap();
    let db = Database::open(dir.path(), "legacy:dev".into()).unwrap();
    (dir, db)
}
fn legacy(raw: &str) -> Source {
    Source::Legacy { raw: raw.into() }
}
fn file(raw: &str) -> Source {
    Source::File { raw: raw.into() }
}
fn probe(dir: &TempDir) -> Connection {
    Connection::open(dir.path().join("tenggat.db")).unwrap()
}
fn backups(dir: &TempDir) -> Vec<String> {
    fs::read_dir(dir.path().join("backups"))
        .unwrap()
        .map(|e| fs::read_to_string(e.unwrap().path()).unwrap())
        .collect()
}
fn review(db: &mut Database, source: Source) -> (Counts, Vec<Task>) {
    let Response::Review { counts, preview } = db.transfer(source, None).unwrap() else {
        panic!("expected review")
    };
    (counts, preview)
}
fn apply(db: &mut Database, source: Source, counts: Counts, resolution: Resolution) {
    assert!(matches!(
        db.transfer(source, Some(Confirmation { counts, resolution }))
            .unwrap(),
        Response::Ready { .. }
    ));
}

#[test]
fn exact_legacy_roundtrip_backup_and_marker() {
    let (dir, mut db) = fixture();
    let raw = format!(
        "  {}\r\n",
        serde_json::to_string_pretty(&json!([task("x"), task("y")])).unwrap()
    );
    let Response::Ready { state } = db.transfer(legacy(&raw), None).unwrap() else {
        panic!()
    };
    assert!(state.migrated);
    assert_eq!(state.tasks.len(), 2);
    for (i, id) in ["x", "y"].iter().enumerate() {
        assert_eq!(
            serde_json::to_value(&state.tasks[i].task).unwrap(),
            task(id)
        );
    }
    assert_eq!(
        probe(&dir)
            .query_row(
                "SELECT COUNT(*) FROM tasks WHERE completed=1 AND completed_at IS NULL",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
        2
    );
    assert_eq!(backups(&dir), [raw]);
}

#[test]
fn empty_is_migrated_and_missing_or_unavailable_is_not() {
    let (dir, mut db) = fixture();
    db.transfer(Source::Missing, None).unwrap();
    assert!(!db.status().unwrap().migrated);
    assert_eq!(
        db.transfer(Source::Unavailable, None).unwrap_err(),
        AppError::UNAVAILABLE
    );
    assert!(!db.status().unwrap().migrated);
    assert!(!dir.path().join("backups").exists());
    db.transfer(legacy(" [] "), None).unwrap();
    let state = db.status().unwrap();
    assert!(state.migrated && state.tasks.is_empty());
    assert_eq!(backups(&dir), [" [] "]);
    db.transfer(legacy(&json!([task("x")]).to_string()), None)
        .unwrap();
    assert!(db.status().unwrap().tasks.is_empty());
}

#[test]
fn repeated_and_cross_origin_imports_cannot_resurrect_deleted_records() {
    let (dir, mut db) = fixture();
    let raw = json!([task("x")]).to_string();
    db.transfer(legacy(&raw), None).unwrap();
    db.transfer(legacy(&raw), None).unwrap();
    db.change(Change::Delete {
        id: "x".into(),
        revision: 1,
    })
    .unwrap();
    drop(db);
    let mut db = Database::open(dir.path(), "legacy:dev".into()).unwrap();
    db.transfer(legacy(&raw), None).unwrap();
    assert!(db.status().unwrap().tasks.is_empty());
    assert_eq!(backups(&dir).len(), 1);
    let mut other = Database::open(dir.path(), "legacy:release".into()).unwrap();
    assert!(!other.status().unwrap().migrated);
    let (counts, _) = review(&mut other, legacy(&raw));
    assert_eq!(counts.deleted, 1);
    apply(&mut other, legacy(&raw), counts, Resolution::Skip);
    assert!(other.status().unwrap().tasks.is_empty());
    let (counts, _) = review(&mut other, file(&raw));
    apply(&mut other, file(&raw), counts, Resolution::Copy);
    assert_ne!(other.status().unwrap().tasks[0].task.id, "x");
}

#[test]
fn malformed_source_requires_explicit_skip_and_exact_backup() {
    let (dir, mut db) = fixture();
    for raw in ["not json", "{}", "null", ""] {
        assert!(review(&mut db, legacy(raw)).0.malformed);
        assert!(!db.status().unwrap().migrated);
    }
    assert!(!dir.path().join("backups").exists());
    let (counts, _) = review(&mut db, legacy("{"));
    apply(&mut db, legacy("{"), counts, Resolution::Ignore);
    assert_eq!(backups(&dir), ["{"]);
    assert!(db.status().unwrap().tasks.is_empty());
    assert!(
        probe(&dir)
            .query_row("SELECT value FROM app_metadata", [], |r| r
                .get::<_, String>(0))
            .unwrap()
            .starts_with("skipped:")
    );
}

#[test]
fn damaged_array_keeps_valid_preview_and_rekeys_only_duplicates_after_consent() {
    let (dir, mut db) = fixture();
    let mut duplicate = task("x");
    duplicate["subtasks"][1]["id"] = json!("z");
    let mut unknown = task("unknown");
    unknown["category"] = json!("Unknown");
    let raw = json!([task("x"),duplicate,unknown,null,{"title":"partial"}]).to_string();
    let (counts, preview) = review(&mut db, legacy(&raw));
    assert_eq!(
        (
            counts.new,
            counts.invalid,
            counts.duplicate_tasks,
            counts.duplicate_steps
        ),
        (2, 3, 1, 1)
    );
    assert_eq!(preview[0].id, "x");
    assert_ne!(preview[0].id, preview[1].id);
    assert!(!db.status().unwrap().migrated);
    assert!(db.status().unwrap().tasks.is_empty());
    assert!(!dir.path().join("backups").exists());
    apply(&mut db, legacy(&raw), counts, Resolution::Skip);
    let saved = db.status().unwrap();
    assert_eq!(saved.tasks.len(), 2);
    assert_ne!(saved.tasks[0].task.id, saved.tasks[1].task.id);
    assert!(
        saved
            .tasks
            .iter()
            .all(|s| s.task.subtasks[0].id != s.task.subtasks[1].id)
    );
    assert_eq!(backups(&dir), [raw]);
}

#[test]
fn existing_database_and_conflicts_require_review_and_never_overwrite() {
    let (_dir, mut db) = fixture();
    let original: Task = serde_json::from_value(task("x")).unwrap();
    db.change(Change::Create {
        task: original.clone(),
    })
    .unwrap();
    let mut different = task("x");
    different["title"] = json!("Alternative");
    let raw = json!([different, task("y")]).to_string();
    let (counts, _) = review(&mut db, legacy(&raw));
    assert_eq!((counts.conflicts, counts.new), (1, 1));
    assert!(!db.status().unwrap().migrated);
    apply(&mut db, legacy(&raw), counts, Resolution::Skip);
    let (counts, _) = review(&mut db, file(&raw));
    assert_eq!((counts.conflicts, counts.identical), (1, 1));
    assert_eq!(db.status().unwrap().tasks.len(), 2);
    apply(&mut db, file(&raw), counts, Resolution::Copy);
    let rows = db.status().unwrap().tasks;
    assert_eq!(rows.len(), 3);
    assert!(rows.iter().any(|r| r.task == original));
    assert!(
        rows.iter()
            .any(|r| r.task.id != "x" && r.task.title == "Alternative")
    );
}

#[test]
fn stale_review_rejected_without_changes() {
    let (dir, mut db) = fixture();
    let raw = json!([task("x")]).to_string();
    let (counts, _) = review(&mut db, file(&raw));
    db.change(Change::Create {
        task: serde_json::from_value(task("x")).unwrap(),
    })
    .unwrap();
    let result = db.transfer(
        file(&raw),
        Some(Confirmation {
            counts,
            resolution: Resolution::Copy,
        }),
    );
    assert_eq!(result.unwrap_err(), AppError::CONFLICT);
    assert_eq!(db.status().unwrap().tasks.len(), 1);
    assert!(!dir.path().join("backups").exists());
}

#[test]
fn failed_backup_prevents_import() {
    let (dir, mut db) = fixture();
    fs::write(dir.path().join("backups"), "occupied").unwrap();
    assert_eq!(
        db.transfer(legacy(&json!([task("x")]).to_string()), None)
            .unwrap_err(),
        AppError::BACKUP
    );
    let state = db.status().unwrap();
    assert!(!state.migrated && state.tasks.is_empty());
    assert_eq!(
        fs::read_to_string(dir.path().join("backups")).unwrap(),
        "occupied"
    );
}

#[test]
fn marker_failure_rolls_back_and_restart_retries_without_duplicate_backup_names() {
    let (dir, mut db) = fixture();
    let raw = json!([task("x"), task("y")]).to_string();
    probe(&dir).execute_batch("CREATE TRIGGER interrupt BEFORE INSERT ON app_metadata BEGIN SELECT RAISE(ABORT,'test'); END;").unwrap();
    assert!(db.transfer(legacy(&raw), None).is_err());
    drop(db);
    let mut db = Database::open(dir.path(), "legacy:dev".into()).unwrap();
    let state = db.status().unwrap();
    assert!(!state.migrated && state.tasks.is_empty());
    probe(&dir).execute_batch("DROP TRIGGER interrupt").unwrap();
    db.transfer(legacy(&raw), None).unwrap();
    assert_eq!(db.status().unwrap().tasks.len(), 2);
    assert_eq!(backups(&dir), [raw.clone(), raw]);
}

#[test]
fn field_verification_detects_unexpected_mutation_and_rolls_back() {
    let (dir, mut db) = fixture();
    probe(&dir)
        .execute_batch(
            "CREATE TRIGGER mutate AFTER INSERT ON subtasks
        BEGIN UPDATE subtasks SET title='changed' WHERE task_id=NEW.task_id; END;",
        )
        .unwrap();
    let raw = json!([task("x")]).to_string();
    assert_eq!(
        db.transfer(legacy(&raw), None).unwrap_err(),
        AppError::VERIFY
    );
    let state = db.status().unwrap();
    assert!(!state.migrated && state.tasks.is_empty());
    assert_eq!(backups(&dir), [raw]);
}

#[test]
fn export_and_reviewed_import_preserve_all_active_task_fields() {
    let (dir, mut db) = fixture();
    let raw = json!([task("x")]).to_string();
    db.transfer(legacy(&raw), None).unwrap();
    probe(&dir)
        .execute_batch(
            "UPDATE tasks SET priority='high',description='details';
        INSERT INTO reminders VALUES('r','x',456,'pending',123,234);",
        )
        .unwrap();
    let name = db.export(Export::Legacy { raw: raw.clone() }).unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("backups").join(name)).unwrap(),
        raw
    );
    let name = db.export(Export::Current).unwrap();
    let archive = fs::read_to_string(dir.path().join("backups").join(name)).unwrap();
    let (other_dir, mut other) = fixture();
    let (counts, _) = review(&mut other, file(&archive));
    assert_eq!(counts.new, 1);
    assert!(other.status().unwrap().tasks.is_empty());
    apply(&mut other, file(&archive), counts, Resolution::Skip);
    let name = other.export(Export::Current).unwrap();
    assert_eq!(
        fs::read_to_string(other_dir.path().join("backups").join(name)).unwrap(),
        archive
    );
    assert_eq!(review(&mut other, file(&archive)).0.identical, 1);
}
