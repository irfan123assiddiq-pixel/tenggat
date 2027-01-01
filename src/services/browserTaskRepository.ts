import { readTasks, recoverTasks, saveTasks, type DemoData } from "../lib/demoStore";
import type { TaskRepository } from "./taskRepository";

export function browserTaskRepository(): TaskRepository {
  let data: DemoData;
  function opened(snapshot: DemoData) {
    data = snapshot.raw === null && !snapshot.error ? saveTasks(snapshot, snapshot.tasks) : snapshot;
    return data;
  }
  return {
    async open() { return opened(readTasks()); },
    async recover() { return opened(recoverTasks(data)); },
    async change(action, task) {
      const next = data.tasks.filter(item => item.id !== task.id);
      if (action !== "delete") next.push(task);
      data = saveTasks(data, next);
      return data;
    },
  };
}
