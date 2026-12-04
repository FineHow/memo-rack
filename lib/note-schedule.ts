import type { LaundryTask } from "./laundry";

export function scheduleDay(
  tasks: LaundryTask[],
  start: number,
  end: number,
) {
  const slots = Array.from({ length: 25 }, () => [] as LaundryTask[]);
  for (const task of tasks) {
    const deadline = task.dueAt - (task.allDay ? 1 : 0);
    if (task.cancelledAt || deadline < start || deadline >= end) continue;
    slots[task.allDay ? 0 : new Date(deadline).getHours() + 1].push(task);
  }
  for (const slot of slots) slot.sort((a, b) => a.dueAt - b.dueAt || a.createdAt - b.createdAt);
  return slots;
}
