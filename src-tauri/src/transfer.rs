use crate::{
    backup,
    database::{Database, now},
    error::{AppError, Result},
    models::{Record, Task},
    repository,
};
use rusqlite::{Connection, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Source {
    Missing,
    Unavailable,
    Legacy { raw: String },
    File { raw: String },
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Resolution {
    Skip,
    Copy,
    Ignore,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Confirmation {
    pub counts: Counts,
    pub resolution: Resolution,
}

#[derive(Default, Debug, Serialize, Deserialize, PartialEq, Eq, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Counts {
    pub new: usize,
    pub identical: usize,
    pub conflicts: usize,
    pub deleted: usize,
    pub invalid: usize,
    pub duplicate_tasks: usize,
    pub duplicate_steps: usize,
    pub malformed: bool,
}

#[derive(Serialize, Debug)]
pub struct Item {
    pub task: Task,
    pub revision: i64,
}

#[derive(Serialize, Debug)]
pub struct Status {
    pub migrated: bool,
    pub tasks: Vec<Item>,
}

#[derive(Serialize, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Response {
    Ready { state: Status },
    Review { counts: Counts, preview: Vec<Task> },
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Export {
    Legacy { raw: String },
    Current,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Archive {
    version: u32,
    tasks: Vec<Record>,
}

fn marked(conn: &Connection, source: &str) -> Result<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM app_metadata WHERE key=?)",
        [source],
        |r| r.get(0),
    )?)
}
fn status(conn: &Connection, source: &str) -> Result<Status> {
    let migrated = marked(conn, source)?;
    let tasks = repository::load(conn, None)?
        .into_iter()
        .map(|r| Item {
            task: r.task,
            revision: r.revision,
        })
        .collect();
    Ok(Status { migrated, tasks })
}

struct Parsed {
    records: Vec<Record>,
    counts: Counts,
    archive: bool,
}

fn parse(raw: &str, legacy: bool, time: i64) -> Result<Parsed> {
    let mut result = Parsed {
        records: Vec::new(),
        counts: Counts::default(),
        archive: false,
    };
    let values = match serde_json::from_str::<Value>(raw) {
        Ok(Value::Array(values)) => values,
        Ok(value @ Value::Object(_)) if !legacy => {
            let archive: Archive = serde_json::from_value(value).map_err(|_| AppError::INVALID)?;
            if archive.version != 1 {
                return Err(AppError::VERSION);
            }
            result.archive = true;
            result.records = archive.tasks;
            Vec::new()
        }
        _ => {
            result.counts.malformed = true;
            return Ok(result);
        }
    };
    for value in values {
        if value.get("snoozedUntil").is_some_and(Value::is_null) {
            result.counts.invalid += 1;
            continue;
        }
        match serde_json::from_value::<Task>(value) {
            Ok(task) => result.records.push(Record::new(task, time)),
            Err(_) => result.counts.invalid += 1,
        }
    }
    let mut ids = HashSet::new();
    let mut reminders = HashSet::new();
    let counts = &mut result.counts;
    result.records.retain_mut(|record| {
        let mut steps = HashSet::new();
        for s in &mut record.task.subtasks {
            if !steps.insert(s.id.clone()) {
                counts.duplicate_steps += 1;
                s.id = Uuid::new_v4().to_string();
            }
        }
        if record.validate().is_err() {
            counts.invalid += 1;
            return false;
        }
        if !ids.insert(record.task.id.clone()) {
            counts.duplicate_tasks += 1;
            record.task.id = Uuid::new_v4().to_string();
        }
        record.reminders.sort_by(|a, b| a.id.cmp(&b.id));
        for r in &mut record.reminders {
            if !reminders.insert(r.id.clone()) {
                counts.invalid += 1;
                return false;
            }
        }
        true
    });
    Ok(result)
}

struct Plan {
    add: Vec<Record>,
    clashes: Vec<Record>,
    counts: Counts,
    pristine: bool,
}

