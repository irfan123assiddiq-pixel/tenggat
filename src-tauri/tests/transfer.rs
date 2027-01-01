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
fn review(db: &mut Database, source: Source) -> (Counts, Vec<Task>, String) {
    let Response::Review {
        counts,
        preview,
        token,
    } = db.transfer(source, None).unwrap()
    else {
        panic!("expected review")
    };
    (counts, preview, token)
}
fn apply(db: &mut Database, source: Source, token: String, resolution: Resolution) {
    assert!(matches!(
        db.transfer(source, Some(Confirmation { token, resolution }))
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
    let (counts, _, token) = review(&mut other, legacy(&raw));
    assert_eq!(counts.deleted, 1);
    apply(&mut other, legacy(&raw), token, Resolution::Skip);
    assert!(other.status().unwrap().tasks.is_empty());
    let (_, _, token) = review(&mut other, file(&raw));
    apply(&mut other, file(&raw), token, Resolution::Copy);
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
    let (_, _, token) = review(&mut db, legacy("{"));
    apply(&mut db, legacy("{"), token, Resolution::Ignore);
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
    let (counts, preview, token) = review(&mut db, legacy(&raw));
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
    apply(&mut db, legacy(&raw), token, Resolution::Skip);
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
    let (counts, _, token) = review(&mut db, legacy(&raw));
    assert_eq!((counts.conflicts, counts.new), (1, 1));
    assert!(!db.status().unwrap().migrated);
    apply(&mut db, legacy(&raw), token, Resolution::Skip);
    let (counts, _, token) = review(&mut db, file(&raw));
    assert_eq!((counts.conflicts, counts.identical), (1, 1));
    assert_eq!(db.status().unwrap().tasks.len(), 2);
    apply(&mut db, file(&raw), token, Resolution::Copy);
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
    let (_, _, token) = review(&mut db, file(&raw));
    db.change(Change::Create {
        task: serde_json::from_value(task("x")).unwrap(),
    })
    .unwrap();
    let result = db.transfer(
        file(&raw),
        Some(Confirmation {
            token,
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
    let (counts, _, token) = review(&mut other, file(&archive));
    assert_eq!(counts.new, 1);
    assert!(other.status().unwrap().tasks.is_empty());
    apply(&mut other, file(&archive), token, Resolution::Skip);
    let name = other.export(Export::Current).unwrap();
    assert_eq!(
        fs::read_to_string(other_dir.path().join("backups").join(name)).unwrap(),
        archive
    );
    assert_eq!(review(&mut other, file(&archive)).0.identical, 1);
}

#[test]
fn duplicate_tasks_and_steps_are_stable_across_review_restart_and_reimport() {
    let (dir, mut db) = fixture();
    let mut second = task("a");
    second["subtasks"][1]["id"] = json!("z");
    let raw = format!(" {}\r\n", json!([task("a"), second]));
    let (counts, preview, token) = review(&mut db, file(&raw));
    assert_eq!(
        (counts.new, counts.duplicate_tasks, counts.duplicate_steps),
        (2, 1, 1)
    );
    assert_eq!(
        preview[0],
        serde_json::from_value::<Task>(task("a")).unwrap()
    );
    let repaired = &preview[1];
    assert_ne!(repaired.id, "a");
    assert_eq!(repaired.subtasks[0].id, "z");
    assert_ne!(repaired.subtasks[1].id, "z");
    assert_eq!(repaired.subtasks[0].title, "Step B");
    assert!(repaired.subtasks[0].done);
    assert_eq!(repaired.subtasks[1].title, "Step A");
    assert!(!repaired.subtasks[1].done);
    assert!(!dir.path().join("backups").exists());
    assert_eq!(
        probe(&dir)
            .query_row("SELECT count(*) FROM app_metadata", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        0
    );

    drop(db);
    let mut db = Database::open(dir.path(), "legacy:dev".into()).unwrap();
    assert_eq!(review(&mut db, file(&raw)).1, preview);
    apply(&mut db, file(&raw), token, Resolution::Skip);
    for _ in 0..2 {
        let (counts, tasks, token) = review(&mut db, file(&raw));
        assert_eq!((counts.identical, counts.new, counts.conflicts), (2, 0, 0));
        assert!(tasks.is_empty());
        apply(&mut db, file(&raw), token, Resolution::Skip);
        let saved = db.status().unwrap().tasks;
        assert_eq!(saved.len(), 2);
        assert!(
            preview
                .iter()
                .all(|task| saved.iter().any(|row| &row.task == task))
        );
        drop(db);
        db = Database::open(dir.path(), "legacy:dev".into()).unwrap();
    }
    assert_eq!(backups(&dir), vec![raw; 3]);
}

#[test]
fn deleted_repairs_stay_deleted_unless_copy_is_explicit() {
    let (dir, mut db) = fixture();
    let raw = json!([task("a"), task("a"), task("a")]).to_string();
    let (_, preview, token) = review(&mut db, file(&raw));
    assert_eq!(preview.len(), 3);
    let id = preview[1].id.clone();
    assert_ne!(id, preview[2].id);
    apply(&mut db, file(&raw), token, Resolution::Skip);
    assert_eq!(db.status().unwrap().tasks.len(), 3);
    db.change(Change::Delete {
        id: id.clone(),
        revision: 1,
    })
    .unwrap();
    drop(db);
    let mut db = Database::open(dir.path(), "legacy:dev".into()).unwrap();
    let (counts, preview, token) = review(&mut db, file(&raw));
    assert_eq!((counts.deleted, counts.identical, counts.new), (1, 2, 0));
    assert_eq!(preview[0].id, id);
    apply(&mut db, file(&raw), token, Resolution::Skip);
    assert_eq!(db.status().unwrap().tasks.len(), 2);
    let (_, _, token) = review(&mut db, file(&raw));
    apply(&mut db, file(&raw), token, Resolution::Copy);
    let saved = db.status().unwrap().tasks;
    assert_eq!(saved.len(), 3);
    assert!(saved.iter().all(|row| row.task.id != id));
    assert_eq!(review(&mut db, file(&raw)).0.deleted, 1);
}

#[test]
fn repairs_reserve_later_source_ids_and_preexisting_database_ids() {
    let (_dir, mut db) = fixture();
    let mut duplicate = task("a");
    duplicate["subtasks"][1]["id"] = json!("z");
    let raw = json!([task("a"), duplicate]).to_string();
    let (_, first, stale) = review(&mut db, file(&raw));
    let occupied = &first[1].id;
    let step_id = &first[1].subtasks[1].id;
    db.change(Change::Create {
        task: first[1].clone(),
    })
    .unwrap();
    reject_stale(&mut db, file(&raw), stale);
    let (_, second, _) = review(&mut db, file(&raw));
    let reserved = &second[1].id;
    assert_ne!(reserved, occupied);
    duplicate["subtasks"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id": step_id, "title":"Original", "done":false}));
    let raw = json!([task("a"), duplicate, task(reserved)]).to_string();
    let (counts, preview, token) = review(&mut db, file(&raw));
    assert_eq!(counts.new, 3);
    assert_ne!(&preview[1].id, reserved);
    assert_ne!(&preview[1].id, occupied);
    assert_eq!(&preview[2].id, reserved);
    assert_ne!(&preview[1].subtasks[1].id, step_id);
    assert_eq!(&preview[1].subtasks[2].id, step_id);
    apply(&mut db, file(&raw), token, Resolution::Skip);
    assert_eq!(db.status().unwrap().tasks.len(), 4);
    assert_eq!(review(&mut db, file(&raw)).0.identical, 3);
}

fn reject_stale(db: &mut Database, source: Source, token: String) {
    let before = serde_json::to_value(db.status().unwrap()).unwrap();
    let confirmation = Confirmation {
        token,
        resolution: Resolution::Copy,
    };
    assert_eq!(
        db.transfer(source, Some(confirmation)).unwrap_err(),
        AppError::CONFLICT
    );
    assert_eq!(serde_json::to_value(db.status().unwrap()).unwrap(), before);
}

fn create(db: &mut Database, id: &str, title: &str) {
    let mut value: Task = serde_json::from_value(task(id)).unwrap();
    value.title = title.to_owned();
    db.change(Change::Create { task: value }).unwrap();
}

#[test]
fn equal_counts_cannot_authorize_copying_a_different_conflict() {
    let (dir, mut db) = fixture();
    let raw = json!([task("a"), task("b"), task("new")]).to_string();
    let original: Task = serde_json::from_value(task("a")).unwrap();
    create(&mut db, "a", "Other A");
    create(&mut db, "b", &original.title);
    let (counts, preview, token) = review(&mut db, file(&raw));
    assert_eq!((counts.conflicts, counts.identical, counts.new), (1, 1, 1));
    assert_eq!(preview[1].id, "a");
    // Another connection changes classifications without bumping either revision.
    probe(&dir)
        .execute(
            "UPDATE tasks SET title=CASE id WHEN 'a' THEN ? ELSE 'Other B' END",
            [&original.title],
        )
        .unwrap();
    let (fresh, preview, refreshed) = review(&mut db, file(&raw));
    assert_eq!(counts, fresh);
    assert_eq!(preview[1].id, "b");
    reject_stale(&mut db, file(&raw), token);
    assert!(!dir.path().join("backups").exists());
    apply(&mut db, file(&raw), refreshed, Resolution::Copy);
    assert_eq!(db.status().unwrap().tasks.len(), 4);
}

#[test]
fn same_conflict_with_a_new_revision_requires_review() {
    let (dir, mut db) = fixture();
    create(&mut db, "a", "Existing");
    let raw = json!([task("a")]).to_string();
    let (counts, _, token) = review(&mut db, file(&raw));
    probe(&dir)
        .execute("UPDATE tasks SET revision=revision+1 WHERE id='a'", [])
        .unwrap();
    assert_eq!(review(&mut db, file(&raw)).0, counts);
    reject_stale(&mut db, file(&raw), token);
    assert!(!dir.path().join("backups").exists());
}

#[test]
fn swapped_deleted_ids_and_changed_tombstones_invalidate_review() {
    let (dir, mut db) = fixture();
    create(&mut db, "a", "A");
    create(&mut db, "b", "B");
    let raw = json!([task("a"), task("b")]).to_string();
    db.change(Change::Delete {
        id: "a".into(),
        revision: 1,
    })
    .unwrap();
    let (counts, _, token) = review(&mut db, file(&raw));
    db.change(Change::Restore {
        id: "a".into(),
        revision: 2,
    })
    .unwrap();
    db.change(Change::Delete {
        id: "b".into(),
        revision: 1,
    })
    .unwrap();
    let (fresh, _, next) = review(&mut db, file(&raw));
    assert_eq!(counts, fresh);
    reject_stale(&mut db, file(&raw), token);
    probe(&dir)
        .execute("UPDATE tasks SET deleted_at=deleted_at+1 WHERE id='b'", [])
        .unwrap();
    reject_stale(&mut db, file(&raw), next);
    assert!(!dir.path().join("backups").exists());
}

#[test]
fn review_is_bound_to_the_exact_source_and_kind() {
    let (dir, mut db) = fixture();
    let raw = json!([task("a")]).to_string();
    let (_, _, token) = review(&mut db, file(&raw));
    for other in [
        json!([task("b")]).to_string(),
        format!(" {raw}"),
        "{}".into(),
    ] {
        reject_stale(&mut db, file(&other), token.clone());
    }
    reject_stale(&mut db, legacy(&raw), token.clone());
    reject_stale(&mut db, file(&raw), "bad token".into());
    assert!(!dir.path().join("backups").exists());
    apply(&mut db, file(&raw), token, Resolution::Skip);
    assert_eq!(backups(&dir), [raw]);
}

#[test]
fn unrelated_edits_do_not_invalidate_a_review() {
    let (_dir, mut db) = fixture();
    let raw = json!([task("a")]).to_string();
    let (_, _, token) = review(&mut db, file(&raw));
    create(&mut db, "unrelated", "Other");
    apply(&mut db, file(&raw), token, Resolution::Skip);
    assert_eq!(db.status().unwrap().tasks.len(), 2);
}

#[test]
fn changed_reminder_owner_invalidates_an_otherwise_identical_conflict() {
    let (dir, mut db) = fixture();
    create(&mut db, "a", "A");
    create(&mut db, "b", "B");
    let conn = probe(&dir);
    conn.execute(
        "INSERT INTO reminders VALUES('r','a',123,'pending',1,1)",
        [],
    )
    .unwrap();
    let raw = json!({"version":1,"tasks":[{
        "task": task("new"), "revision":1, "description":"", "priority":"normal",
        "createdAt":1, "updatedAt":1, "completedAt":null,
        "subtaskTimes":[{"createdAt":1,"updatedAt":1},{"createdAt":1,"updatedAt":1}],
        "reminders":[{"id":"r","scheduledAt":123,"status":"pending","createdAt":1,"updatedAt":1}]
    }]})
    .to_string();
    let (counts, _, token) = review(&mut db, file(&raw));
    assert_eq!(counts.conflicts, 1);
    conn.execute("UPDATE reminders SET task_id='b' WHERE id='r'", [])
        .unwrap();
    let (fresh, _, refreshed) = review(&mut db, file(&raw));
    assert_eq!(counts, fresh);
    reject_stale(&mut db, file(&raw), token);
    conn.execute("UPDATE reminders SET status='sent' WHERE id='r'", [])
        .unwrap();
    reject_stale(&mut db, file(&raw), refreshed);
    assert!(!dir.path().join("backups").exists());
}

#[test]
fn refreshing_legacy_data_cannot_auto_import_or_reuse_a_committed_marker() {
    let (dir, mut db) = fixture();
    let raw = json!([task("a")]).to_string();
    let (_, _, token) = review(&mut db, Source::ReviewLegacy { raw: raw.clone() });
    assert!(!dir.path().join("backups").exists());
    assert!(db.status().unwrap().tasks.is_empty());
    apply(&mut db, legacy(&raw), token.clone(), Resolution::Skip);
    reject_stale(&mut db, legacy(&raw), token);
    assert_eq!(backups(&dir), [raw]);
}

#[test]
fn repair_mapping_rolls_back_with_tasks_and_retry_keeps_preview_ids() {
    let (dir, mut db) = fixture();
    let raw = json!([task("a"), task("a")]).to_string();
    let (_, preview, token) = review(&mut db, legacy(&raw));
    let conn = probe(&dir);
    conn.execute_batch(
        "CREATE TRIGGER fail_marker BEFORE INSERT ON app_metadata WHEN NEW.key LIKE 'legacy:%'
         BEGIN SELECT RAISE(ABORT,'test'); END;",
    )
    .unwrap();
    let confirm = Confirmation {
        token,
        resolution: Resolution::Skip,
    };
    assert!(db.transfer(legacy(&raw), Some(confirm)).is_err());
    let state = db.status().unwrap();
    assert!(!state.migrated && state.tasks.is_empty());
    assert_eq!(
        conn.query_row("SELECT count(*) FROM app_metadata", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    conn.execute_batch("DROP TRIGGER fail_marker").unwrap();
    let (_, retried, token) = review(&mut db, legacy(&raw));
    assert_eq!(retried, preview);
    apply(&mut db, legacy(&raw), token, Resolution::Skip);
    assert_eq!(review(&mut db, file(&raw)).0.identical, 2);
    assert_eq!(backups(&dir), [raw.clone(), raw]);
}

#[test]
fn thousand_valid_tasks_remain_identical_after_migration_restart_and_file_reimport() {
    let (dir, mut db) = fixture();
    let records: Vec<_> = (0..1000).map(|i| task(&format!("task-{i:04}"))).collect();
    let raw = serde_json::to_string(&records).unwrap();
    let Response::Ready { state } = db.transfer(legacy(&raw), None).unwrap() else {
        panic!("valid legacy data must migrate automatically");
    };
    assert!(state.migrated);
    assert_eq!(state.tasks.len(), 1000);
    drop(db);
    let mut db = Database::open(dir.path(), "legacy:dev".into()).unwrap();
    let (counts, preview, token) = review(&mut db, file(&raw));
    assert_eq!(counts.identical, 1000);
    assert!(preview.is_empty());
    apply(&mut db, file(&raw), token, Resolution::Skip);
    let saved = db.status().unwrap();
    assert!(saved.migrated);
    assert_eq!(saved.tasks.len(), records.len());
    for (item, original) in saved.tasks.iter().zip(&records) {
        assert_eq!(serde_json::to_value(&item.task).unwrap(), *original);
        assert_eq!(item.revision, 1);
    }
    assert_eq!(backups(&dir), [raw.clone(), raw]);
}
