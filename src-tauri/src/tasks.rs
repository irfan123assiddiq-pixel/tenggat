use crate::{
    database::{Database, now},
    error::{AppError, Result},
    models::{Record, Task, valid_revision, valid_text},
    repository,
};
use rusqlite::TransactionBehavior;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Change {
    Create { task: Task },
    Update { task: Task, revision: i64 },
    Delete { id: String, revision: i64 },
    Restore { id: String, revision: i64 },
}

#[derive(Debug, Serialize)]
pub struct Saved {
    pub task: Option<Task>,
    pub revision: i64,
}

impl Database {
    pub fn change(&mut self, change: Change) -> Result<Saved> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let time = now()?;
        let id = match change {
            Change::Create { task } => {
                let id = task.id.clone();
                let mut record = Record::new(task, time);
                record.completed_at = record.task.done.then_some(time);
                repository::insert(&tx, &record)?;
                id
            }
            Change::Update { task, revision } => {
                task.validate()?;
                if !valid_revision(revision) {
                    return Err(AppError::INVALID);
                }
                let old = repository::get(&tx, &task.id)?;
                if old.revision != revision {
                    return Err(AppError::CONFLICT);
                }
                let id = task.id.clone();
                repository::update(&tx, old, task, time)?;
                id
            }
            Change::Delete { id, revision } => {
                if !valid_text(&id) || !valid_revision(revision) {
                    return Err(AppError::INVALID);
                }
                repository::set_deleted(&tx, &id, revision, true, time)?;
                tx.commit()?;
                return Ok(Saved {
                    task: None,
                    revision: revision + 1,
                });
            }
            Change::Restore { id, revision } => {
                if !valid_text(&id) || !valid_revision(revision) {
                    return Err(AppError::INVALID);
                }
                repository::set_deleted(&tx, &id, revision, false, time)?;
                id
            }
        };
        let record = repository::get(&tx, &id)?;
        tx.commit()?;
        Ok(Saved {
            task: Some(record.task),
            revision: record.revision,
        })
    }
}
