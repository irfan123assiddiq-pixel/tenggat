use crate::{AppError, Category, Change, Database, Step, Task, repository};
use rusqlite::Connection;
use std::{fs, time::Duration};
use tempfile::TempDir;

fn fixture() -> (TempDir, Database) {
    let dir = tempfile::tempdir().unwrap();
    let db = Database::open(dir.path(), "legacy:test".into()).unwrap();
    (dir, db)
}
fn sample() -> Task {
    Task {
        id: "id-1".into(),
        title: "It's a test".into(),
        category: Category::Kuliah,
        deadline: 1_803_456_789_123,
        done: false,
        snoozed_until: Some(1_803_457_999_987),
        subtasks: ["b", "a"]
            .map(|id| Step {
                id: id.into(),
                title: id.into(),
                done: false,
            })
            .to_vec(),
    }
}
fn scalar(db: &Database, sql: &str) -> i64 {
    db.conn.query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn schema_and_connection_settings_survive_reopen() {
    let (dir, mut db) = fixture();
    assert!(db.status().unwrap().tasks.is_empty());
    assert_eq!(scalar(&db, "PRAGMA user_version"), 1);
    assert_eq!(scalar(&db, "PRAGMA synchronous"), 2);
    assert_eq!(scalar(&db, "PRAGMA busy_timeout"), 3000);
    assert_eq!(
        db.conn
            .query_row("PRAGMA journal_mode", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "wal"
    );
    assert_eq!(
        scalar(
            &db,
            "SELECT COUNT(*) FROM categories WHERE (name='Kuliah' AND color='#818CF8') OR
        (name='Proyek' AND color='#F5C568') OR (name='Pribadi' AND color='#8BD991')"
        ),
        3
    );
    db.conn
        .execute(
            "UPDATE categories SET color='#123456' WHERE id='kuliah'",
            [],
        )
        .unwrap();
    drop(db);
    let db = Database::open(dir.path(), "legacy:test".into()).unwrap();
    assert_eq!(scalar(&db, "SELECT COUNT(*) FROM categories"), 3);
    assert_eq!(
        scalar(&db, "SELECT COUNT(*) FROM categories WHERE color='#123456'"),
        1
    );
    assert_eq!(scalar(&db, "PRAGMA foreign_keys"), 1);
}

#[test]
fn category_restrict_and_dependent_cascades() {
    let (_dir, mut db) = fixture();
    assert!(
        db.conn
            .execute(
                "INSERT INTO reminders VALUES('r','missing',1,'pending',1,1)",
                []
            )
            .is_err()
    );
    db.change(Change::Create { task: sample() }).unwrap();
    db.conn
        .execute(
            "INSERT INTO reminders VALUES('r','id-1',1,'pending',1,1)",
            [],
        )
        .unwrap();
    assert!(
        db.conn
            .execute("DELETE FROM categories WHERE id='kuliah'", [])
            .is_err()
    );
    db.conn
        .execute("DELETE FROM tasks WHERE id='id-1'", [])
        .unwrap();
    assert_eq!(scalar(&db, "SELECT COUNT(*) FROM subtasks"), 0);
    assert_eq!(scalar(&db, "SELECT COUNT(*) FROM reminders"), 0);
}

#[test]
fn create_edit_step_order_snooze_and_reopen() {
    let (dir, mut db) = fixture();
    let mut task = sample();
    assert_eq!(
        db.change(Change::Create { task: task.clone() })
            .unwrap()
            .revision,
        1
    );
    task.category = Category::Proyek;
    task.title = "Edited".into();
    task.subtasks.swap(0, 1);
    task.subtasks[0].done = true;
    task.snoozed_until = Some(2_000_000_000_123);
    let saved = db
        .change(Change::Update {
            task: task.clone(),
            revision: 1,
        })
        .unwrap();
    assert_eq!(saved.revision, 2);
    assert_eq!(saved.task.as_ref(), Some(&task));
    drop(db);
    let mut db = Database::open(dir.path(), "legacy:test".into()).unwrap();
    assert_eq!(db.status().unwrap().tasks[0].task, task);
    assert_eq!(
        scalar(&db, "SELECT COUNT(*) FROM tasks WHERE category_id='proyek'"),
        1
    );
}

#[test]
fn complete_reopen_and_stale_writes() {
    let (_dir, mut db) = fixture();
    let mut task = sample();
    db.change(Change::Create { task: task.clone() }).unwrap();
    task.done = true;
    db.change(Change::Update {
        task: task.clone(),
        revision: 1,
    })
    .unwrap();
    assert!(
        repository::get(&db.conn, &task.id)
            .unwrap()
            .completed_at
            .is_some()
    );
    task.done = false;
    assert_eq!(
        db.change(Change::Update {
            task: task.clone(),
            revision: 1
        })
        .unwrap_err(),
        AppError::CONFLICT
    );
    assert_eq!(
        db.change(Change::Delete {
            id: task.id.clone(),
            revision: 1
        })
        .unwrap_err(),
        AppError::CONFLICT
    );
    db.change(Change::Update {
        task: task.clone(),
        revision: 2,
    })
    .unwrap();
    assert_eq!(
        repository::get(&db.conn, &task.id).unwrap().completed_at,
        None
    );
}

#[test]
fn undo_preserves_steps_snooze_and_reminders() {
    let (_dir, mut db) = fixture();
    let mut task = sample();
    task.subtasks[1].done = true;
    let id = task.id.clone();
    db.change(Change::Create { task: task.clone() }).unwrap();
    db.conn
        .execute(
            "INSERT INTO reminders VALUES ('r','id-1',1234,'pending',123,123)",
            [],
        )
        .unwrap();
    let before = repository::get(&db.conn, &id).unwrap();
    let removed = db
        .change(Change::Delete {
            id: id.clone(),
            revision: 1,
        })
        .unwrap();
    assert!(removed.task.is_none());
    assert!(db.status().unwrap().tasks.is_empty());
    assert!(
        db.change(Change::Restore {
            id: id.clone(),
            revision: 1
        })
        .is_err()
    );
    let restored = db
        .change(Change::Restore {
            id: id.clone(),
            revision: removed.revision,
        })
        .unwrap();
    assert_eq!(restored.task, Some(task));
    let after = repository::get(&db.conn, &id).unwrap();
    assert_eq!(after.revision, 3);
    assert_eq!(after.reminders, before.reminders);
    assert_eq!(after.subtask_times, before.subtask_times);
    assert!(db.change(Change::Restore { id, revision: 3 }).is_err());
}

#[test]
fn invalid_input_and_missing_id_are_rejected() {
    let (_dir, mut db) = fixture();
    assert_eq!(
        db.change(Change::Update {
            task: sample(),
            revision: 1
        })
        .unwrap_err(),
        AppError::MISSING
    );
    for field in 0..6 {
        let mut task = sample();
        match field {
            0 => task.id.clear(),
            1 => task.title = "  ".into(),
            2 => task.deadline = i64::MAX,
            3 => task.snoozed_until = Some(i64::MIN),
            4 => task.subtasks[0].title.clear(),
            _ => task.subtasks[0].id = task.subtasks[1].id.clone(),
        }
        assert_eq!(
            db.change(Change::Create { task }).unwrap_err(),
            AppError::INVALID
        );
    }
    assert!(db.status().unwrap().tasks.is_empty());
}

#[test]
fn failed_step_write_rolls_back_parent_revision_and_steps() {
    let (_dir, mut db) = fixture();
    db.change(Change::Create { task: sample() }).unwrap();
    db.conn.execute_batch("CREATE TRIGGER fail_step BEFORE INSERT ON subtasks BEGIN SELECT RAISE(ABORT, 'test'); END;").unwrap();
    let mut task = sample();
    task.title = "New".into();
    task.subtasks[1].done = true;
    assert!(db.change(Change::Update { task, revision: 1 }).is_err());
    let old = repository::get(&db.conn, "id-1").unwrap();
    assert_eq!(old.revision, 1);
    assert_eq!(old.task, sample());
}

#[test]
fn lock_and_read_only_errors_do_not_commit() {
    let (dir, mut db) = fixture();
    let other = Connection::open(dir.path().join("tenggat.db")).unwrap();
    other.execute_batch("BEGIN IMMEDIATE").unwrap();
    db.conn.busy_timeout(Duration::from_millis(10)).unwrap();
    assert_eq!(
        db.change(Change::Create { task: sample() })
            .unwrap_err()
            .code,
        "busy"
    );
    other.execute_batch("ROLLBACK").unwrap();
    db.conn.pragma_update(None, "query_only", true).unwrap();
    assert!(db.change(Change::Create { task: sample() }).is_err());
    assert!(db.status().unwrap().tasks.is_empty());
}

#[test]
fn a_truncated_database_is_not_silently_recreated() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tenggat.db");
    fs::write(&path, []).unwrap();
    assert!(matches!(
        Database::open(dir.path(), "legacy:test".into()),
        Err(AppError::CORRUPT)
    ));
    assert_eq!(fs::metadata(&path).unwrap().len(), 0);
}

#[test]
fn invalid_path_and_corruption_never_reset_files() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tenggat.db");
    fs::write(&path, b"not an sqlite database").unwrap();
    assert!(Database::open(&path, "legacy:test".into()).is_err());
    assert!(matches!(
        Database::open(dir.path(), "legacy:test".into()),
        Err(AppError::CORRUPT)
    ));
    assert_eq!(fs::read(path).unwrap(), b"not an sqlite database");
}

#[test]
fn newer_and_unrecognized_schemas_are_preserved() {
    let dir = tempfile::tempdir().unwrap();
    let conn = Connection::open(dir.path().join("tenggat.db")).unwrap();
    conn.execute_batch("CREATE TABLE other(x INTEGER);INSERT INTO other VALUES (42)")
        .unwrap();
    for version in [0, 91] {
        conn.pragma_update(None, "user_version", version).unwrap();
        assert!(Database::open(dir.path(), "legacy:test".into()).is_err());
        assert_eq!(
            conn.query_row("SELECT x FROM other", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            42
        );
        assert_eq!(
            conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            version
        );
    }
}
