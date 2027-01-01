import assert from "node:assert/strict";
import test from "node:test";
import { readTasks, recoverTasks, saveTasks } from "../src/lib/demoStore.ts";

const key = "tenggat.preview.v1";
const backup = key + ".backup.1";
const task = { id: "a", title: "Laporan", deadline: 100, category: "Kuliah", done: false, subtasks: [] };

function storage(t, raw) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  if (raw !== undefined) values.set(key, raw);
  const mock = {
    values, writes: [],
    getItem(name) {
      if (this.unavailable) throw new DOMException("Blocked", "SecurityError");
      return values.get(name) ?? null;
    },
    setItem(name, value) {
      this.writes.push(name);
      if (this.full === name) throw new DOMException("Full", "QuotaExceededError");
      values.set(name, value);
    },
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: mock });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  return mock;
}

test("browser preview can read existing tasks but never writes the original or its backups", t => {
  const store = storage(t);
  const legacy = "tenggat.demo.v1";
  const raw = JSON.stringify([task]);
  store.values.set(legacy, raw);
  store.values.set(legacy + ".backup.1", "earlier");
  const initial = readTasks();
  assert.deepEqual(initial.tasks, [task]);
  saveTasks(initial, []);
  assert.deepEqual(store.writes, [key]);
  assert.deepEqual(readTasks().tasks, []);
  assert.equal(store.getItem(legacy), raw);
  assert.equal(store.getItem(legacy + ".backup.1"), "earlier");
});

test("only a missing key seeds demo tasks, deleting the last task keeps an empty list", t => {
  const store = storage(t);
  const first = readTasks();
  assert.equal(first.raw, null);
  assert.equal(first.tasks.length, 3);
  const seeded = saveTasks(first, first.tasks);
  const remaining = seeded.tasks.slice(1);
  const saved = saveTasks(seeded, remaining);
  assert.deepEqual(readTasks().tasks, remaining);
  saveTasks(saved, []);
  assert.equal(store.getItem(key), "[]");
  assert.deepEqual(readTasks(), { tasks: [], raw: "[]" });
});

for (const raw of ["", "[{", "null", '{"tasks":[]}']) {
  test(`malformed or unexpected data ${JSON.stringify(raw)} requires explicit recovery`, t => {
    const store = storage(t, raw);
    const locked = readTasks();
    assert.equal(locked.recovery, "backup");
    assert.ok(locked.error);
    assert.deepEqual(locked.tasks, []);
    assert.equal(saveTasks(locked, [task]), locked);
    assert.deepEqual(store.writes, []);
    assert.equal(store.getItem(key), raw);
    const recovered = recoverTasks(locked);
    assert.deepEqual(store.writes, [backup, key]);
    assert.equal(store.getItem(backup), raw);
    assert.deepEqual(readTasks(), { tasks: [], raw: "[]" });
    assert.equal(saveTasks(recovered, [task]).error, undefined);
    assert.deepEqual(readTasks().tasks, [task]);
  });
}

test("partially valid data preserves readable tasks and the exact original text", t => {
  const raw = JSON.stringify([null, task, { ...task, deadline: "tomorrow" }, { ...task, subtasks: [{}] }], null, 2);
  const store = storage(t, raw);
  store.values.set(backup, "older backup");
  const locked = readTasks();
  assert.deepEqual(locked.tasks, [task]);
  assert.equal(saveTasks(locked, []).recovery, "backup");
  assert.deepEqual(store.writes, []);
  assert.equal(recoverTasks(locked).error, undefined);
  assert.deepEqual(readTasks().tasks, [task]);
  assert.equal(store.getItem(backup), "older backup");
  assert.equal(store.getItem(key + ".backup.2"), raw);
});

test("duplicate task IDs block writes and recovery keeps both tasks with stable IDs", t => {
  const raw = JSON.stringify([task, { ...task, title: "Revisi" }]);
  const store = storage(t, raw);
  const locked = readTasks();
  assert.deepEqual(locked.tasks.map(item => item.title), ["Laporan", "Revisi"]);
  assert.equal(locked.tasks[0].id, task.id);
  assert.notEqual(locked.tasks[1].id, task.id);
  const attempted = saveTasks(locked, [...locked.tasks, { ...task, id: "new" }]);
  assert.equal(attempted.recovery, "backup");
  assert.equal(store.getItem(key), raw);
  assert.deepEqual(store.writes, []);
  assert.equal(recoverTasks(attempted).error, undefined);
  assert.equal(store.getItem(backup), raw);
  assert.deepEqual(readTasks().tasks, locked.tasks);
});

test("duplicate subtask IDs also require recovery", t => {
  const step = { id: "s", title: "Subtugas", done: false };
  const raw = JSON.stringify([{ ...task, subtasks: [step, { ...step, done: true }] }]);
  const store = storage(t, raw);
  const locked = readTasks();
  assert.equal(saveTasks(locked, []).recovery, "backup");
  assert.equal(store.getItem(key), raw);
  recoverTasks(locked);
  const [first, second] = readTasks().tasks[0].subtasks;
  assert.notEqual(first.id, second.id);
  assert.equal(second.done, true);
  assert.equal(store.getItem(backup), raw);
});

test("a failed read locks writes even when storage becomes available again", t => {
  const store = storage(t, JSON.stringify([task]));
  store.unavailable = true;
  const locked = readTasks();
  assert.equal(locked.recovery, "reload");
  assert.deepEqual(locked.tasks, []);
  store.unavailable = false;
  assert.ok(saveTasks(locked, []).error);
  assert.deepEqual(recoverTasks(locked).tasks, [task]);
  assert.deepEqual(store.writes, []);
});

test("changed values cannot be overwritten by a stale save or recovery", t => {
  const store = storage(t, "[]");
  const old = readTasks();
  store.values.set(key, "bad");
  const damaged = readTasks();
  assert.equal(saveTasks(old, [task]).recovery, "reload");
  store.values.set(key, "new value");
  assert.equal(recoverTasks(damaged).recovery, "reload");
  assert.deepEqual(store.writes, []);
  assert.equal(store.getItem(key), "new value");
});

test("quota errors report failure and retain the last saved state for retry", t => {
  const store = storage(t, JSON.stringify([task]));
  store.full = key;
  const failed = saveTasks(readTasks(), []);
  assert.ok(failed.error);
  assert.deepEqual(failed.tasks, [task]);
  assert.deepEqual(readTasks().tasks, [task]);
  store.full = null;
  assert.equal(saveTasks(failed, []).error, undefined);
  assert.deepEqual(readTasks().tasks, []);
});

test("failure at either recovery write leaves the original locked and safely retryable", t => {
  const store = storage(t, "bad");
  store.full = backup;
  const failedBackup = recoverTasks(readTasks());
  assert.deepEqual(store.writes, [backup]);
  assert.equal(failedBackup.recovery, "backup");
  assert.equal(store.getItem(key), "bad");
  store.full = key;
  const failedRepair = recoverTasks(failedBackup);
  assert.equal(failedRepair.recovery, "backup");
  assert.equal(store.getItem(backup), "bad");
  store.full = null;
  assert.ok(saveTasks(failedRepair, [task]).error);
  assert.equal(store.getItem(key), "bad");
  assert.equal(recoverTasks(failedRepair).error, undefined);
  assert.deepEqual(store.writes, [backup, backup, key, key]);
  assert.equal(store.getItem(backup), "bad");
  assert.equal(store.getItem(key), "[]");
});
