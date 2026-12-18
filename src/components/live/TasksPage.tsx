import { useCallback, useEffect, useMemo, useState } from "react";
import type { Task } from "../../db/schema";
import * as live from "../../data/liveRepo";
import { addDays } from "../../lib/live";
import { today } from "../common";
import { gigLabel, useLiveRefs } from "./common";
import { TaskList } from "./TaskList";
import { notificationState } from "../../reminders";
import { listAgreements, listReleases } from "../../data/catalogRepo";

export function TasksPage() {
  const refs = useLiveRefs();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [showDone, setShowDone] = useState(false);
  const [notif, setNotif] = useState<string | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    Promise.all([listReleases(), listAgreements()])
      .then(([rs, as]) => setNames(new Map([...rs.map((r) => [r.id, r.title] as const), ...as.map((a) => [a.id, a.title] as const)])))
      .catch(() => {});
  }, []);
  const load = useCallback(() => live.listTasks().then(setTasks), []);
  useEffect(() => {
    load();
    notificationState().then(setNotif);
  }, [load]);

  const describe = useMemo(() => {
    if (!refs) return () => null;
    return (t: Task): string | null => {
      if (!t.linkId) return null;
      switch (t.linkType) {
        case "gig": {
          const g = refs.gigs.find((x) => x.id === t.linkId);
          return g ? gigLabel(g, refs.organizations) : null;
        }
        case "tour":
          return refs.tours.find((x) => x.id === t.linkId)?.name ?? null;
        case "contact":
          return refs.contacts.find((x) => x.id === t.linkId)?.name ?? null;
        case "organization":
          return refs.organizations.find((x) => x.id === t.linkId)?.name ?? null;
        case "release":
        case "agreement":
          return names.get(t.linkId) ?? null;
        default:
          return null;
      }
    };
  }, [refs, names]);

  const now = today();
  const week = addDays(now, 7);
  const open = tasks.filter((t) => !t.doneAt);
  const groups: [string, Task[]][] = [
    ["Overdue", open.filter((t) => t.dueOn && t.dueOn < now)],
    ["Today", open.filter((t) => t.dueOn === now)],
    ["Next 7 days", open.filter((t) => t.dueOn && t.dueOn > now && t.dueOn <= week)],
    ["Later", open.filter((t) => t.dueOn && t.dueOn > week)],
    ["No date", open.filter((t) => !t.dueOn)],
  ];
  const done = tasks
    .filter((t) => t.doneAt)
    .sort((a, b) => b.doneAt!.localeCompare(a.doneAt!))
    .slice(0, 30);

  return (
    <div className="page">
      <div className="page-head">
        <h1>Tasks</h1>
        <label className="check">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
          Show recently done
        </label>
      </div>
      <p className="muted small">
        Reminders pop up at the task's time, or 9 AM on the day, while Music CRM is open. Anything overdue is listed when the app starts.
        {notif === "denied" && " Notifications are turned off for Music CRM in your system settings, so reminders only show inside the app."}
      </p>
      <section className="card">
        <h2>Add a task</h2>
        <TaskList tasks={[]} onChanged={load} />
      </section>
      {groups.map(([name, list]) =>
        list.length === 0 ? null : (
          <section className="card" key={name}>
            <h2 className={name === "Overdue" ? "overdue" : ""}>
              {name} <span className="muted small">{list.length}</span>
            </h2>
            <TaskList tasks={list} onChanged={load} describe={describe} addRow={false} />
          </section>
        ),
      )}
      {open.length === 0 && <p className="muted">Nothing to do. Open a gig and choose "Add advance checklist" to plan a show.</p>}
      {showDone && done.length > 0 && (
        <section className="card">
          <h2>Done</h2>
          <TaskList tasks={done} onChanged={load} describe={describe} addRow={false} />
        </section>
      )}
    </div>
  );
}
