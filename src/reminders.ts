// Task reminders: while the app is open, checks every minute for tasks whose
// reminder time has passed and shows an OS notification (and an in-app
// banner). Each task is reminded once; changing its due date re-arms it.
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { listTasks, markNotified } from "./data/liveRepo";
import { remindersDue } from "./lib/live";
import type { Task } from "./db/schema";

let permission: Promise<boolean> | null = null;

function ensurePermission(): Promise<boolean> {
  permission ??= (async () => {
    try {
      if (await isPermissionGranted()) return true;
      return (await requestPermission()) === "granted";
    } catch {
      return false;
    }
  })();
  return permission;
}

export async function notificationState(): Promise<"granted" | "denied" | "unknown"> {
  try {
    return (await isPermissionGranted()) ? "granted" : "denied";
  } catch {
    return "unknown";
  }
}

export async function checkReminders(now = new Date()): Promise<Task[]> {
  const due = remindersDue(await listTasks(), now);
  if (due.length === 0) return [];
  await markNotified(due.map((t) => t.id));
  if (await ensurePermission()) {
    try {
      if (due.length > 3) sendNotification({ title: "Music CRM", body: `${due.length} tasks are due, starting with: ${due[0].title}` });
      else for (const t of due) sendNotification({ title: "Music CRM reminder", body: t.title });
    } catch {
      // The in-app banner still shows them.
    }
  }
  return due;
}

/** Starts the reminder loop. Returns a function that stops it. */
export function startReminders(onFired: (tasks: Task[]) => void): () => void {
  const tick = () => {
    checkReminders()
      .then((t) => t.length && onFired(t))
      .catch(() => {});
  };
  const first = window.setTimeout(tick, 5_000);
  const timer = window.setInterval(tick, 60_000);
  return () => {
    window.clearTimeout(first);
    window.clearInterval(timer);
  };
}
