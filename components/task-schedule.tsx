"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from "lucide-react";
import {
  categoryLabel,
  clockLabel,
  dateLabel,
  deadlineLabel,
  localDay,
  type LaundryTask,
} from "@/lib/laundry";
import { dispatchLaundry } from "@/lib/laundry-store";
import { scheduleBlocks } from "@/lib/note-schedule";
import { Modal } from "./laundry-dialogs";

const hour = 3600000;
const rowHeight = 52;

export function TaskSchedule({
  tasks,
  now,
  openTask,
  notify,
}: {
  tasks: LaundryTask[];
  now: number;
  openTask: (id: string) => void;
  notify: (message: string) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<{
    ids: string[];
    period: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const first = now ? localDay(now, offset).getTime() : 0;
  const second = now ? localDay(now, offset + 1).getTime() : 0;
  const end = now ? localDay(now, offset + 2).getTime() : 0;
  const hours = Math.max((second - first) / hour, (end - second) / hour);
  const days = useMemo(
    () =>
      first
        ? [
            [first, second],
            [second, end],
          ].map(([start, next]) => ({
            start,
            end: next,
            blocks: scheduleBlocks(tasks, start, next),
          }))
        : [],
    [tasks, first, second, end],
  );
  const initialHour = days.length
    ? Math.min(
        24,
        ...days.flatMap((day) =>
          day.blocks.map((block) =>
            Math.floor((block.start - day.start) / hour),
          ),
        ),
      )
    : 24;
  const anchor = useRef({ now, initialHour });
  useEffect(() => {
    anchor.current = { now, initialHour };
  }, [now, initialHour]);
  useEffect(() => {
    const { now, initialHour } = anchor.current;
    if (scroll.current)
      scroll.current.scrollTop =
        Math.max(
          0,
          initialHour < 24
            ? initialHour - 1
            : offset === 0
              ? new Date(now).getHours() - 1
              : 7,
        ) * rowHeight;
  }, [first, offset]);

  const close = useCallback(() => {
    setSelected(null);
  }, []);
  const details = tasks.filter((task) => selected?.ids.includes(task.id));
  async function restore(task: LaundryTask) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await dispatchLaundry({ type: "restore", id: task.id });
      notify("已撤销完成，便签已挂回");
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法恢复便签");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="collected-panel schedule-panel">
      <div className="panel-heading">
        <h2>
          <CalendarDays size={18} />
          便签排期
        </h2>
        <div className="schedule-nav">
          <button
            type="button"
            className="icon-button"
            aria-label="前两天"
            onClick={() => setOffset(offset - 2)}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            type="button"
            className="note-inline-button"
            onClick={() => setOffset(0)}
          >
            今天
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="后两天"
            onClick={() => setOffset(offset + 2)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      <div className="schedule-days">
        <span>时间</span>
        {days.map((day, i) => (
          <div key={day.start}>
            <strong>
              {offset === 0
                ? i === 0
                  ? "今天"
                  : "明天"
                : dateLabel(day.start)}
            </strong>
            {offset === 0 && <small>{dateLabel(day.start)}</small>}
          </div>
        ))}
      </div>
      <div
        className="schedule-scroll"
        ref={scroll}
        tabIndex={0}
        role="region"
        aria-label="排期时间轴"
      >
        <div className="schedule-grid" style={{ height: hours * rowHeight }}>
          <div className="schedule-hours" aria-hidden="true">
            {Array.from({ length: hours }, (_, i) => (
              <span key={i} style={{ top: i * rowHeight }}>
                {clockLabel(first + i * hour)}
              </span>
            ))}
          </div>
          {days.map((day) => (
            <div className="schedule-day" key={day.start}>
              {!day.blocks.length && (
                <span className="schedule-empty">当天暂无安排</span>
              )}
              {day.blocks.map((block) => {
                const last =
                  block.end === day.end ? "24:00" : clockLabel(block.end);
                const period = `${clockLabel(block.start)}–${last}`;
                const firstTask = block.tasks[0];
                const allDone = block.tasks.every(
                  (task) => task.completedAt !== null,
                );
                const compact =
                  ((block.end - block.start) * rowHeight) / hour < 27;
                const label =
                  firstTask.title +
                  (block.tasks.length > 1
                    ? ` · +${block.tasks.length - 1}`
                    : "");
                return (
                  <button
                    key={firstTask.id}
                    type="button"
                    className={
                      "schedule-block " +
                      (allDone
                        ? "schedule-completed"
                        : block.tasks.length === 1
                          ? "color-" + firstTask.color
                          : "schedule-group")
                    }
                    data-compact={compact}
                    style={{
                      top: ((block.start - day.start) * rowHeight) / hour,
                      height: ((block.end - block.start) * rowHeight) / hour,
                    }}
                    aria-label={`${label}，${period}${allDone ? "，已完成" : ""}`}
                    title={`${period} · ${label}`}
                    onClick={() => {
                      if (
                        block.tasks.length === 1 &&
                        firstTask.completedAt === null
                      )
                        openTask(firstTask.id);
                      else {
                        setError("");
                        setSelected({
                          ids: block.tasks.map((task) => task.id),
                          period,
                        });
                      }
                    }}
                  >
                    <strong
                      className={
                        firstTask.completedAt !== null
                          ? "schedule-done-title"
                          : ""
                      }
                    >
                      {label}
                    </strong>
                    <small>{period}</small>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {selected && (
        <Modal
          title={selected.period + " 的安排"}
          close={close}
          className="schedule-detail"
        >
          {details.map((task) => (
            <div
              className={
                "schedule-detail-row" +
                (task.completedAt !== null ? " schedule-detail-done" : "")
              }
              key={task.id}
            >
              <div>
                <strong>{task.title}</strong>
                <small>
                  {categoryLabel(task.category)} · {deadlineLabel(task, now)}
                  {task.completedAt !== null && " · 已完成"}
                </small>
              </div>
              {task.completedAt !== null ? (
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={() => restore(task)}
                >
                  <RotateCcw size={14} />
                  撤销完成
                </button>
              ) : (
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    close();
                    openTask(task.id);
                  }}
                >
                  查看
                </button>
              )}
            </div>
          ))}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </Modal>
      )}
    </section>
  );
}
