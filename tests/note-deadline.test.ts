import { describe, expect, it } from "vitest";
import {
  applyCommand,
  EMPTY_LAUNDRY,
  memoTime,
  type TaskInput,
} from "@/lib/laundry";
import { initialDeadline, resolveDeadline } from "@/lib/note-deadline";
import { scheduleBlocks } from "@/lib/note-schedule";
import { reminderPhase } from "@/lib/reminders";

const midnight = new Date(2026, 11, 4).getTime();
const now = midnight - 5 * 60000;
const base: TaskInput = {
  title: "交片",
  note: "逐条核对字幕",
  category: "工作",
  priority: "normal",
  color: "blue",
  dueAt: midnight,
};

describe("便签截止时间与排期", () => {
  it("全天任务在本地零点逾期，零点前不触发临期提醒", () => {
    const draft = initialDeadline(now);
    const { dueAt, allDay, deadlineMode, durationMinutes } = resolveDeadline(
      draft,
      now,
    );
    expect(dueAt).toBe(midnight);
    const state = applyCommand(
      EMPTY_LAUNDRY,
      {
        type: "add",
        id: "a",
        input: { ...base, dueAt, allDay, deadlineMode, durationMinutes },
      },
      now,
    );
    expect(memoTime(state.tasks[0], now)).toBe("今天全天");
    expect(reminderPhase(state.tasks[0], state, midnight - 1)).toBe("normal");
    expect(reminderPhase(state.tasks[0], state, midnight)).toBe("overdue");
    expect(state.tasks[0].completedAt).toBeNull();
  });

  it("倒计时从保存起算，预览明确提示跨日", () => {
    const selected = { ...initialDeadline(now), preset: "30" } as const;
    const { dueAt, allDay, deadlineMode, durationMinutes, summary } =
      resolveDeadline(selected, now);
    expect(summary).toBe("预计明天 00:25 截止");
    const saved = applyCommand(
      EMPTY_LAUNDRY,
      {
        type: "add",
        id: "a",
        input: { ...base, dueAt, allDay, deadlineMode, durationMinutes },
      },
      now + 60000,
    );
    expect(saved.tasks[0].dueAt).toBe(midnight + 26 * 60000);
  });

  it("今天的过期时刻可改为明天，非法时分不会被修正", () => {
    const draft = {
      ...initialDeadline(now),
      mode: "time",
      time: { hour: "21", minute: "30" },
    } as const;
    expect(resolveDeadline(draft, now).canUseTomorrow).toBe(true);
    expect(resolveDeadline({ ...draft, day: "tomorrow" }, now).dueAt).toBe(
      new Date(2026, 11, 4, 21, 30).getTime(),
    );
    expect(
      resolveDeadline({ ...draft, time: { hour: "25", minute: "30" } }, now)
        .error,
    ).toMatch(/有效时刻/);
  });

  it("修改到期时间重置旧提醒，修改详情保留原截止时间", () => {
    const state = applyCommand(
      EMPTY_LAUNDRY,
      { type: "add", id: "a", input: base },
      now,
    );
    const overdue = applyCommand(
      state,
      { type: "reminded", id: "a", phase: "overdue", interval: 60 },
      midnight,
    );
    const titleOnly = applyCommand(
      overdue,
      { type: "update", id: "a", input: { ...base, note: "第二版" } },
      midnight,
    );
    expect(titleOnly.tasks[0].dueAt).toBe(midnight);
    expect(titleOnly.tasks[0].lastReminderPhase).toBe("overdue");
    const moved = applyCommand(
      titleOnly,
      {
        type: "update",
        id: "a",
        restartDeadline: true,
        input: { ...base, deadlineMode: "duration", durationMinutes: 60 },
      },
      midnight,
    );
    expect(moved.tasks[0]).toMatchObject({
      dueAt: midnight + 3600000,
      nextReminderAt: 0,
      cooldownUntil: 0,
    });
    expect(reminderPhase(moved.tasks[0], moved, midnight)).toBe("normal");
  });

  it("重叠任务合并显示，保留完成状态，忽略已取消任务", () => {
    const at = (hour: number) => midnight + hour * 3600000;
    const rows = [
      { id: "a", createdAt: at(6), dueAt: at(8), completedAt: at(7) },
      { id: "b", createdAt: at(6), dueAt: at(10), completedAt: null },
      {
        id: "c",
        createdAt: at(8),
        dueAt: at(15),
        completedAt: null,
        cancelledAt: at(9),
      },
      { id: "d", createdAt: at(10), dueAt: at(12), completedAt: null },
    ].map((row) => ({ ...base, ...row }));
    const blocks = scheduleBlocks(rows, at(0), at(24));
    expect(
      blocks.map(({ start, end, tasks }) => [
        start,
        end,
        tasks.map((task) => task.id),
      ]),
    ).toEqual([
      [at(6), at(10), ["b", "a"]],
      [at(10), at(12), ["d"]],
    ]);
    expect(blocks[0].tasks[1].completedAt).toBe(at(7));
  });
});
