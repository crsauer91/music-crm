import { useMemo, useState } from "react";
import { formatDay, tourPerformance } from "../../lib/live";
import { formatMoney } from "../../lib/money";
import { BarList, Money, PeriodPicker, makePeriod, type Period } from "../money/common";
import { StatusPill, gigCapacity, gigLabel, useLiveRefs } from "./common";
import { GigDrawer } from "./GigDrawer";

export function TourPerformancePage() {
  const refs = useLiveRefs();
  const [tourId, setTourId] = useState("");
  const [period, setPeriod] = useState<Period>(() => makePeriod("last_12"));
  const [upcoming, setUpcoming] = useState(false);
  const [currencyPick, setCurrencyPick] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const tour = refs?.tours.find((t) => t.id === tourId);
  const gigs = useMemo(() => {
    if (!refs) return [];
    return refs.gigs.filter((g) =>
      tourId ? (tourId === "none" ? !g.tourId : g.tourId === tourId) : period.key === "all" || (g.playOn >= period.from && g.playOn <= period.to),
    );
  }, [refs, tourId, period]);

  const currencies = useMemo(() => {
    const count = new Map<string, number>();
    gigs.forEach((g) => count.set(g.currency, (count.get(g.currency) ?? 0) + 1));
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  }, [gigs]);
  const currency = currencyPick && currencies.includes(currencyPick) ? currencyPick : (tour?.currency ?? currencies[0] ?? "USD");

  const perf = useMemo(
    () => (refs ? tourPerformance(gigs.map((g) => ({ ...g, label: gigLabel(g, refs.organizations), capacity: gigCapacity(g, refs.profiles) })), refs.money, currency, upcoming) : null),
    [refs, gigs, currency, upcoming],
  );

  if (!refs || !perf) return <div className="page muted">Loading…</div>;
  const net = perf.rows.filter((r) => r.currency === currency).map((r) => ({ key: r.id, label: `${formatDay(r.playOn)} ${r.label}`, cents: r.money.netCents }));

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <h1>Tour Performance</h1>
        <section className="card filters row">
          <select aria-label="Tour" value={tourId} onChange={(e) => setTourId(e.target.value)}>
            <option value="">All shows in a period</option>
            <option value="none">One-off shows (no tour)</option>
            {refs.tours.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          {!tourId && <PeriodPicker value={period} onChange={setPeriod} />}
          {currencies.length > 1 && (
            <select aria-label="Currency" value={currency} onChange={(e) => setCurrencyPick(e.target.value)}>
              {currencies.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
          <label className="check">
            <input type="checkbox" checked={upcoming} onChange={(e) => setUpcoming(e.target.checked)} />
            Include shows not played yet
          </label>
        </section>
        {perf.otherCurrency > 0 && <p className="muted small">{perf.otherCurrency} shows in other currencies are listed but not in the money totals.</p>}

        <div className="kpis kpis-4">
          <div className="card kpi">
            <span className="muted">Shows</span>
            <strong>{perf.shows}</strong>
            <span className="muted small">{perf.attendance.toLocaleString()} people</span>
          </div>
          <div className="card kpi">
            <span className="muted">Average fill</span>
            <strong>{perf.avgFillPct !== null ? `${perf.avgFillPct}%` : "–"}</strong>
            <span className="muted small">tickets and comps over capacity</span>
          </div>
          <div className="card kpi">
            <span className="muted">Income</span>
            <strong>{formatMoney(perf.incomeCents, currency)}</strong>
            <span className="muted small">deals worth {formatMoney(perf.dealCents, currency)}</span>
          </div>
          <div className="card kpi">
            <span className="muted">Net after expenses</span>
            <strong className={perf.netCents < 0 ? "overdue" : "ok-text"}>{formatMoney(perf.netCents, currency)}</strong>
            <span className="muted small">
              spent {formatMoney(perf.expenseCents, currency)}
              {tour?.budgetCents ? ` of ${formatMoney(tour.budgetCents, currency)} budget` : ""}
            </span>
          </div>
        </div>

        {perf.shows === 0 ? (
          <section className="card">
            <p className="muted">No played shows here yet. Mark shows Played or Paid on the Gigs board, enter tickets sold, and link fees and expenses to see results.</p>
          </section>
        ) : (
          <>
            <div className="two-col">
              <section className="card">
                <h2>Net by show</h2>
                <BarList items={net} currency={currency} tone="in" />
              </section>
              <section className="card">
                <h2>Net by city</h2>
                <BarList items={perf.byCity} currency={currency} tone="in" />
              </section>
            </div>
            <section className="card">
              <h2>Shows</h2>
              <table className="clickable">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Show</th>
                    <th>Status</th>
                    <th className="num">Attendance</th>
                    <th className="num">Fill</th>
                    <th className="num">Ticket gross</th>
                    <th className="num">Deal</th>
                    <th className="num">Income</th>
                    <th className="num">Expenses</th>
                    <th className="num">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {perf.rows.map((r) => (
                    <tr key={r.id} onClick={() => setOpen(r.id)} className={open === r.id ? "selected" : ""}>
                      <td className="when">{formatDay(r.playOn, true)}</td>
                      <td>{r.label}</td>
                      <td>
                        <StatusPill status={r.status} />
                      </td>
                      <td className="num">{r.attendance ?? ""}{r.capacity ? <span className="muted small"> / {r.capacity}</span> : ""}</td>
                      <td className={`num ${r.fillPct !== null && r.fillPct >= 90 ? "ok-text" : r.fillPct !== null && r.fillPct < 40 ? "warn-text" : ""}`}>{r.fillPct !== null ? `${r.fillPct}%` : ""}</td>
                      <td className="num">{r.grossCents ? <Money cents={r.grossCents} currency={r.currency} /> : ""}</td>
                      <td className="num">{r.dealCents ? <Money cents={r.dealCents} currency={r.currency} /> : ""}</td>
                      <td className="num">
                        <Money cents={r.money.incomeCents} currency={r.currency} />
                      </td>
                      <td className="num">
                        <Money cents={r.money.expenseCents} currency={r.currency} />
                      </td>
                      <td className="num">
                        <Money cents={r.money.netCents} currency={r.currency} colored />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted small">Income and expenses come from transactions linked to each show. Link them from the show's Settlement section or a transaction's "Linked to" box.</p>
            </section>
          </>
        )}
      </div>
      {open && <GigDrawer key={open} id={open} refs={refs} onClose={() => setOpen(null)} onChanged={(id) => setOpen(id)} onOpenGig={setOpen} />}
    </div>
  );
}
