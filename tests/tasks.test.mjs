import assert from "node:assert/strict";
import test from "node:test";
import { countdown, deadlineLabel, seedTasks, snoozeTime, urgency } from "../src/lib/tasks.ts";
import { phase } from "../src/tenggat-banner/phase.ts";

test("banner switches at local time boundaries", () => {
  for (const [hour, before, after] of [
    [5, "night", "morning"], [11, "morning", "day"],
    [15, "day", "evening"], [18, "evening", "night"],
  ]) {
    assert.equal(phase(new Date(2027, 0, 1, hour - 1, 59)), before);
    assert.equal(phase(new Date(2027, 0, 1, hour)), after);
  }
});

test("urgency includes both 24 h and 72 h in the warning period", () => {
  const now = new Date(2027, 0, 1, 12);
  for (const [minutes, tone] of [
    [-1, "critical"], [1439, "critical"], [1440, "warning"], [4320, "warning"], [4321, "safe"],
  ]) {
    assert.equal(urgency(+now + minutes * 60_000, now), tone);
  }
  assert.equal(countdown(+now - 60_000, now), "Terlambat 1 menit");
  assert.equal(countdown(+now, now), "Jatuh tempo sekarang");
});

test("relative demo deadlines and Indonesian labels cross the year locally", () => {
  const now = new Date(2027, 11, 31, 14);
  const tasks = seedTasks(now);
  assert.equal(countdown(tasks[0].deadline, now), "5 jam 30 menit lagi");
  assert.deepEqual(tasks.map(task => deadlineLabel(task.deadline, now)), ["Hari ini", "Besok", "5 Jan"]);
  assert.deepEqual(tasks.map(task => task.subtasks.filter(step => step.done).length), [3, 1, 2]);
  const lateStart = new Date(2027, 11, 31, 23);
  assert.equal(deadlineLabel(seedTasks(lateStart)[1].deadline, lateStart), "Besok");
});

test("snooze uses local 08:00 even on a leap day", () => {
  const now = new Date(2028, 1, 28, 23, 15);
  assert.equal(snoozeTime("hour", now), +new Date(2028, 1, 29, 0, 15));
  assert.equal(snoozeTime("tomorrow", now), +new Date(2028, 1, 29, 8));
});
