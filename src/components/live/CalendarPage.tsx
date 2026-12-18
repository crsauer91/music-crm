import { useCallback, useEffect, useMemo, useState } from "react";
import type { Gig, Task } from "../../db/schema";
import * as live from "../../data/liveRepo";
import { errorMessage, saveTextAs } from "../../api";
import { addDays, conflictLabels, formatDay, formatTime, monthGrid, shiftMonth, statusLabels } from "../../lib/live";
import { buildIcs, type IcsEvent } from "../../lib/ics";
import { formatMoney } from "../../lib/money";
import { today } from "../common";
import { StatusPill, gigLabel, useLiveRefs, type LiveRefs } from "./common";
import { GigDrawer } from "./GigDrawer";

type View = "month" | "agenda";

interface DayItem {
  key: string;
  kind: "gig" | "task" | "deposit";
  label: string;
  gig?: Gig;
  task?: Task;
}

function itemsByDay(refs: LiveRefs, tasks: Task[], showTasks: boolean): Map<string, DayItem[]> {
  const out = new Map<string, DayItem[]>();
  const push = (d: string, item: DayItem) => out.set(d, [...(out.get(d) ?? []), item]);
  for (const g of refs.gigs) {
    if (g.status === "cancelled") continue;
    push(g.playOn, { key: `g-${g.id}`, kind: "gig", label: `${g.setAt ? `${formatTime(g.setAt)} ` : ""}${gigLabel(g, refs.organizations)}`, gig: g });
    if (g.depositCents && g.depositDueOn && !g.depositReceivedOn) {
      push(g.depositDueOn, { key: `d-${g.id}`, kind: "deposit", label: `Deposit ${formatMoney(g.depositCents, g.currency)} due: ${gigLabel(g, refs.organizations)}`, gig: g });
    }
  }
  if (showTasks) for (const t of tasks) if (t.dueOn && !t.doneAt) push(t.dueOn, { key: `t-${t.id}`, kind: "task", label: t.title, task: t });
  return out;
}

