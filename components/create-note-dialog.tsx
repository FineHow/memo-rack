"use client";

import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type TextareaHTMLAttributes,
} from "react";
import { Check, Plus, X } from "lucide-react";
import {
  CATEGORIES,
  categoryLabel,
  PRIORITY_COLORS,
  MAX_REMINDER_MINUTES,
  type LaundryTask,
  type Priority,
  type TaskInput,
} from "@/lib/laundry";
import { dispatchLaundry } from "@/lib/laundry-store";
import {
  deadlineSelection,
  initialDeadline,
  resolveDeadline,
} from "@/lib/note-deadline";
import {
  readNoteDraft,
  writeNoteDraft,
  type NoteDraft,
} from "@/lib/note-drafts";
import { useSystemReducedMotion } from "@/lib/use-reduced-motion";
import { DeadlinePicker } from "./deadline-picker";

const priorities = [
  ["urgent", "紧急", "必须尽快处理"],
  ["important", "重要", "应优先完成"],
  ["normal", "普通", "常规待办"],
  ["low", "低优先", "有空再处理"],
] as const;

function DialogHeader({
  title,
  onClose,
  busy,
}: {
  title: string;
  onClose: () => void;
  busy: boolean;
}) {
  return (
    <div className="note-header">
      <h2 id="note-dialog-title">{title}</h2>
      <button
        type="button"
        className="note-close"
        aria-label="关闭弹窗"
        disabled={busy}
        onClick={onClose}
      >
        <X size={19} />
      </button>
    </div>
  );
}

function AutoResizeTextarea(
  props: TextareaHTMLAttributes<HTMLTextAreaElement>,
) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const sizing = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const mirror = sizing.current;
    const textarea = ref.current;
    if (!mirror || !textarea) return;
    const resize = () => {
      textarea.style.height = mirror.offsetHeight + "px";
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(mirror);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="note-textarea-wrap">
      <div aria-hidden="true" ref={sizing} className="note-textarea-mirror">
        {props.value}
        {"\u200b"}
      </div>
      <textarea {...props} ref={ref} rows={3} />
    </div>
  );
}

