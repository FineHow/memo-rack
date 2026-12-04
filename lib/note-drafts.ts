import type { LaundryTask, Priority } from "./laundry";
import type { DeadlineDraft } from "./note-deadline";

export type NoteDraft = {
  title: string;
  note: string;
  category: LaundryTask["category"];
  priority: Priority;
  remindBeforeMinutes?: number | null;
  deadline: DeadlineDraft;
  originalDeadline?: number;
};

const storageKey = (key: string) => "clothesline-note-draft/" + key;
const nativeToken = () =>
  document.querySelector<HTMLMetaElement>('meta[name="clothesline-native"]')
    ?.content;

export async function readNoteDraft(key: string): Promise<NoteDraft | null> {
  const token = nativeToken();
  if (token) {
    const response = await fetch(
      "/api/note-drafts?key=" + encodeURIComponent(key),
      {
        headers: { "X-Clothesline-Token": token },
        cache: "no-store",
      },
    ).catch(() => null);
    if (response?.ok) return response.json();
  }
  const raw = localStorage.getItem(storageKey(key));
  return raw ? JSON.parse(raw) : null;
}

export async function writeNoteDraft(key: string, draft: NoteDraft | null) {
  const token = nativeToken();
  // The same call also runs on pagehide when the desktop window is closed by Windows.
  try {
    if (draft) localStorage.setItem(storageKey(key), JSON.stringify(draft));
    else localStorage.removeItem(storageKey(key));
  } catch (error) {
    if (!token) throw error;
  }
  if (!token) return;
  const response = await fetch("/api/note-drafts", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Clothesline-Token": token,
    },
    body: JSON.stringify({ key, draft }),
    keepalive: true,
  });
  if (!response.ok) throw new Error("暂时无法同步草稿。");
}