export function CalendarPage() {
  const refs = useLiveRefs();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [view, setView] = useState<View>("month");
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [showTasks, setShowTasks] = useState(true);
  const [open, setOpen] = useState<{ id: string | null; date?: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTasks = useCallback(() => live.listTasks().then(setTasks), []);
  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const byDay = useMemo(() => (refs ? itemsByDay(refs, tasks, showTasks) : new Map<string, DayItem[]>()), [refs, tasks, showTasks]);
  if (!refs) return <div className="page">Loading…</div>;

  const now = today();
  const weeks = monthGrid(month);
  const conflictsThisMonth = refs.gigs.filter((g) => g.playOn.startsWith(month) && refs.conflicts.get(g.id)?.kind === "double_booked").length;

  async function exportIcs() {
    setError(null);
    setMsg(null);
    const from = addDays(now, -30);
    const events: IcsEvent[] = [];
    for (const g of refs!.gigs) {
      if (g.playOn < from) continue;
      const org = g.venueId ? refs!.organizations.find((o) => o.id === g.venueId) : undefined;
      const details = [
        `Status: ${statusLabels[g.status]}`,
        g.loadInAt && `Load-in ${formatTime(g.loadInAt)}`,
        g.doorsAt && `Doors ${formatTime(g.doorsAt)}`,
        g.setAt && `Set ${formatTime(g.setAt)}${g.setMinutes ? ` (${g.setMinutes} min)` : ""}`,
        g.billing,
        g.notes,
      ]
        .filter(Boolean)
        .join("\n");
      events.push({
        uid: `gig-${g.id}@musiccrm`,
        title: `${g.status === "hold" || g.status === "inquiry" ? `[${statusLabels[g.status]}] ` : ""}${gigLabel(g, refs!.organizations)}`,
        date: g.playOn,
        start: g.setAt,
        minutes: g.setMinutes ?? 90,
        location: org ? [org.name, org.address, org.city, org.region].filter(Boolean).join(", ") : [g.venueName, g.city].filter(Boolean).join(", "),
        description: details,
        status: g.status === "cancelled" ? "CANCELLED" : g.status === "hold" || g.status === "inquiry" ? "TENTATIVE" : "CONFIRMED",
      });
      if (g.depositCents && g.depositDueOn && !g.depositReceivedOn) {
        events.push({ uid: `deposit-${g.id}@musiccrm`, title: `Deposit due: ${gigLabel(g, refs!.organizations)}`, date: g.depositDueOn });
      }
    }
    for (const t of tasks) if (t.dueOn && !t.doneAt && t.dueOn >= from) events.push({ uid: `task-${t.id}@musiccrm`, title: `☐ ${t.title}`, date: t.dueOn, start: t.dueTime, minutes: 30, description: t.notes });
    try {
      const path = await saveTextAs(`Music CRM calendar ${now}.ics`, buildIcs(events), "ics");
      if (path) setMsg(`Saved ${events.length} events to ${path}. Open it to add them to Apple Calendar, Outlook or Google Calendar (Settings > Import). Export again after changes; events update in place.`);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const agendaDays = [...byDay.keys()].filter((d) => d >= now).sort().slice(0, 120);

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <div className="page-head">
          <h1>Calendar</h1>
          <div className="row">
            <div className="segmented" role="group" aria-label="View">
              <button className={view === "month" ? "active" : ""} onClick={() => setView("month")}>
                Month
              </button>
              <button className={view === "agenda" ? "active" : ""} onClick={() => setView("agenda")}>
                List
              </button>
            </div>
            <button onClick={exportIcs}>Export .ics…</button>
            <button className="primary" onClick={() => setOpen({ id: null })}>
              New gig
            </button>
          </div>
        </div>
        <div className="card row filters">
          {view === "month" && (
            <>
              <button aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>
                ←
              </button>
              <strong className="month-title">{new Date(`${month}-01T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</strong>
              <button aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}>
                →
              </button>
              <button onClick={() => setMonth(now.slice(0, 7))}>Today</button>
            </>
          )}
          <label className="check">
            <input type="checkbox" checked={showTasks} onChange={(e) => setShowTasks(e.target.checked)} />
            Show tasks
          </label>
          {conflictsThisMonth > 0 && <span className="conflict conflict-double_booked">⚠ {conflictsThisMonth} double-booked shows this month</span>}
        </div>
        {msg && <p className="notice">{msg}</p>}
        {error && <p className="error">{error}</p>}

        {view === "month" ? (
          <div className="cal" role="grid" aria-label="Month">
            {weeks[0].map((d) => (
              <div key={`h-${d}`} className="cal-head">
                {new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" })}
              </div>
            ))}
            {weeks.flat().map((d) => {
              const items = byDay.get(d) ?? [];
              const clash = items.some((i) => i.gig && i.kind === "gig" && refs.conflicts.get(i.gig.id)?.kind === "double_booked");
              return (
                <div key={d} className={`cal-day ${d.slice(0, 7) !== month ? "other" : ""} ${d === now ? "today" : ""} ${clash ? "clash" : ""}`} role="gridcell">
                  <div className="cal-num">
                    <span>{Number(d.slice(8))}</span>
                    <button className="cal-add" aria-label={`New gig on ${d}`} title="New gig on this date" onClick={() => setOpen({ id: null, date: d })}>
                      +
                    </button>
                  </div>
                  {items.map((i) =>
                    i.kind === "task" ? (
                      <div key={i.key} className="cal-item cal-task" title={i.label}>
                        ☐ {i.label}
                      </div>
                    ) : (
                      <button
                        key={i.key}
                        className={`cal-item ${i.kind === "deposit" ? "cal-deposit" : `gs-${i.gig!.status}`} ${i.kind === "gig" && refs.conflicts.has(i.gig!.id) ? "cal-conflict" : ""}`}
                        title={`${i.label}${i.kind === "gig" ? ` (${statusLabels[i.gig!.status]})` : ""}${i.kind === "gig" && refs.conflicts.get(i.gig!.id) ? ` · ${conflictLabels[refs.conflicts.get(i.gig!.id)!.kind]}` : ""}`}
                        onClick={() => setOpen({ id: i.gig!.id })}
                      >
                        {i.kind === "gig" && refs.conflicts.has(i.gig!.id) ? "⚠ " : ""}
                        {i.label}
                      </button>
                    ),
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <section className="card">
            {agendaDays.length === 0 && <p className="muted">Nothing coming up.</p>}
            {agendaDays.map((d) => (
              <div key={d} className="agenda-day">
                <h3>{d === now ? "Today" : formatDay(d, d.slice(0, 4) !== now.slice(0, 4))}</h3>
                <ul className="timeline">
                  {byDay.get(d)!.map((i) => (
                    <li key={i.key}>
                      {i.kind === "gig" ? <StatusPill status={i.gig!.status} /> : <span className="pill">{i.kind === "task" ? "Task" : "Deposit"}</span>}
                      {i.gig ? (
                        <button className="link" onClick={() => setOpen({ id: i.gig!.id })}>
                          {i.label}
                        </button>
                      ) : (
                        <span>{i.label}</span>
                      )}
                      {i.kind === "gig" && refs.conflicts.get(i.gig!.id) && <span className="conflict">⚠ {conflictLabels[refs.conflicts.get(i.gig!.id)!.kind]}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}
      </div>
      {open && (
        <GigDrawer
          key={open.id ?? `new-${open.date ?? ""}`}
          id={open.id}
          refs={refs}
          defaults={{ playOn: open.date }}
          onClose={() => setOpen(null)}
          onChanged={(id) => {
            setOpen(id ? { id } : null);
            loadTasks();
          }}
          onOpenGig={(id) => setOpen({ id })}
        />
      )}
    </div>
  );
}