function PrioritySelector({
  value,
  onChange,
}: {
  value: Priority;
  onChange: (value: Priority) => void;
}) {
  return (
    <fieldset className="note-priority">
      <legend>重要程度</legend>
      <div className="note-priorities">
        {priorities.map(([key, label, description]) => (
          <label key={key} title={description} className={"priority-" + key}>
            <input
              type="radio"
              name="note-priority"
              checked={value === key}
              onChange={() => onChange(key)}
            />
            <span>
              <i aria-hidden="true">
                {value === key && <Check size={11} strokeWidth={2.8} />}
              </i>
              {label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function CategorySelect({
  value,
  onChange,
}: {
  value: LaundryTask["category"];
  onChange: (value: LaundryTask["category"]) => void;
}) {
  return (
    <label className="note-field note-category">
      <span>分类</span>
      <select
        value={value}
        onChange={(event) =>
          onChange(event.target.value as LaundryTask["category"])
        }
      >
        {CATEGORIES.map((category) => (
          <option key={category} value={category}>
            {categoryLabel(category)}
          </option>
        ))}
      </select>
    </label>
  );
}

function DialogFooter({
  editing,
  busy,
  disabled,
  onClose,
}: {
  editing: boolean;
  busy: boolean;
  disabled: boolean;
  onClose: () => void;
}) {
  return (
    <div className="note-footer">
      <button
        type="button"
        className="note-secondary"
        onClick={onClose}
        disabled={busy}
      >
        再想想
      </button>
      <button
        type="submit"
        className="note-primary"
        disabled={disabled || busy}
      >
        {editing ? <Check size={16} /> : <Plus size={17} />}
        {busy ? "正在保存…" : editing ? "保存安排" : "挂上便签"}
      </button>
    </div>
  );
}

function initialNote(
  category: LaundryTask["category"],
  task?: LaundryTask,
): NoteDraft {
  return {
    title: task?.title ?? "",
    note: task?.note ?? "",
    category: task?.category ?? category,
    priority:
      task?.priority ??
      priorities.find(([key]) => PRIORITY_COLORS[key] === task?.color)?.[0] ??
      "normal",
    deadline: initialDeadline(Date.now(), task),
    remindBeforeMinutes: task?.remindBeforeMinutes ?? null,
    originalDeadline: task?.dueAt,
  };
}

export const CreateNoteDialog = memo(function CreateNoteDialog({
  task,
  recentCategory = CATEGORIES[0],
  close,
  notify,
  standalone = false,
  reducedMotion = false,
  defaultReminderMinutes = 5,
}: {
  task?: LaundryTask;
  recentCategory?: LaundryTask["category"] | null;
  close: () => void;
  notify: (message: string) => void;
  standalone?: boolean;
  reducedMotion?: boolean;
  defaultReminderMinutes?: number;
}) {
  const key = task ? "edit:" + task.id : "new";
  const [baseline] = useState(() =>
    initialNote(recentCategory ?? CATEGORIES[0], task),
  );
  const [input, setInput] = useState(baseline);
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  const focus = useRef<HTMLInputElement>(null);
  const modal = useRef<HTMLFormElement>(null);
  const blockSubmit = useRef(false);
  const draftHandled = useRef(false);
  const composing = useRef(false);
  const closingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastInput = useRef(input);
  const systemReducedMotion = useSystemReducedMotion();
  const reduce = systemReducedMotion || reducedMotion;

  useLayoutEffect(() => {
    lastInput.current = input;
  }, [input]);
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    focus.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  useEffect(() => {
    let active = true;
    void readNoteDraft(key)
      .then((value) => {
        if (active) setDraft(value);
      })
      .catch(() => {});
    const saveOnExit = () => {
      const value = lastInput.current;
      if (
        !draftHandled.current &&
        !blockSubmit.current &&
        JSON.stringify(value) !== JSON.stringify(baseline)
      )
        void writeNoteDraft(key, value).catch(() => {});
    };
    window.addEventListener("pagehide", saveOnExit);
    return () => {
      active = false;
      window.removeEventListener("pagehide", saveOnExit);
      if (closingTimer.current) clearTimeout(closingTimer.current);
    };
  }, [key, baseline]);

  function exit() {
    if (reduce) close();
    else {
      setClosing(true);
      closingTimer.current = setTimeout(close, 140);
    }
  }
  function dismiss() {
    if (blockSubmit.current || closing) return;
    draftHandled.current = true;
    if (JSON.stringify(input) !== JSON.stringify(baseline))
      void writeNoteDraft(key, input).catch(() => {});
    exit();
  }
  const existing =
    task &&
    input.originalDeadline === task.dueAt &&
    deadlineSelection(input.deadline) === deadlineSelection(baseline.deadline)
      ? task
      : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (
      blockSubmit.current ||
      closing ||
      composing.current ||
      !input.title.trim()
    )
      return;
    const {
      dueAt,
      allDay,
      deadlineMode,
      durationMinutes,
      error: timeError,
    } = resolveDeadline(input.deadline, Date.now(), existing);
    if (timeError) {
      modal.current
        ?.querySelector(".note-preview")
        ?.scrollIntoView({ block: "nearest" });
      return;
    }
    blockSubmit.current = true;
    setBusy(true);
    setError("");
    const taskInput: TaskInput = {
      title: input.title.trim(),
      note: input.note,
      category: input.category,
      color: PRIORITY_COLORS[input.priority],
      priority: input.priority,
      dueAt,
      allDay,
      deadlineMode,
      durationMinutes,
      companionId: null,
      remindBeforeMinutes: input.remindBeforeMinutes ?? null,
    };
    try {
      await dispatchLaundry({
        type: task ? "update" : "add",
        id: task?.id ?? id,
        input: taskInput,
        restartDeadline: !existing,
      });
      void writeNoteDraft(key, null).catch(() => {});
      notify(task ? "安排已更新" : "新便签已挂好");
      exit();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "保存失败，请再试一次。",
      );
      blockSubmit.current = false;
      setBusy(false);
    }
  }
  function keyboard(event: KeyboardEvent<HTMLFormElement>) {
    if (
      composing.current ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    )
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      const calendar = modal.current?.querySelector<HTMLElement>(
        ".note-calendar:popover-open",
      );
      if (calendar) {
        calendar.hidePopover();
        modal.current
          ?.querySelector<HTMLButtonElement>(".note-date-button")
          ?.focus({ preventScroll: true });
      } else dismiss();
    }
    if (
      event.key === "Enter" &&
      (event.ctrlKey || event.target === focus.current)
    ) {
      event.preventDefault();
      event.currentTarget.requestSubmit();
    } else if (
      event.key === "Enter" &&
      event.target instanceof HTMLInputElement &&
      event.target.type === "text"
    ) {
      event.preventDefault();
    }
    if (event.key !== "Tab") return;
    const available = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        "button, input, textarea, select",
      ),
    ).filter(
      (item) =>
        item.tabIndex >= 0 &&
        !item.matches(":disabled") &&
        !item.closest("[inert]") &&
        item.getClientRects().length,
    );
    const first = available[0],
      last = available.at(-1);
    if (event.shiftKey && event.target === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && event.target === last) {
      event.preventDefault();
      first?.focus();
    }
  }
  return (
    <div
      className="note-backdrop"
      data-closing={closing}
      data-standalone={standalone}
      data-reduced={reduce}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <form
        className="note-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="note-dialog-title"
        noValidate
        ref={modal}
        onSubmit={submit}
        onKeyDown={keyboard}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
      >
        <DialogHeader
          title={task ? "修改便签" : "新建便签"}
          onClose={dismiss}
          busy={busy}
        />
        <div className="note-dialog-content">
          {draft && (
            <div className="note-draft">
              <span>有一份未保存的草稿</span>
              <button
                type="button"
                className="note-inline-button"
                onClick={() => {
                  setInput(draft);
                  setDraft(null);
                  focus.current?.focus({ preventScroll: true });
                }}
              >
                恢复草稿
              </button>
              <button
                type="button"
                className="note-inline-button"
                onClick={() => {
                  setDraft(null);
                  void writeNoteDraft(key, null).catch(() => {});
                }}
              >
                清空草稿
              </button>
            </div>
          )}
          <label className="note-field">
            <span>便签标题</span>
            <input
              ref={focus}
              autoComplete="off"
              required
              maxLength={60}
              placeholder="今天想完成什么？"
              value={input.title}
              onChange={(event) =>
                setInput({ ...input, title: event.target.value })
              }
            />
          </label>
          <label className="note-field">
            <span>任务详情</span>
            <AutoResizeTextarea
              maxLength={500}
              placeholder="具体要做什么？记录步骤、想法或注意事项……"
              value={input.note}
              onChange={(event) =>
                setInput({ ...input, note: event.target.value })
              }
            />
          </label>
          <DeadlinePicker
            value={input.deadline}
            existing={existing}
            onChange={(deadline) =>
              setInput((current) => ({ ...current, deadline }))
            }
          />
          <div className="note-reminder-options">
            <label className="note-field">
              提前提醒
              <select
                value={input.remindBeforeMinutes == null ? "default" : input.remindBeforeMinutes === 0 ? "off" : "custom"}
                onChange={(e) => {
                  const value = e.target.value;
                  setInput({ ...input, remindBeforeMinutes: value === "off" ? 0 : value === "custom" ? 5 : null });
                }}
              >
                <option value="default">默认提前 {defaultReminderMinutes} 分钟</option>
                <option value="off">关闭提前提醒</option>
                <option value="custom">自定义提前时间</option>
              </select>
            </label>
            {input.remindBeforeMinutes != null && input.remindBeforeMinutes !== 0 && (
              <label className="note-field">
                提前分钟数
                <input
                  type="number"
                  min={1}
                  max={MAX_REMINDER_MINUTES}
                  required
                  value={input.remindBeforeMinutes > 0 ? input.remindBeforeMinutes : ""}
                  onChange={(e) => setInput({ ...input, remindBeforeMinutes: e.target.valueAsNumber || -1 })}
                />
              </label>
            )}
          </div>
          <div className="note-meta">
            <PrioritySelector
              value={input.priority}
              onChange={(priority) => setInput({ ...input, priority })}
            />
            <CategorySelect
              value={input.category}
              onChange={(category) => setInput({ ...input, category })}
            />
          </div>
          {error && (
            <p className="note-error note-save-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter
          editing={Boolean(task)}
          busy={busy}
          disabled={!input.title.trim() || closing}
          onClose={dismiss}
        />
      </form>
    </div>
  );
});
