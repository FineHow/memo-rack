import type { LaundryTask } from "./laundry";

export type ScheduleBlock = {
  start: number;
  end: number;
  tasks: LaundryTask[];
};

export function scheduleBlocks(
  tasks: LaundryTask[],
  start: number,
  end: number,
) {
  const blocks: ScheduleBlock[] = [];
  const parts = tasks
    .filter((task) => !task.cancelledAt)
    .map((task) => ({
      task,
      start: Math.max(start, Math.min(task.createdAt, task.dueAt)),
      end: Math.min(
        end,
        Math.max(task.dueAt, Math.min(task.createdAt, task.dueAt) + 1),
      ),
    }))
    .filter((part) => part.start < part.end)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  for (const part of parts) {
    const previous = blocks.at(-1);
    if (previous && part.start < previous.end) {
      previous.end = Math.max(previous.end, part.end);
      previous.tasks.push(part.task);
    } else {
      blocks.push({ start: part.start, end: part.end, tasks: [part.task] });
    }
  }
  return blocks;
}
