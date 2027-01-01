use crate::{
    error::{AppError, Result},
    models::{Category, Record, Reminder, Step, Task, Times},
};
use rusqlite::{Connection, Transaction, params, params_from_iter};
use std::collections::HashMap;

// Read the ordered task/step join and reminders in the same snapshot, without a query per task.
pub fn load(conn: &Connection, id: Option<&str>) -> Result<Vec<Record>> {
    // Keep single-task mutations on the primary key instead of scanning the list.
    let filter = if id.is_some() { "AND t.id=?1" } else { "" };
    let mut query = conn.prepare_cached(&format!(
        "SELECT t.id,t.title,t.category_id,t.deadline,t.completed,t.snoozed_until,t.revision,
          t.description,t.priority,t.created_at,t.updated_at,t.completed_at,
          s.id,s.title,s.completed,s.created_at,s.updated_at
         FROM tasks t LEFT JOIN subtasks s ON s.task_id=t.id
         WHERE t.deleted_at IS NULL {filter}
         ORDER BY t.deadline,t.id,s.position"
    ))?;
    let mut rows = query.query(params_from_iter(id))?;
    let mut records: Vec<Record> = Vec::new();
    let mut index = HashMap::new();
    while let Some(row) = rows.next()? {
        let task_id: String = row.get(0)?;
        if records.last().is_none_or(|r| r.task.id != task_id) {
            index.insert(task_id.clone(), records.len());
            records.push(Record {
                task: Task {
                    id: task_id,
                    title: row.get(1)?,
                    category: Category::from_id(&row.get::<_, String>(2)?)?,
                    deadline: row.get(3)?,
                    done: row.get(4)?,
                    snoozed_until: row.get(5)?,
                    subtasks: Vec::new(),
                },
                revision: row.get(6)?,
                description: row.get(7)?,
                priority: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
                completed_at: row.get(11)?,
                subtask_times: Vec::new(),
                reminders: Vec::new(),
            });
        }
        if let Some(step_id) = row.get::<_, Option<String>>(12)? {
            let record = records.last_mut().ok_or(AppError::CORRUPT)?;
            record.task.subtasks.push(Step {
                id: step_id,
                title: row.get(13)?,
                done: row.get(14)?,
            });
            record.subtask_times.push(Times {
                created_at: row.get(15)?,
                updated_at: row.get(16)?,
            });
        }
    }
    let mut reminders = conn.prepare_cached(if id.is_some() {
        "SELECT task_id,id,scheduled_at,status,created_at,updated_at FROM reminders
         WHERE task_id=?1 ORDER BY id"
    } else {
        "SELECT r.task_id,r.id,r.scheduled_at,r.status,r.created_at,r.updated_at FROM reminders r
         JOIN tasks t ON t.id=r.task_id WHERE t.deleted_at IS NULL ORDER BY r.task_id,r.id"
    })?;
    let mut rows = reminders.query(params_from_iter(id))?;
    while let Some(row) = rows.next()? {
        if let Some(i) = index.get(&row.get::<_, String>(0)?) {
            records[*i].reminders.push(Reminder {
                id: row.get(1)?,
                scheduled_at: row.get(2)?,
                status: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            });
        }
    }
    Ok(records)
}

pub fn get(conn: &Connection, id: &str) -> Result<Record> {
    load(conn, Some(id))?.pop().ok_or(AppError::MISSING)
}

pub fn insert(tx: &Transaction<'_>, record: &Record) -> Result<()> {
    record.validate()?;
    let t = &record.task;
    tx.prepare_cached(
        "INSERT INTO tasks (id,title,category_id,deadline,completed,snoozed_until,revision,
        description,priority,created_at,updated_at,completed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    )?
    .execute(params![
        t.id,
        t.title,
        t.category.id(),
        t.deadline,
        t.done,
        t.snoozed_until,
        record.revision,
        record.description,
        record.priority,
        record.created_at,
        record.updated_at,
        record.completed_at
    ])?;
    insert_steps(tx, record)?;
    for r in &record.reminders {
        tx.prepare_cached(
            "INSERT INTO reminders(id,task_id,scheduled_at,status,created_at,updated_at)
            VALUES (?,?,?,?,?,?)",
        )?
        .execute(params![
            r.id,
            t.id,
            r.scheduled_at,
            r.status,
            r.created_at,
            r.updated_at
        ])?;
    }
    Ok(())
}

fn insert_steps(tx: &Transaction<'_>, record: &Record) -> Result<()> {
    let mut statement = tx.prepare_cached(
        "INSERT INTO subtasks (task_id,id,title,completed,position,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?)",
    )?;
    for (position, (step, time)) in record
        .task
        .subtasks
        .iter()
        .zip(&record.subtask_times)
        .enumerate()
    {
        statement.execute(params![
            record.task.id,
            step.id,
            step.title,
            step.done,
            position as i64,
            time.created_at,
            time.updated_at
        ])?;
    }
    Ok(())
}

pub fn update(tx: &Transaction<'_>, old: Record, task: Task, time: i64) -> Result<()> {
    let completed_at = match (task.done, old.task.done) {
        (true, false) => Some(time),
        (true, true) => old.completed_at,
        _ => None,
    };
    let changed = tx.execute(
        "UPDATE tasks SET title=?, category_id=?, deadline=?, completed=?, snoozed_until=?,
         completed_at=?, updated_at=?, revision=revision+1
         WHERE id=? AND revision=? AND deleted_at IS NULL",
        params![
            task.title,
            task.category.id(),
            task.deadline,
            task.done,
            task.snoozed_until,
            completed_at,
            time,
            task.id,
            old.revision
        ],
    )?;
    if changed != 1 {
        return Err(AppError::CONFLICT);
    }
    if old.task.subtasks != task.subtasks {
        let previous: HashMap<_, _> = old
            .task
            .subtasks
            .iter()
            .zip(&old.subtask_times)
            .map(|(s, t)| (&s.id, (s, t)))
            .collect();
        let subtask_times = task
            .subtasks
            .iter()
            .map(|s| match previous.get(&s.id) {
                Some((before, t)) => Times {
                    created_at: t.created_at,
                    updated_at: if *before == s { t.updated_at } else { time },
                },
                None => Times {
                    created_at: time,
                    updated_at: time,
                },
            })
            .collect();
        tx.execute("DELETE FROM subtasks WHERE task_id=?", [&task.id])?;
        insert_steps(
            tx,
            &Record {
                task,
                subtask_times,
                ..old
            },
        )?;
    }
    Ok(())
}

pub fn set_deleted(
    tx: &Transaction<'_>,
    id: &str,
    revision: i64,
    deleted: bool,
    time: i64,
) -> Result<()> {
    let count = tx.execute(
        "UPDATE tasks SET deleted_at=?1,updated_at=?2,revision=revision+1
        WHERE id=?3 AND revision=?4 AND (deleted_at IS NULL)=?5",
        params![deleted.then_some(time), time, id, revision, deleted],
    )?;
    if count != 1 {
        let exists: bool =
            tx.query_row("SELECT EXISTS(SELECT 1 FROM tasks WHERE id=?)", [id], |r| {
                r.get(0)
            })?;
        return Err(if exists {
            AppError::CONFLICT
        } else {
            AppError::MISSING
        });
    }
    Ok(())
}
