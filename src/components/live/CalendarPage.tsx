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
import * as cat from "../../data/catalogRepo";
import { agreementTypeLabels, releaseStatusLabels, releaseTypeLabels } from "../../lib/catalog";
import { agreementPaid } from "../catalog/AgreementsPage";

type View = "month" | "agenda";

interface DayItem {
  key: string;
  kind: "gig" | "task" | "deposit" | "release" | "agreement";
  label: string;
  gig?: Gig;
  task?: Task;
  /** Release or agreement id. */
  refId?: string;
}

interface CatalogDates {
  releases: cat.Release[];
  agreements: cat.Agreement[];
  paid: Map<string, number>;
}

/** Agreement dates worth seeing on a calendar: renewal, end, payment due and the notice deadline. */
export function agreementDates(a: cat.Agreement, paidCents = 0): { key: string; on: string; label: string }[] {
  if (a.status === "expired" || a.status === "terminated") return [];
  const out: { key: string; on: string; label: string }[] = [];
  const pivot = a.renewalOn ?? a.endOn;
  if (pivot && a.noticeDays && (a.status === "signed" || a.status === "active")) out.push({ key: "notice", on: addDays(pivot, -a.noticeDays), label: `Notice deadline: ${a.title}` });
  if (a.renewalOn) out.push({ key: "renewal", on: a.renewalOn, label: `Renews: ${a.title}` });
  if (a.endOn && !a.autoRenews) out.push({ key: "end", on: a.endOn, label: `Ends: ${a.title}` });
  if (a.paymentDueOn && a.feeCents && paidCents < a.feeCents) out.push({ key: "payment", on: a.paymentDueOn, label: `Payment ${formatMoney(a.feeCents, a.currency)} due: ${a.title}` });
  return out;
}

function itemsByDay(refs: LiveRefs, tasks: Task[], showTasks: boolean, catalog: CatalogDates): Map<string, DayItem[]> {
  const out = new Map<string, DayItem[]>();
  const push = (d: string, item: DayItem) => out.set(d, [...(out.get(d) ?? []), item]);
  for (const g of refs.gigs) {
    if (g.status === "cancelled") continue;
    push(g.playOn, { key: `g-${g.id}`, kind: "gig", label: `${g.setAt ? `${formatTime(g.setAt)} ` : ""}${gigLabel(g, refs.organizations)}`, gig: g });
    if (g.depositCents && g.depositDueOn && !g.depositReceivedOn) {
      push(g.depositDueOn, { key: `d-${g.id}`, kind: "deposit", label: `Deposit ${formatMoney(g.depositCents, g.currency)} due: ${gigLabel(g, refs.organizations)}`, gig: g });
    }
  }
  for (const r of catalog.releases) {
    if (r.releaseOn && r.status !== "cancelled") push(r.releaseOn, { key: `r-${r.id}`, kind: "release", label: `Release: ${r.title}`, refId: r.id });
  }
  for (const a of catalog.agreements) for (const d of agreementDates(a, catalog.paid.get(a.id))) push(d.on, { key: `a-${a.id}-${d.key}`, kind: "agreement", label: d.label, refId: a.id });
  if (showTasks) for (const t of tasks) if (t.dueOn && !t.doneAt) push(t.dueOn, { key: `t-${t.id}`, kind: "task", label: t.title, task: t });
  return out;
}

export function CalendarPage({ onOpenRelease, onOpenAgreement }: { onOpenRelease: (id: string) => void; onOpenAgreement: (id: string) => void }) {
  const refs = useLiveRefs();
  const [catalog, setCatalog] = useState<CatalogDates>({ releases: [], agreements: [], paid: new Map() });
  useEffect(() => {
    Promise.all([cat.listReleases(), cat.listAgreements(), cat.catalogMoney(), cat.agreementRoyaltyMoney()])
      .then(([releases, agreements, money, royaltyMoney]) => setCatalog({ releases, agreements, paid: agreementPaid({ agreements, money, royaltyMoney }) }))
      .catch(() => {});
  }, []);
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

  const byDay = useMemo(() => (refs ? itemsByDay(refs, tasks, showTasks, catalog) : new Map<string, DayItem[]>()), [refs, tasks, showTasks, catalog]);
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
    for (const r of catalog.releases) {
      if (!r.releaseOn || r.releaseOn < from) continue;
      events.push({
        uid: `release-${r.id}@musiccrm`,
        title: `${r.status === "cancelled" ? "[Cancelled] " : ""}Release: ${r.title}`,
        date: r.releaseOn,
        description: [`${releaseTypeLabels[r.type]} · ${releaseStatusLabels[r.status]}`, r.presaveUrl, r.notes].filter(Boolean).join("\n"),
        status: r.status === "cancelled" ? "CANCELLED" : r.status === "planning" ? "TENTATIVE" : "CONFIRMED",
      });
    }
    for (const a of catalog.agreements)
      for (const d of agreementDates(a, catalog.paid.get(a.id))) if (d.on >= from) events.push({ uid: `agreement-${a.id}-${d.key}@musiccrm`, title: d.label, date: d.on, description: agreementTypeLabels[a.type] });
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
                    i.kind === "release" || i.kind === "agreement" ? (
                      <button key={i.key} className={`cal-item cal-${i.kind}`} title={i.label} onClick={() => (i.kind === "release" ? onOpenRelease(i.refId!) : onOpenAgreement(i.refId!))}>
                        {i.label}
                      </button>
                    ) : i.kind === "task" ? (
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
                      {i.kind === "gig" ? <StatusPill status={i.gig!.status} /> : <span className="pill">{{ task: "Task", deposit: "Deposit", release: "Release", agreement: "Agreement" }[i.kind]}</span>}
                      {i.refId ? (
                        <button className="link" onClick={() => (i.kind === "release" ? onOpenRelease(i.refId!) : onOpenAgreement(i.refId!))}>
                          {i.label}
                        </button>
                      ) : i.gig ? (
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
