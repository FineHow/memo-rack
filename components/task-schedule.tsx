"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import {
  categoryLabel, clockLabel, dateLabel, deadlineLabel, localDay, type LaundryTask,
} from "@/lib/laundry";
import { dispatchLaundry } from "@/lib/laundry-store";
import { scheduleDay } from "@/lib/note-schedule";
import { Modal } from "./laundry-dialogs";

export function TaskSchedule({
  tasks, now, openTask, notify,
}: {
  tasks: LaundryTask[];
  now: number;
  openTask: (id: string) => void;
  notify: (message: string) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const first = now ? localDay(now, offset).getTime() : 0;
  const second = now ? localDay(now, offset + 1).getTime() : 0;
  const end = now ? localDay(now, offset + 2).getTime() : 0;
  const days = useMemo(() => first
    ? [{ start: first, slots: scheduleDay(tasks, first, second) },
       { start: second, slots: scheduleDay(tasks, second, end) }]
    : [], [tasks, first, second, end]);
  const initialSlot = days[0]?.slots.findIndex((slot) => slot.length > 0) ?? -1;
  const anchor = useRef(0);
  useEffect(() => {
    anchor.current = initialSlot >= 0 ? initialSlot : offset === 0 ? new Date(now).getHours() + 1 : 8;
  }, [now, offset, initialSlot]);
  useEffect(() => {
    const container = scroll.current;
    const row = container?.querySelector<HTMLElement>('[data-slot="' + anchor.current + '"]');
    if (container && row) container.scrollTop = Math.max(0, row.offsetTop - 28);
  }, [first, offset]);

  const close = useCallback(() => setSelected(null), []);
  const detail = tasks.find((task) => task.id === selected);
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
        <h2><CalendarDays size={18} />便签排期</h2>
        <div className="schedule-nav">
          <button type="button" className="icon-button" aria-label="前两天" onClick={() => setOffset(offset - 2)}>
            <ChevronLeft size={17} />
          </button>
          <button type="button" className="note-inline-button" onClick={() => setOffset(0)}>今天</button>
          <button type="button" className="icon-button" aria-label="后两天" onClick={() => setOffset(offset + 2)}>
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      <div className="schedule-days">
        <span>时间</span>
        {days.map((day, i) => (
          <div key={day.start}>
            <strong>{offset === 0 ? i === 0 ? "今天" : "明天" : dateLabel(day.start)}</strong>
            {offset === 0 && <small>{dateLabel(day.start)}</small>}
          </div>
        ))}
      </div>
      <div className="schedule-scroll" ref={scroll} tabIndex={0} role="region" aria-label="排期时间轴">
        {days.length > 0 && (
          <div className="schedule-grid">
            {Array.from({ length: 25 }, (_, i) => (
              <div className="schedule-row" data-slot={i} key={i}>
                <span className="schedule-hour">{i === 0 ? "全天" : String(i - 1).padStart(2, "0") + ":00"}</span>
                {days.map((day) => (
                  <div className="schedule-day" key={day.start}>
                    {i === 0 && !day.slots.some((slot) => slot.length) && <span className="schedule-empty">当天暂无安排</span>}
                    {day.slots[i].map((task) => {
                      const done = task.completedAt !== null;
                      const time = task.allDay ? "全天" : clockLabel(task.dueAt) + " 截止";
                      return (
                        <button
                          key={task.id}
                          type="button"
                          className={"schedule-block " + (done ? "schedule-completed" : "color-" + task.color)}
                          onClick={() => {
                            if (!done) openTask(task.id);
                            else { setError(""); setSelected(task.id); }
                          }}
                        >
                          <strong className={done ? "schedule-done-title" : ""}>{task.title}</strong>
                          <small>{time}{done ? " · 已完成" : ""}</small>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
      {detail && (
        <Modal title={detail.title} close={close} className="schedule-detail">
          <div className="schedule-detail-row schedule-detail-done">
            <div><small>{categoryLabel(detail.category)} · {deadlineLabel(detail, now)} · 已完成</small></div>
            <button className="button" type="button" disabled={busy} onClick={() => restore(detail)}>
              <RotateCcw size={14} />撤销完成
            </button>
          </div>
          {detail.note && <p className="detail-note">{detail.note}</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
        </Modal>
      )}
    </section>
  );
}
