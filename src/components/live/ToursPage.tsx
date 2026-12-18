import { useCallback, useEffect, useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import type { Task, Tour } from "../../db/schema";
import * as live from "../../data/liveRepo";
import { errorMessage } from "../../api";
import { centsToPlain, currencies as currencyList, parseMoney } from "../../lib/money";
import { dealPay, emptyMoney, formatDay, tourPerformance } from "../../lib/live";
import { Field, orNull } from "../common";
import { Money } from "../money/common";
import { ConflictBadge, StatusPill, exportTourSheet, gigCapacity, gigLabel, useLiveRefs, type LiveRefs } from "./common";
import { GigDrawer, TourSheetSection } from "./GigDrawer";
import { TaskList } from "./TaskList";

export function ToursPage({ initialOpen }: { initialOpen?: string | null } = {}) {
  const refs = useLiveRefs();
  const [open, setOpen] = useState<string | "new" | null>(initialOpen ?? null);
  const [gigOpen, setGigOpen] = useState<string | "new" | null>(null);

  const stats = useMemo(() => {
    const m = new Map<string, { shows: number; first: string | null; last: string | null; deal: number; net: number; expense: number }>();
    if (!refs) return m;
    for (const t of refs.tours) {
      const gs = refs.gigs.filter((g) => g.tourId === t.id && g.status !== "cancelled");
      const money = gs.map((g) => refs.money.get(g.id) ?? emptyMoney);
      m.set(t.id, {
        shows: gs.length,
        first: gs[0]?.playOn ?? null,
        last: gs.at(-1)?.playOn ?? null,
        deal: gs.filter((g) => g.currency === t.currency).reduce((s, g) => s + dealPay(g).cents, 0),
        net: money.reduce((s, x) => s + x.netCents, 0),
        expense: money.reduce((s, x) => s + x.expenseCents, 0),
      });
    }
    return m;
  }, [refs]);

  if (!refs) return <div className="page">Loading…</div>;
  const tour = open && open !== "new" ? refs.tours.find((t) => t.id === open) : undefined;

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <div className="page-head">
          <h1>Tours</h1>
          <button className="primary" onClick={() => setOpen("new")}>
            New tour
          </button>
        </div>
        <section className="card">
          {refs.tours.length === 0 ? (
            <p className="muted">Group shows into a run or tour to see dates, budget, results and one Tour Sheet for the whole run.</p>
          ) : (
            <table className="clickable">
              <thead>
                <tr>
                  <th>Tour</th>
                  <th>Dates</th>
                  <th className="num">Shows</th>
                  <th className="num">Deals</th>
                  <th className="num">Spent / budget</th>
                  <th className="num">Net so far</th>
                </tr>
              </thead>
              <tbody>
                {refs.tours.map((t) => {
                  const s = stats.get(t.id)!;
                  const start = t.startOn ?? s.first;
                  const end = t.endOn ?? s.last;
                  return (
                    <tr key={t.id} className={open === t.id ? "selected" : ""} onClick={() => setOpen(t.id)}>
                      <td>{t.name}</td>
                      <td className="when">{start ? `${formatDay(start, true)}${end && end !== start ? ` to ${formatDay(end, true)}` : ""}` : ""}</td>
                      <td className="num">{s.shows}</td>
                      <td className="num">
                        <Money cents={s.deal} currency={t.currency} />
                      </td>
                      <td className={`num ${t.budgetCents && s.expense > t.budgetCents ? "overdue" : ""}`}>
                        <Money cents={s.expense} currency={t.currency} />
                        {t.budgetCents ? (
                          <>
                            {" / "}
                            <Money cents={t.budgetCents} currency={t.currency} />
                          </>
                        ) : null}
                      </td>
                      <td className="num">
                        <Money cents={s.net} currency={t.currency} colored />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>
      {gigOpen ? (
        <GigDrawer
          key={gigOpen}
          id={gigOpen === "new" ? null : gigOpen}
          refs={refs}
          defaults={{ tourId: tour?.id ?? null }}
          onClose={() => setGigOpen(null)}
          onChanged={(id) => setGigOpen(id)}
          onOpenGig={(id) => setGigOpen(id)}
        />
      ) : (
        open && (
          <TourDrawer
            key={open}
            tour={tour ?? null}
            refs={refs}
            onClose={() => setOpen(null)}
            onChanged={async (id) => {
              await refs.reload();
              setOpen(id);
            }}
            onOpenGig={setGigOpen}
          />
        )
      )}
    </div>
  );
}

function TourDrawer({
  tour,
  refs,
  onClose,
  onChanged,
  onOpenGig,
}: {
  tour: Tour | null;
  refs: LiveRefs;
  onClose: () => void;
  onChanged: (id: string | null) => void;
  onOpenGig: (id: string | "new") => void;
}) {
  const [f, setF] = useState({
    name: tour?.name ?? "",
    startOn: tour?.startOn ?? "",
    endOn: tour?.endOn ?? "",
    budget: tour?.budgetCents ? centsToPlain(tour.budgetCents) : "",
    currency: tour?.currency ?? "USD",
    notes: tour?.notes ?? "",
  });
  const [tasks, setTasks] = useState<Task[]>([]);
  const [error, setError] = useState<string | null>(null);
  const loadTasks = useCallback(() => (tour ? live.tasksFor("tour", tour.id).then(setTasks) : Promise.resolve()), [tour]);
  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const gigs = tour ? refs.gigs.filter((g) => g.tourId === tour.id) : [];
  const perf = tour
    ? tourPerformance(
        gigs.map((g) => ({ ...g, label: gigLabel(g, refs.organizations), capacity: gigCapacity(g, refs.profiles) })),
        refs.money,
        tour.currency,
        true,
      )
    : null;

  async function save() {
    setError(null);
    if (!f.name.trim()) return setError("Give the tour a name.");
    const budget = f.budget.trim() ? parseMoney(f.budget) : null;
    if (f.budget.trim() && (budget === null || budget < 0)) return setError("Budget: enter an amount such as 5000.");
    try {
      const id = await live.saveTour(tour?.id ?? null, { name: f.name.trim(), startOn: orNull(f.startOn), endOn: orNull(f.endOn), budgetCents: budget, currency: f.currency, notes: orNull(f.notes) });
      onChanged(id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function remove() {
    if (!tour) return;
    if (!(await ask(`Delete the tour "${tour.name}"? Its ${gigs.length} gigs are kept as one-off shows.`, { title: "Delete tour", kind: "warning" }))) return;
    await live.deleteTour(tour.id);
    onChanged(null);
  }

  return (
    <aside className="drawer" aria-label="Tour">
      <div className="drawer-head">
        <h2>{tour ? tour.name : "New tour"}</h2>
        <button className="close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="grid-form">
        <Field label="Name" wide>
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus={!tour} placeholder="e.g. Winter run 2027" />
        </Field>
        <Field label="Starts">
          <input type="date" value={f.startOn} onChange={(e) => setF({ ...f, startOn: e.target.value })} />
        </Field>
        <Field label="Ends">
          <input type="date" value={f.endOn} onChange={(e) => setF({ ...f, endOn: e.target.value })} />
        </Field>
        <Field label="Budget (expenses)">
          <input inputMode="decimal" value={f.budget} placeholder="0.00" onChange={(e) => setF({ ...f, budget: e.target.value })} />
        </Field>
        <Field label="Currency">
          <select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
            {[...new Set([f.currency, ...currencyList])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Notes" wide>
          <textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row" style={{ marginTop: "0.75rem" }}>
        <button className="primary" onClick={save}>
          {tour ? "Save" : "Create tour"}
        </button>
        {tour && (
          <button className="danger" onClick={remove}>
            Delete
          </button>
        )}
      </div>

      {tour && perf && (
        <>
          <div className="drawer-section">
            <h3>Shows</h3>
            {gigs.length === 0 && <p className="muted small">No shows yet.</p>}
            <ul className="timeline">
              {gigs.map((g) => (
                <li key={g.id}>
                  <span className="when">{formatDay(g.playOn)}</span>
                  <button className="link" onClick={() => onOpenGig(g.id)}>
                    {gigLabel(g, refs.organizations)}
                  </button>
                  <StatusPill status={g.status} />
                  <ConflictBadge conflict={refs.conflicts.get(g.id)} />
                </li>
              ))}
            </ul>
            <button style={{ marginTop: "0.5rem" }} onClick={() => onOpenGig("new")}>
              Add a show to this tour
            </button>
          </div>
          <div className="drawer-section">
            <h3>Results so far</h3>
            <ul className="counts">
              <li>
                <strong>
                  <Money cents={perf.dealCents} currency={tour.currency} />
                </strong>
                <span className="muted small">owed under deals</span>
              </li>
              <li>
                <strong>
                  <Money cents={perf.incomeCents} currency={tour.currency} />
                </strong>
                <span className="muted small">income</span>
              </li>
              <li>
                <strong className={tour.budgetCents && perf.expenseCents > tour.budgetCents ? "overdue" : ""}>
                  <Money cents={perf.expenseCents} currency={tour.currency} />
                </strong>
                <span className="muted small">spent{tour.budgetCents ? ` of ${centsToPlain(tour.budgetCents)} budget` : ""}</span>
              </li>
              <li>
                <strong>
                  <Money cents={perf.netCents} currency={tour.currency} colored />
                </strong>
                <span className="muted small">net</span>
              </li>
            </ul>
            {perf.otherCurrency > 0 && <p className="muted small">{perf.otherCurrency} shows in other currencies are not in these totals.</p>}
            <p className="muted small">Link expenses such as van rental or hotels to a show (from the show's Settlement section, or a transaction's "Linked to" box) to count them here.</p>
          </div>
          <div className="drawer-section">
            <h3>Tour tasks</h3>
            <TaskList tasks={tasks} onChanged={loadTasks} link={{ type: "tour", id: tour.id }} />
          </div>
          <TourSheetSection
            label="Tour Sheet"
            help="One printable sheet for the whole run: an overview of dates, then a page section per show with times, venue specs, contacts and rider. It opens in your browser, where Print > Save as PDF makes the PDF."
            onExport={(withMoney) => {
              const range = perf.rows.length ? `${formatDay(perf.rows[0].playOn, true)} to ${formatDay(perf.rows.at(-1)!.playOn, true)}` : undefined;
              return exportTourSheet(gigs, refs, tour.name, range, withMoney);
            }}
          />
        </>
      )}
    </aside>
  );
}
