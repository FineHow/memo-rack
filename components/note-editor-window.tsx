"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useClock, useLaundry } from "@/lib/laundry-store";
import { CreateNoteDialog } from "./create-note-dialog";
import { TaskDetail } from "./laundry-dialogs";

const subscribe = () => () => {};
const search = () => window.location.search;
const serverSearch = () => null;
const noToast = () => {};

export function NoteEditorWindow() {
  const { state, ready, error } = useLaundry();
  const query = useSyncExternalStore(subscribe, search, serverSearch);
  const [closed, setClosed] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const id = new URLSearchParams(query ?? "").get("desktopWindow");
    if (!id || !/^[a-f0-9]{12}$/.test(id)) return;
    const title = document.title;
    document.title = `${title} [${id}]`;
    const restore = () => { document.title = title; };
    const timer = window.setTimeout(restore, 10500);
    return () => {
      window.clearTimeout(timer);
      restore();
    };
  }, [query]);
  const close = useCallback(() => {
    setClosed(true);
    window.close();
  }, []);
  if (query === null) return null;
  const params = new URLSearchParams(query);
  const detail = params.get("detail");
  const id = detail || params.get("task");
  const task = state.tasks.find(
    (item) => item.id === id && item.completedAt === null && !item.cancelledAt,
  );
  if (closed || !ready || (id && !task)) {
    return (
      <main className="note-window-message">
        {closed ? (
          <Link className="button" href="/" prefetch={false}>
            返回便签看板
          </Link>
        ) : (
          <p role="status">
            {error || (ready ? "这张便签已收起。" : "正在打开便签…")}
          </p>
        )}
      </main>
    );
  }
  if (detail && task && !editing)
    return (
      <main className="note-window">
        <WindowTaskDetail
          task={task}
          close={close}
          edit={() => setEditing(true)}
        />
      </main>
    );
  return (
    <main className="note-window">
      <CreateNoteDialog
        task={task}
        recentCategory={state.recentCategory}
        defaultReminderMinutes={state.settings.urgentMinutes}
        reducedMotion={state.settings.reducedMotion}
        standalone
        close={close}
        notify={noToast}
      />
    </main>
  );
}

function WindowTaskDetail(
  props: Omit<Parameters<typeof TaskDetail>[0], "now" | "notify">,
) {
  return <TaskDetail {...props} now={useClock()} notify={noToast} />;
}
