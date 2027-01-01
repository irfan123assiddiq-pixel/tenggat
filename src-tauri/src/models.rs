use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
pub enum Category {
    Kuliah,
    Proyek,
    Pribadi,
}

impl Category {
    pub fn id(self) -> &'static str {
        match self {
            Self::Kuliah => "kuliah",
            Self::Proyek => "proyek",
            Self::Pribadi => "pribadi",
        }
    }
    pub fn from_id(id: &str) -> Result<Self> {
        match id {
            "kuliah" => Ok(Self::Kuliah),
            "proyek" => Ok(Self::Proyek),
            "pribadi" => Ok(Self::Pribadi),
            _ => Err(AppError::CORRUPT),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Step {
    pub id: String,
    pub title: String,
    pub done: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub category: Category,
    pub deadline: i64,
    pub done: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snoozed_until: Option<i64>,
    pub subtasks: Vec<Step>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Times {
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Reminder {
    pub id: String,
    pub scheduled_at: i64,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
}

// Also used as the lossless, versioned transfer format.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Record {
    pub task: Task,
    pub revision: i64,
    pub description: String,
    pub priority: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub completed_at: Option<i64>,
    pub subtask_times: Vec<Times>,
    pub reminders: Vec<Reminder>,
}

pub fn valid_text(value: &str) -> bool {
    !value.trim().is_empty() && !value.contains('\0')
}
fn time_ok(value: i64) -> bool {
    (-8_640_000_000_000_000..=8_640_000_000_000_000).contains(&value)
}
pub fn valid_revision(value: i64) -> bool {
    (1..9_007_199_254_740_991).contains(&value)
}

impl Task {
    pub fn validate(&self) -> Result<()> {
        let mut ids = HashSet::new();
        if !valid_text(&self.id)
            || !valid_text(&self.title)
            || !time_ok(self.deadline)
            || !self.snoozed_until.is_none_or(time_ok)
            || self
                .subtasks
                .iter()
                .any(|s| !valid_text(&s.id) || !valid_text(&s.title) || !ids.insert(&s.id))
        {
            return Err(AppError::INVALID);
        }
        Ok(())
    }
}

impl Record {
    pub fn new(task: Task, time: i64) -> Self {
        let subtask_times = vec![
            Times {
                created_at: time,
                updated_at: time
            };
            task.subtasks.len()
        ];
        Self {
            task,
            revision: 1,
            description: String::new(),
            priority: "normal".into(),
            created_at: time,
            updated_at: time,
            completed_at: None,
            subtask_times,
            reminders: Vec::new(),
        }
    }
    pub fn validate(&self) -> Result<()> {
        self.task.validate()?;
        let mut ids = HashSet::new();
        if !valid_revision(self.revision)
            || !matches!(self.priority.as_str(), "low" | "normal" | "high")
            || !time_ok(self.created_at)
            || !time_ok(self.updated_at)
            || self
                .completed_at
                .is_some_and(|t| !self.task.done || !time_ok(t))
            || self.task.subtasks.len() != self.subtask_times.len()
            || self
                .subtask_times
                .iter()
                .any(|t| !time_ok(t.created_at) || !time_ok(t.updated_at))
            || self.reminders.iter().any(|r| {
                !valid_text(&r.id)
                    || !ids.insert(&r.id)
                    || !matches!(r.status.as_str(), "pending" | "sent" | "cancelled")
                    || !time_ok(r.created_at)
                    || !time_ok(r.updated_at)
                    || !time_ok(r.scheduled_at)
            })
        {
            return Err(AppError::INVALID);
        }
        Ok(())
    }
}
