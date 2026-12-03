"use client";

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { dateLabel, localDay, type LaundryTask } from "@/lib/laundry";
import { useClock } from "@/lib/laundry-store";
import {
  DURATION_PRESETS,
  padTime,
  resolveDeadline,
  type DeadlineDraft,
  type TimeFields,
} from "@/lib/note-deadline";

function ChoiceGroup<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  onChange: (value: T) => void;
  label: string;
  className: string;
}) {
  const current = options.findIndex(([key]) => key === value);
  return (
    <div
      className={className}
      role="radiogroup"
      aria-label={label}
      style={
        { "--segment": current, "--segments": options.length } as CSSProperties
      }
      onKeyDown={(event) => {
        const direction = {
          ArrowRight: 1,
          ArrowDown: 1,
          ArrowLeft: -1,
          ArrowUp: -1,
        }[event.key];
        if (
          direction === undefined &&
          event.key !== "Home" &&
          event.key !== "End"
        )
          return;
        event.preventDefault();
        const index =
          direction !== undefined
            ? (current + direction + options.length) % options.length
            : event.key === "Home"
              ? 0
              : options.length - 1;
        onChange(options[index][0]);
        event.currentTarget.querySelectorAll("button")[index]?.focus();
      }}
    >
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={key === value}
          tabIndex={key === value ? 0 : -1}
          onClick={() => onChange(key)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function SegmentedControl<T extends string>(
  props: Omit<Parameters<typeof ChoiceGroup<T>>[0], "className">,
) {
  return <ChoiceGroup {...props} className="note-segments" />;
}

function DurationPresetGroup({
  value,
  onChange,
}: {
  value: DeadlineDraft["preset"];
  onChange: (preset: DeadlineDraft["preset"]) => void;
}) {
  return (
    <ChoiceGroup
      options={DURATION_PRESETS}
      value={value}
      onChange={onChange}
      label="快捷时长"
      className="note-presets"
    />
  );
}

function DurationStepper({
  label,
  value,
  step,
  onChange,
  onStep,
}: {
  label: string;
  value: string;
  step: number;
  onChange: (value: string) => void;
  onStep: (delta: number) => void;
}) {
  return (
    <div className="note-stepper">
      <button
        type="button"
        aria-label={`减少${label}`}
        onClick={() => onStep(-step)}
      >
        −
      </button>
      <input
        aria-label={label}
        role="spinbutton"
        aria-valuenow={Number(value)}
        aria-valuemin={0}
        inputMode="numeric"
        value={value}
        autoComplete="off"
        pattern="[0-9]*"
        onChange={(event) => {
          if (/^\d{0,6}$/.test(event.target.value))
            onChange(event.target.value);
        }}
        onBlur={() => onChange(String(Number(value)))}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          onStep(event.key === "ArrowUp" ? step : -step);
        }}
      />
      <button
        type="button"
        aria-label={`增加${label}`}
        onClick={() => onStep(step)}
      >
        +
      </button>
      <span>{label}</span>
    </div>
  );
}

function TimeInput({
  value,
  onChange,
}: {
  value: TimeFields;
  onChange: (value: TimeFields) => void;
}) {
  const hour = useRef<HTMLInputElement>(null);
  const minute = useRef<HTMLInputElement>(null);
  const renderField = (key: keyof TimeFields, label: string, max: number) => {
    const field = value[key];
    const invalid = field !== "" && Number(field) > max;
    return (
      <input
        aria-label={label}
        aria-invalid={invalid || undefined}
        ref={key === "hour" ? hour : minute}
        value={field}
        inputMode="numeric"
        autoComplete="off"
        placeholder="00"
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          const text = event.target.value;
          if (!/^\d{0,2}$/.test(text)) return;
          onChange({ ...value, [key]: text });
          if (key === "hour" && text.length === 2 && Number(text) <= max)
            requestAnimationFrame(() => {
              if (document.activeElement === hour.current)
                minute.current?.focus();
            });
        }}
        onBlur={() => {
          if (field.length === 1 && !invalid)
            onChange({ ...value, [key]: padTime(Number(field)) });
        }}
        onPaste={(event) => {
          const parts = event.clipboardData
            .getData("text")
            .trim()
            .match(/^(\d{1,2})[:：](\d{2})$|^(\d{2})(\d{2})$/);
          if (!parts) return;
          event.preventDefault();
          onChange({
            hour: padTime(Number(parts[1] ?? parts[3])),
            minute: padTime(Number(parts[2] ?? parts[4])),
          });
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (
            (key === "hour" && event.key === "ArrowRight") ||
            (key === "minute" && event.key === "ArrowLeft")
          ) {
            event.preventDefault();
            (key === "hour" ? minute : hour).current?.focus();
          }
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            const adjusted =
              field === "" || invalid
                ? event.key === "ArrowUp"
                  ? 0
                  : max
                : (Number(field) + (event.key === "ArrowUp" ? 1 : max)) %
                  (max + 1);
            onChange({ ...value, [key]: padTime(adjusted) });
          }
        }}
      />
    );
  };
  return (
    <div className="note-time" role="group" aria-label="24 小时制时间">
      {renderField("hour", "时", 23)}
      <span aria-hidden="true">:</span>
      {renderField("minute", "分", 59)}
    </div>
  );
}

