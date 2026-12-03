import {
  clockLabel,
  localDay,
  namedDay,
  type DeadlineMode,
  type LaundryTask,
} from "./laundry";

export const DURATION_PRESETS = [
  ["30", "30 分钟"],
  ["60", "1 小时"],
  ["180", "3 小时"],
  ["300", "5 小时"],
  ["allDay", "今天全天"],
  ["custom", "自定义"],
] as const;
export type TimeFields = { hour: string; minute: string };
export type DeadlineDraft = {
  mode: DeadlineMode;
  preset: (typeof DURATION_PRESETS)[number][0];
  hours: string;
  minutes: string;
  day: "today" | "tomorrow";
  time: TimeFields;
  date: number;
  dateTime: TimeFields;
};
export const padTime = (n: number) => String(n).padStart(2, "0");
export function validTime({ hour, minute }: TimeFields) {
  return (
    /^\d{1,2}$/.test(hour) &&
    /^\d{1,2}$/.test(minute) &&
    Number(hour) <= 23 &&
    Number(minute) <= 59
  );
}
const timeFields = (date: Date): TimeFields => ({
  hour: padTime(date.getHours()),
  minute: padTime(date.getMinutes()),
});
export function initialDeadline(
  now: number,
  task?: LaundryTask,
): DeadlineDraft {
  const today = localDay(now).getTime();
  const tomorrow = localDay(now, 1).getTime();
  const lastMinuteToday = localDay(now, 1);
  lastMinuteToday.setMinutes(-1);
  const defaultTime = Math.min(
    lastMinuteToday.getTime(),
    (Math.floor(now / 1800000) + 1) * 1800000,
  );
  const due = task ? new Date(task.dueAt) : null;
  const dueDay = due ? localDay(due.getTime()).getTime() : tomorrow;
  const fitsTime = dueDay === today || dueDay === tomorrow;
  const minutes = task?.durationMinutes;
  const preset = DURATION_PRESETS.find(([key]) => key === String(minutes));
  return {
    mode:
      !task || task.allDay || minutes
        ? "duration"
        : task.deadlineMode === "time" && fitsTime
          ? "time"
          : "date",
    preset:
      task?.allDay || !task
        ? "allDay"
        : (preset?.[0] ?? (minutes ? "custom" : "allDay")),
    hours: String(minutes ? Math.floor(minutes / 60) : 1),
    minutes: String(minutes ? minutes % 60 : 0),
    day: due && dueDay === tomorrow ? "tomorrow" : "today",
    time: timeFields(due && fitsTime ? due : new Date(defaultTime)),
    date: dueDay,
    dateTime: due ? timeFields(due) : { hour: "18", minute: "00" },
  };
}

// Inactive modes keep their own values but must not cause an existing timer to restart.
export function deadlineSelection(value: DeadlineDraft) {
  if (value.mode === "duration")
    return value.preset === "custom"
      ? [
          value.mode,
          value.preset,
          Number(value.hours),
          Number(value.minutes),
        ].join("/")
      : [value.mode, value.preset].join("/");
  const fields = value.mode === "time" ? value.time : value.dateTime;
  return [
    value.mode,
    value.mode === "time" ? value.day : value.date,
    validTime(fields) ? Number(fields.hour) : fields.hour,
    validTime(fields) ? Number(fields.minute) : fields.minute,
  ].join("/");
}

export function resolveDeadline(
  value: DeadlineDraft,
  now: number,
  existing?: LaundryTask,
) {
  const allDay = existing
    ? Boolean(existing.allDay)
    : value.mode === "duration" && value.preset === "allDay";
  const relative = !existing && value.mode === "duration" && !allDay;
  const durationMinutes =
    existing?.durationMinutes ??
    (relative
      ? value.preset === "custom"
        ? Number(value.hours) * 60 + Number(value.minutes)
        : Number(value.preset)
      : null);
  let dueAt = existing?.dueAt ?? 0;
  let error = "";
  let canUseTomorrow = false;
  if (!existing) {
    if (allDay) dueAt = localDay(now, 1).getTime();
    else if (relative) {
      dueAt = now + durationMinutes! * 60000;
      if (!Number.isSafeInteger(durationMinutes) || durationMinutes! < 1)
        error = "计时至少需要 1 分钟。";
      else if (dueAt > 253402214400000) error = "计时时长超过可设置范围。";
    } else {
      const fields = value.mode === "time" ? value.time : value.dateTime;
      if (!validTime(fields))
        error = "请输入有效时刻（小时 00–23，分钟 00–59）。";
      else {
        const day =
          value.mode === "time"
            ? localDay(now, value.day === "tomorrow" ? 1 : 0)
            : new Date(value.date);
        dueAt = day.setHours(Number(fields.hour), Number(fields.minute), 0, 0);
        if (
          day.getHours() !== Number(fields.hour) ||
          day.getMinutes() !== Number(fields.minute)
        )
          error = "这个时刻在本地时区不存在，请选择其他时刻。";
        else if (dueAt <= now) {
          canUseTomorrow = value.mode === "time" && value.day === "today";
          error = canUseTomorrow
            ? "该时间已过，改为明天？"
            : "截止时间需要晚于现在。";
        }
      }
    }
  }
  const day = !error && namedDay(allDay ? dueAt - 1 : dueAt, now);
  const summary = error
    ? ""
    : allDay
      ? `${day}全天 · 当天结束前完成`
      : `${relative ? "预计" : ""}${day} ${clockLabel(dueAt)} 截止`;
  return {
    dueAt,
    allDay,
    durationMinutes,
    error,
    canUseTomorrow,
    summary,
    deadlineMode: existing ? (existing.deadlineMode ?? null) : value.mode,
  };
}
