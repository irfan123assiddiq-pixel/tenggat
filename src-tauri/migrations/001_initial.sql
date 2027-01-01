CREATE TABLE categories (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
    color TEXT NOT NULL,
    position INTEGER NOT NULL CHECK (position >= 0),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE tasks (
    id TEXT PRIMARY KEY NOT NULL CHECK (length(id) > 0),
    title TEXT NOT NULL CHECK (length(trim(title)) > 0),
    description TEXT NOT NULL DEFAULT '',
    category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
    deadline INTEGER NOT NULL CHECK (deadline BETWEEN -8640000000000000 AND 8640000000000000),
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
    completed_at INTEGER CHECK (completed_at IS NULL OR completed = 1),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    snoozed_until INTEGER CHECK (snoozed_until BETWEEN -8640000000000000 AND 8640000000000000),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    deleted_at INTEGER
) STRICT;

CREATE TABLE subtasks (
    id TEXT NOT NULL CHECK (length(id) > 0),
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (length(trim(title)) > 0),
    completed INTEGER NOT NULL CHECK (completed IN (0, 1)),
    position INTEGER NOT NULL CHECK (position >= 0),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (task_id, id),
    UNIQUE (task_id, position)
) STRICT;

CREATE TABLE reminders (
    id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    scheduled_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'cancelled')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE app_metadata (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
) STRICT;

CREATE INDEX tasks_deadline ON tasks(deadline);
CREATE INDEX tasks_active ON tasks(deadline) WHERE completed = 0 AND deleted_at IS NULL;
CREATE INDEX tasks_category ON tasks(category_id, deadline);
CREATE INDEX reminders_task ON reminders(task_id);
CREATE INDEX reminders_schedule ON reminders(status, scheduled_at);
