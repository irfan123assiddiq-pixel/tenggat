use crate::{
    backup,
    database::{Database, now},
    error::{AppError, Result},
    models::{Record, Task},
    repository,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Source {
    Missing,
    Unavailable,
    Legacy { raw: String },
    ReviewLegacy { raw: String },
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
    pub token: String,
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
    Ready {
        state: Status,
    },
    Review {
        counts: Counts,
        preview: Vec<Task>,
        token: String,
    },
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

// The occurrence belongs to the original ID, not to editable fields or the
// position of unrelated records. Reserve even IDs that occur later in the input.
fn repair_id(scope: &str, id: &str, occurrence: usize, attempt: usize) -> String {
    let seed = format!("tenggat:v1:{scope}:{occurrence}:{attempt}:{id}");
    format!("repair-{}", hex::encode(Sha256::digest(seed)))
}

fn repair_steps(task: &mut Task, counts: &mut Counts) {
    let mut reserved: HashSet<_> = task.subtasks.iter().map(|s| s.id.clone()).collect();
    if reserved.len() == task.subtasks.len() {
        return;
    }
    let mut seen = HashMap::new();
    for step in &mut task.subtasks {
        let occurrence = seen.entry(step.id.clone()).or_insert(0);
        *occurrence += 1;
        if *occurrence > 1 {
            counts.duplicate_steps += 1;
            let mut attempt = 0;
            loop {
                let candidate = repair_id("step", &step.id, *occurrence, attempt);
                if reserved.insert(candidate.clone()) {
                    step.id = candidate;
                    break;
                }
                attempt += 1;
            }
        }
    }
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
    let mut reminders = HashSet::new();
    let counts = &mut result.counts;
    result.records.retain_mut(|record| {
        repair_steps(&mut record.task, counts);
        if record.validate().is_err() {
            counts.invalid += 1;
            return false;
        }
        record.reminders.sort_by(|a, b| a.id.cmp(&b.id));
        if record.reminders.iter().any(|r| reminders.contains(&r.id)) {
            counts.invalid += 1;
            return false;
        }
        reminders.extend(record.reminders.iter().map(|r| r.id.clone()));
        true
    });
    Ok(result)
}

struct Plan {
    add: Vec<Record>,
    clashes: Vec<Record>,
    counts: Counts,
    pristine: bool,
    repairs: HashMap<String, String>,
    token: String,
}

// Only a committed repair may reuse an occupied ID, including a tombstone.
// Subtasks are scoped to a single task, so only task repairs need this mapping.
fn repair_tasks(
    conn: &Connection,
    parsed: &mut Parsed,
    occupied: impl Fn(&str) -> bool,
) -> Result<HashMap<String, String>> {
    let mut reserved: HashSet<_> = parsed.records.iter().map(|r| r.task.id.clone()).collect();
    let mut repairs = HashMap::new();
    if reserved.len() == parsed.records.len() {
        return Ok(repairs);
    }
    let mut lookup = conn.prepare_cached("SELECT value FROM app_metadata WHERE key=?")?;
    let mut seen = HashMap::new();
    for record in &mut parsed.records {
        let id = &mut record.task.id;
        let occurrence = seen.entry(id.clone()).or_insert(0);
        *occurrence += 1;
        if *occurrence == 1 {
            continue;
        }
        parsed.counts.duplicate_tasks += 1;
        let mut attempt = 0;
        loop {
            let candidate = repair_id("task", id, *occurrence, attempt);
            attempt += 1;
            if reserved.contains(&candidate) {
                continue;
            }
            let key = format!("repair:{candidate}");
            let owner: Option<String> = lookup.query_row([&key], |row| row.get(0)).optional()?;
            if let Some(original) = owner {
                if original != *id {
                    continue;
                }
            } else if occupied(&candidate) {
                continue;
            } else {
                repairs.insert(candidate.clone(), id.clone());
            }
            reserved.insert(candidate.clone());
            *id = candidate;
            break;
        }
    }
    Ok(repairs)
}

#[derive(Serialize)]
enum Classification {
    New,
    Identical,
    Conflict,
    Deleted,
}

#[derive(Serialize)]
struct ReminderState {
    task_id: String,
    scheduled_at: i64,
    status: String,
    created_at: i64,
    updated_at: i64,
    task_revision: i64,
    deleted_at: Option<i64>,
}

fn reminder_conflicts(
    conn: &Connection,
    records: &[Record],
) -> Result<HashMap<String, ReminderState>> {
    let incoming: HashSet<_> = records
        .iter()
        .flat_map(|record| record.reminders.iter().map(|reminder| reminder.id.as_str()))
        .collect();
    let mut conflicts = HashMap::new();
    if incoming.is_empty() {
        return Ok(conflicts);
    }
    // Reminders belonging to soft-deleted tasks still reserve their IDs.
    let mut statement = conn.prepare(
        "SELECT r.id,r.task_id,r.scheduled_at,r.status,r.created_at,r.updated_at,t.revision,t.deleted_at
         FROM reminders r JOIN tasks t ON t.id=r.task_id",
    )?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        if incoming.contains(id.as_str()) {
            conflicts.insert(
                id,
                ReminderState {
                    task_id: row.get(1)?,
                    scheduled_at: row.get(2)?,
                    status: row.get(3)?,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                    task_revision: row.get(6)?,
                    deleted_at: row.get(7)?,
                },
            );
        }
    }
    Ok(conflicts)
}

fn plan(conn: &Connection, mut parsed: Parsed, mut fingerprint: Sha256) -> Result<Plan> {
    let current: HashMap<_, _> = repository::load(conn, None)?
        .into_iter()
        .map(|r| (r.task.id.clone(), r))
        .collect();
    let deleted: HashMap<String, (i64, i64)> = conn
        .prepare("SELECT id,revision,deleted_at FROM tasks WHERE deleted_at IS NOT NULL")?
        .query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?
        .collect::<rusqlite::Result<_>>()?;
    let repairs = repair_tasks(conn, &mut parsed, |id| {
        current.contains_key(id) || deleted.contains_key(id)
    })?;
    let reminders = reminder_conflicts(conn, &parsed.records)?;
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
        let existing = current.get(id);
        let tombstone = deleted.get(id);
        let collisions: Vec<_> = record
            .reminders
            .iter()
            .filter_map(|r| reminders.get_key_value(&r.id))
            .collect();
        let class = if let Some(old) = existing {
            if (parsed.archive && *old == record) || (!parsed.archive && old.task == record.task) {
                Classification::Identical
            } else {
                Classification::Conflict
            }
        } else if tombstone.is_some() {
            Classification::Deleted
        } else if !collisions.is_empty() {
            Classification::Conflict
        } else {
            Classification::New
        };
        // Source order is stable. Exclude fresh legacy timestamps and unrelated rows.
        fingerprint.update(
            serde_json::to_vec(&(&record.task, &class, existing, tombstone, collisions))
                .map_err(|_| AppError::VERIFY)?,
        );
        match class {
            Classification::New => {
                counts.new += 1;
                add.push(record);
            }
            Classification::Identical => counts.identical += 1,
            Classification::Conflict => {
                counts.conflicts += 1;
                clashes.push(record);
            }
            Classification::Deleted => {
                counts.deleted += 1;
                clashes.push(record);
            }
        }
    }
    fingerprint.update(serde_json::to_vec(&counts).map_err(|_| AppError::VERIFY)?);
    Ok(Plan {
        add,
        clashes,
        counts,
        pristine,
        repairs,
        token: hex::encode(fingerprint.finalize()),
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
        let review_only = matches!(source, Source::ReviewLegacy { .. } | Source::File { .. });
        let (legacy, raw) = match source {
            Source::Unavailable | Source::Missing if confirmation.is_some() => {
                return Err(AppError::CONFLICT);
            }
            Source::Unavailable => return Err(AppError::UNAVAILABLE),
            Source::Missing => {
                return Ok(Response::Ready {
                    state: self.status()?,
                });
            }
            Source::Legacy { raw } | Source::ReviewLegacy { raw } => (true, raw),
            Source::File { raw } => (false, raw),
        };
        let mut fingerprint = Sha256::new();
        fingerprint.update(Sha256::digest(raw.as_bytes()));
        fingerprint
            .update(serde_json::to_vec(&(legacy, &self.source)).map_err(|_| AppError::VERIFY)?);
        let parsed = parse(&raw, legacy, now()?).map_err(|error| {
            if confirmation.is_some() {
                AppError::CONFLICT
            } else {
                error
            }
        })?;
        let archive = parsed.archive;
        let tx = if review_only && confirmation.is_none() {
            self.conn.transaction()?
        } else {
            self.conn
                .transaction_with_behavior(TransactionBehavior::Immediate)?
        };
        if legacy && marked(&tx, &self.source)? {
            if confirmation.is_some() {
                return Err(AppError::CONFLICT);
            }
            return Ok(Response::Ready {
                state: status(&tx, &self.source)?,
            });
        }
        let Plan {
            mut add,
            clashes,
            counts,
            pristine,
            repairs,
            token,
        } = plan(&tx, parsed, fingerprint)?;
        let damaged = counts.malformed
            || counts.invalid + counts.duplicate_tasks + counts.duplicate_steps > 0;
        let mut disposition = "imported";
        if let Some(confirm) = confirmation {
            if confirm.token != token {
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
        } else if review_only || !pristine || damaged {
            let preview = add.into_iter().chain(clashes).map(|r| r.task).collect();
            return Ok(Response::Review {
                counts,
                preview,
                token,
            });
        }
        let prefix = if archive {
            "tenggat-tasks"
        } else {
            "legacy-tasks"
        };
        let filename = backup::write(&self.backups, prefix, &raw)?;
        for record in &add {
            repository::insert(&tx, record)?;
            if let Some(original) = repairs.get(&record.task.id) {
                tx.prepare_cached("INSERT INTO app_metadata(key,value) VALUES (?,?)")?
                    .execute(params![format!("repair:{}", record.task.id), original])?;
            }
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