fn plan(conn: &Connection, parsed: Parsed) -> Result<Plan> {
    let current: HashMap<_, _> = repository::load(conn, None)?
        .into_iter()
        .map(|r| (r.task.id.clone(), r))
        .collect();
    let deleted: HashSet<String> = conn
        .prepare("SELECT id FROM tasks WHERE deleted_at IS NOT NULL")?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let reminders: HashSet<String> = conn
        .prepare("SELECT id FROM reminders")?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let pristine = current.is_empty()
        && deleted.is_empty()
        && !conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM app_metadata WHERE key LIKE 'legacy:%')",
            [],
            |r| r.get::<_, bool>(0),
        )?;
    let mut counts = parsed.counts;
    let mut add = Vec::new();
    let mut clashes = Vec::new();
    for record in parsed.records {
        let id = &record.task.id;
        if let Some(old) = current.get(id) {
            if (parsed.archive && *old == record) || (!parsed.archive && old.task == record.task) {
                counts.identical += 1;
                continue;
            }
            counts.conflicts += 1;
        } else if deleted.contains(id) {
            counts.deleted += 1;
        } else if record.reminders.iter().any(|r| reminders.contains(&r.id)) {
            counts.conflicts += 1;
        } else {
            counts.new += 1;
            add.push(record);
            continue;
        }
        clashes.push(record);
    }
    Ok(Plan {
        add,
        clashes,
        counts,
        pristine,
    })
}

impl Database {
    pub fn status(&mut self) -> Result<Status> {
        let tx = self.conn.transaction()?;
        let state = status(&tx, &self.source)?;
        tx.commit()?;
        Ok(state)
    }

    pub fn export(&mut self, request: Export) -> Result<String> {
        let (prefix, raw) = match request {
            Export::Legacy { raw } => ("legacy-tasks", raw),
            Export::Current => {
                let tx = self.conn.transaction()?;
                let archive = Archive {
                    version: 1,
                    tasks: repository::load(&tx, None)?,
                };
                tx.commit()?;
                (
                    "tenggat-tasks",
                    serde_json::to_string_pretty(&archive).map_err(|_| AppError::VERIFY)?,
                )
            }
        };
        backup::write(&self.backups, prefix, &raw)
    }

    pub fn transfer(
        &mut self,
        source: Source,
        confirmation: Option<Confirmation>,
    ) -> Result<Response> {
        let (legacy, raw) = match source {
            Source::Unavailable => return Err(AppError::UNAVAILABLE),
            Source::Missing => {
                return Ok(Response::Ready {
                    state: self.status()?,
                });
            }
            Source::Legacy { raw } => (true, raw),
            Source::File { raw } => (false, raw),
        };
        let parsed = parse(&raw, legacy, now()?)?;
        let archive = parsed.archive;
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if legacy && marked(&tx, &self.source)? {
            return Ok(Response::Ready {
                state: status(&tx, &self.source)?,
            });
        }
        let Plan {
            mut add,
            clashes,
            counts,
            pristine,
        } = plan(&tx, parsed)?;
        let damaged = counts.malformed
            || counts.invalid + counts.duplicate_tasks + counts.duplicate_steps > 0;
        let mut disposition = "imported";
        if let Some(confirm) = confirmation {
            if confirm.counts != counts {
                return Err(AppError::CONFLICT);
            }
            match confirm.resolution {
                Resolution::Ignore if legacy => {
                    add.clear();
                    disposition = "skipped";
                }
                Resolution::Ignore => return Err(AppError::INVALID),
                _ if counts.malformed => return Err(AppError::INVALID),
                Resolution::Copy => {
                    for mut record in clashes {
                        record.task.id = Uuid::new_v4().to_string();
                        for reminder in &mut record.reminders {
                            reminder.id = Uuid::new_v4().to_string();
                        }
                        record.reminders.sort_by(|a, b| a.id.cmp(&b.id));
                        add.push(record);
                    }
                    disposition = "recovered";
                }
                Resolution::Skip => disposition = "recovered",
            }
        } else if !legacy || !pristine || damaged {
            let preview = add.into_iter().chain(clashes).map(|r| r.task).collect();
            return Ok(Response::Review { counts, preview });
        }
        let prefix = if archive {
            "tenggat-tasks"
        } else {
            "legacy-tasks"
        };
        let filename = backup::write(&self.backups, prefix, &raw)?;
        for record in &add {
            repository::insert(&tx, record)?;
        }
        let stored = repository::load(&tx, None)?;
        let by_id: HashMap<_, _> = stored.iter().map(|r| (&r.task.id, r)).collect();
        if add
            .iter()
            .any(|expected| by_id.get(&expected.task.id) != Some(&expected))
        {
            return Err(AppError::VERIFY);
        }
        if legacy {
            tx.execute(
                "INSERT INTO app_metadata(key,value) VALUES (?,?)",
                params![self.source, format!("{disposition}:{filename}")],
            )?;
        }
        let state = Status {
            migrated: legacy || marked(&tx, &self.source)?,
            tasks: stored
                .into_iter()
                .map(|r| Item {
                    task: r.task,
                    revision: r.revision,
                })
                .collect(),
        };
        tx.commit()?;
        Ok(Response::Ready { state })
    }
}