function monthDay(timestamp: number, delta: number, day?: number) {
  const date = new Date(timestamp);
  return new Date(
    date.getFullYear(),
    date.getMonth() + delta,
    day ?? 1,
  ).getTime();
}

function CalendarPopover({
  value,
  today,
  onChange,
}: {
  value: number;
  today: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(value);
  const [month, setMonth] = useState(() => monthDay(value, 0));
  const monthStart = new Date(month);
  const first = localDay(month, -((monthStart.getDay() + 6) % 7)).getTime();
  const todayYear = new Date(today).getFullYear();
  const year = monthStart.getFullYear();
  const choose = (day: number) => {
    onChange(day);
    popup.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  };
  const place = () => {
    const button = trigger.current,
      panel = popup.current;
    if (!button || !panel) return;
    const anchor = button.getBoundingClientRect(),
      bounds = panel.getBoundingClientRect();
    panel.style.left =
      Math.max(8, Math.min(anchor.left, window.innerWidth - bounds.width - 8)) +
      "px";
    panel.style.top =
      Math.max(
        8,
        Math.min(
          window.innerHeight - bounds.height - 8,
          anchor.bottom + bounds.height + 14 <= window.innerHeight
            ? anchor.bottom + 6
            : anchor.top - bounds.height - 6,
        ),
      ) + "px";
  };
  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (open)
      popup.current
        ?.querySelector<HTMLElement>("[data-calendar-focus]")
        ?.focus({ preventScroll: true });
  }, [open, cursor]);

  function navigate(day: number) {
    const next = Math.max(today, day);
    setMonth(monthDay(next, 0));
    setCursor(next);
  }
  function onGridKey(event: KeyboardEvent) {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[
      event.key
    ];
    const weekday = (new Date(cursor).getDay() + 6) % 7;
    let next: number;
    if (delta != null) next = localDay(cursor, delta).getTime();
    else if (event.key === "Home" || event.key === "End")
      next = localDay(
        cursor,
        event.key === "Home" ? -weekday : 6 - weekday,
      ).getTime();
    else if (event.key === "PageUp" || event.key === "PageDown")
      next = monthDay(
        cursor,
        (event.key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : 1),
      );
    else return;
    event.preventDefault();
    navigate(next);
  }
  return (
    <>
      <button
        type="button"
        className="note-date-button"
        ref={trigger}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={id}
        onClick={() => {
          if (open) popup.current?.hidePopover();
          else {
            navigate(value);
            popup.current?.showPopover();
            place();
            setOpen(true);
          }
        }}
      >
        <CalendarDays size={15} />
        {new Date(value).getFullYear() !== todayYear &&
          new Date(value).getFullYear() + "年"}
        {dateLabel(value)}
      </button>
      <div
        ref={popup}
        id={id}
        className="note-calendar"
        role="dialog"
        aria-label="选择截止日期"
        popover="auto"
        onToggle={(event) => setOpen(event.newState === "open")}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            popup.current?.hidePopover();
            trigger.current?.focus({ preventScroll: true });
          }
        }}
      >
        <div className="note-calendar-header">
          <button
            type="button"
            aria-label="上个月"
            disabled={month <= monthDay(today, 0)}
            onClick={() => navigate(monthDay(month, -1))}
          >
            <ChevronLeft size={16} />
          </button>
          <select
            value={year}
            aria-label="年份"
            onChange={(event) =>
              navigate(
                new Date(
                  Number(event.target.value),
                  monthStart.getMonth(),
                  1,
                ).getTime(),
              )
            }
          >
            {Array.from(
              { length: Math.max(11, year - todayYear + 2) },
              (_, i) => todayYear + i,
            ).map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </select>
          <select
            value={monthStart.getMonth()}
            aria-label="月份"
            onChange={(event) =>
              navigate(new Date(year, Number(event.target.value), 1).getTime())
            }
          >
            {Array.from({ length: 12 }, (_, m) => (
              <option
                key={m}
                value={m}
                disabled={year === todayYear && m < new Date(today).getMonth()}
              >
                {m + 1} 月
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-label="下个月"
            onClick={() => navigate(monthDay(month, 1))}
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="note-calendar-grid" onKeyDown={onGridKey}>
          {Array.from("一二三四五六日", (day) => (
            <span key={day}>{day}</span>
          ))}
          {Array.from({ length: 42 }, (_, i) => {
            const day = localDay(first, i);
            const at = day.getTime();
            const visible = day.getMonth() === monthStart.getMonth();
            return (
              <button
                key={at}
                type="button"
                disabled={!visible || at < today}
                data-outside={!visible || undefined}
                data-calendar-focus={at === cursor ? "" : undefined}
                aria-current={at === today ? "date" : undefined}
                aria-pressed={at === value}
                aria-label={dateLabel(at)}
                tabIndex={at === cursor ? 0 : -1}
                onClick={() => choose(at)}
              >
                {day.getDate()}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="note-inline-button"
          onClick={() => navigate(today)}
        >
          回到今天
        </button>
      </div>
    </>
  );
}

function DeadlinePreview({
  result,
  onTomorrow,
}: {
  result: ReturnType<typeof resolveDeadline>;
  onTomorrow: () => void;
}) {
  const { summary, error, canUseTomorrow } = result;
  return (
    <div className="note-preview">
      <span className={error ? "note-error" : ""} aria-live="polite">
        {error || summary}
      </span>
      {canUseTomorrow && (
        <button
          type="button"
          className="note-inline-button"
          onClick={onTomorrow}
        >
          改为明天
        </button>
      )}
    </div>
  );
}

export function DeadlinePicker({
  value,
  onChange,
  existing,
}: {
  value: DeadlineDraft;
  onChange: (value: DeadlineDraft) => void;
  existing?: LaundryTask;
}) {
  const [initialTime] = useState(Date.now);
  const now = useClock() || initialTime;
  const modeViewport = useRef<HTMLDivElement>(null);
  const modeContent = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const viewport = modeViewport.current,
      content = modeContent.current;
    if (!viewport || !content) return;
    const resize = () => {
      viewport.style.height = content.offsetHeight + "px";
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  const today = localDay(now).getTime();
  const custom = value.mode === "duration" && value.preset === "custom";
  const setDuration = (hours: string, minutes: string) => {
    const m = Number(minutes);
    onChange({
      ...value,
      hours: m >= 60 ? String(Number(hours) + Math.floor(m / 60)) : hours,
      minutes: m >= 60 ? String(m % 60) : minutes,
    });
  };
  const stepMinutes = (delta: number) => {
    const total = Math.max(
      0,
      Number(value.hours) * 60 + Number(value.minutes) + delta,
    );
    setDuration(String(Math.floor(total / 60)), String(total % 60));
  };
  const tomorrow = () => onChange({ ...value, day: "tomorrow" });
  return (
    <fieldset className="note-deadline">
      <legend>截止时间</legend>
      <SegmentedControl
        options={[
          ["duration", "快捷计时"],
          ["time", "指定时刻"],
          ["date", "指定日期"],
        ]}
        label="截止时间模式"
        value={value.mode}
        onChange={(mode) => onChange({ ...value, mode })}
      />
      <div className="note-mode-viewport" ref={modeViewport}>
        <div className="note-mode-content" ref={modeContent}>
          <div className="note-mode" key={value.mode}>
            {value.mode === "duration" && (
              <>
                <DurationPresetGroup
                  value={value.preset}
                  onChange={(preset) => onChange({ ...value, preset })}
                />
                <div className="note-custom" data-open={custom} inert={!custom}>
                  <div>
                    <div className="note-stepper-row">
                      <DurationStepper
                        label="小时"
                        value={value.hours}
                        step={1}
                        onChange={(hours) => setDuration(hours, value.minutes)}
                        onStep={(delta) =>
                          setDuration(
                            String(Math.max(0, Number(value.hours) + delta)),
                            value.minutes,
                          )
                        }
                      />
                      <DurationStepper
                        label="分钟"
                        value={value.minutes}
                        step={5}
                        onChange={(minutes) =>
                          setDuration(value.hours, minutes)
                        }
                        onStep={stepMinutes}
                      />
                    </div>
                  </div>
                </div>
              </>
            )}
            {value.mode === "time" && (
              <div className="note-time-row">
                <SegmentedControl
                  options={[
                    ["today", "今天"],
                    ["tomorrow", "明天"],
                  ]}
                  label="日期"
                  value={value.day}
                  onChange={(day) => onChange({ ...value, day })}
                />
                <TimeInput
                  value={value.time}
                  onChange={(time) => onChange({ ...value, time })}
                />
              </div>
            )}
            {value.mode === "date" && (
              <div className="note-time-row">
                <CalendarPopover
                  value={value.date}
                  today={today}
                  onChange={(date) => onChange({ ...value, date })}
                />
                <TimeInput
                  value={value.dateTime}
                  onChange={(dateTime) => onChange({ ...value, dateTime })}
                />
              </div>
            )}
          </div>
        </div>
      </div>
      <DeadlinePreview
        result={resolveDeadline(value, now, existing)}
        onTomorrow={tomorrow}
      />
    </fieldset>
  );
}
