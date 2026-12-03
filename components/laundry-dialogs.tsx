"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Clock3, X } from "lucide-react";
import {
  categoryLabel,
  deadlineLabel,
  memoTime,
  type LaundryTask,
} from "@/lib/laundry";
import { dispatchLaundry } from "@/lib/laundry-store";

export function Modal({
  title,
  close,
  children,
  className = "",
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    const focusable = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], input:not(:disabled), select, textarea, [tabindex="0"]',
        ) ?? [],
      ).filter(
        (element) =>
          element.getClientRects().length && !element.matches(":disabled"),
      );
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
      if (event.key === "Tab") {
        const items = focusable(),
          first = items[0],
          last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [close]);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        className={`modal ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={ref}
      >
        <div className="modal-heading">
          <span className="eyebrow">晾一晾便签</span>
          <button className="icon-button" onClick={close} aria-label="关闭弹窗">
            <X size={18} />
          </button>
        </div>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}
export function TaskDetail({
  task,
  now,
  close,
  edit,
  notify,
}: {
  task: LaundryTask;
  now: number;
  close: () => void;
  edit: () => void;
  notify: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function act(type: "complete" | "cancel") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await dispatchLaundry({ type, id: task.id });
      notify(type === "complete" ? "便签已完成" : "已取消安排");
      close();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "操作失败，请再试一次",
      );
      setBusy(false);
    }
  }
  return (
    <Modal title={task.title} close={close} className="task-detail">
      <div
        className="detail-paper"
        style={{ backgroundImage: `url(/memo-pads/${task.color}.png)` }}
      >
        <span>{categoryLabel(task.category)}</span>
        <strong>{task.title}</strong>
      </div>
      <p className="detail-countdown">
        <Clock3 size={16} />
        {now ? memoTime(task, now) : "—"}
      </p>
      {now > 0 &&
        !task.allDay &&
        (task.deadlineMode == null || task.deadlineMode === "duration") && (
          <p className="muted">{deadlineLabel(task, now)}</p>
        )}
      {task.note && <p className="detail-note">{task.note}</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="note-detail-actions">
        <button
          className="button primary full-width"
          disabled={busy}
          onClick={() => act("complete")}
        >
          <Check size={17} />
          完成便签
        </button>
        <button className="button full-width" onClick={edit} disabled={busy}>
          修改便签
        </button>
        <button
          className="button full-width"
          onClick={() => act("cancel")}
          disabled={busy}
        >
          取消安排
        </button>
      </div>
    </Modal>
  );
}
