import { useEffect, useMemo, useState } from "react";
import type { Gig, GigStatus } from "../../db/schema";
import * as live from "../../data/liveRepo";
import { dealPay, emptyMoney, formatDay, formatTime, nextStatus, pipeline, statusHelp, statusLabels } from "../../lib/live";
import { today } from "../common";
import { Money } from "../money/common";
import { ConflictBadge, StatusPill, gigLabel, useLiveRefs } from "./common";
import { GigDrawer } from "./GigDrawer";

type View = "board" | "list";
type When = "upcoming" | "past" | "all";

export function GigsPage({ focus, onFocusUsed }: { focus?: string | null; onFocusUsed?: () => void }) {
  const refs = useLiveRefs();
  const [view, setView] = useState<View>("board");
  const [when, setWhen] = useState<When>("upcoming");
  const [tourId, setTourId] = useState("");
  const [search, setSearch] = useState("");
  const [showCancelled, setShowCancelled] = useState(false);
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  useEffect(() => {
    if (focus) {
      setOpen(focus);
      onFocusUsed?.();
    }
  }, [focus, onFocusUsed]);

  const now = today();
  const visible = useMemo(() => {
    if (!refs) return [];
    const q = search.trim().toLowerCase();
    return refs.gigs.filter((g) => {
      if (tourId && (tourId === "none" ? g.tourId : g.tourId !== tourId)) return false;
      if (!showCancelled && g.status === "cancelled") return false;
      // "Upcoming" keeps past shows that are not settled yet, so nothing unpaid drops off the board.
      if (when === "upcoming" && g.playOn < now && g.status !== "played") return false;
      if (when === "past" && g.playOn >= now) return false;
      if (q && ![gigLabel(g, refs.organizations), g.title, g.billing, g.notes].join(" ").toLowerCase().includes(q)) return false;
      return true;
    });
  }, [refs, tourId, showCancelled, when, now, search]);

  if (!refs) return <div className="page">Loading…</div>;

  async function move(g: Gig, status: GigStatus) {
    if (g.status === status) return;
    await live.setGigStatus(g, status);
    await refs!.reload();
  }

  const columns: GigStatus[] = showCancelled ? [...pipeline, "cancelled"] : [...pipeline];
  const tourName = (id: string | null) => (id ? refs.tours.find((t) => t.id === id)?.name : null);

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <div className="page-head">
          <h1>Gigs</h1>
          <div className="row">
            <div className="segmented" role="group" aria-label="View">
              <button className={view === "board" ? "active" : ""} onClick={() => setView("board")}>
                Board
              </button>
              <button className={view === "list" ? "active" : ""} onClick={() => setView("list")}>
                List
              </button>
            </div>
            <button className="primary" onClick={() => setOpen("new")}>
              New gig
            </button>
          </div>
        </div>
        <div className="card row filters">
          <input className="grow" placeholder="Search venue, city, event, notes" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label="When" value={when} onChange={(e) => setWhen(e.target.value as When)}>
            <option value="upcoming">Upcoming and unsettled</option>
            <option value="past">Past</option>
            <option value="all">All dates</option>
          </select>
          <select aria-label="Tour filter" value={tourId} onChange={(e) => setTourId(e.target.value)}>
            <option value="">All tours and one-offs</option>
            <option value="none">One-off shows only</option>
            {refs.tours.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />
            Show cancelled
          </label>
        </div>

        {refs.gigs.length === 0 && (
          <section className="card">
            <p>
              Track every show from first inquiry to final payment. Add a gig, then move it along: <strong>Inquiry → Hold → Confirmed → Advanced → Played → Paid</strong>.
            </p>
            <p className="muted small">Tip: add your venues under Venues first so capacity, load-in notes and specs fill in for each show.</p>
          </section>
        )}

        {view === "board" ? (
          <div className="board">
            {columns.map((s) => {
              const items = visible.filter((g) => g.status === s);
              return (
                <section
                  key={s}
                  className={`board-col ${dragging ? "droppable" : ""}`}
                  aria-label={statusLabels[s]}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const g = refs.gigs.find((x) => x.id === e.dataTransfer.getData("text/plain"));
                    setDragging(null);
                    if (g) move(g, s);
                  }}
                >
                  <header title={statusHelp[s]}>
                    <StatusPill status={s} /> <span className="muted small">{items.length}</span>
                  </header>
                  {items.map((g) => {
                    const next = nextStatus(g.status);
                    const pay = dealPay(g);
                    const m = refs.money.get(g.id) ?? emptyMoney;
                    return (
                      <article
                        key={g.id}
                        className={`gig-card ${open === g.id ? "selected" : ""} ${g.playOn < now && g.status === "played" ? "late" : ""}`}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", g.id);
                          setDragging(g.id);
                        }}
                        onDragEnd={() => setDragging(null)}
                        onClick={() => setOpen(g.id)}
                      >
                        <div className="gig-date">
                          {formatDay(g.playOn, g.playOn.slice(0, 4) !== now.slice(0, 4))}
                          {g.status === "hold" && g.holdRank ? <span className="pill">Hold #{g.holdRank}</span> : null}
                        </div>
                        <div className="gig-where">{gigLabel(g, refs.organizations)}</div>
                        {tourName(g.tourId) && <div className="muted small">{tourName(g.tourId)}</div>}
                        <div className="row small gig-meta">
                          {pay.cents > 0 && <Money cents={pay.cents} currency={g.currency} />}
                          {g.status === "played" || g.status === "paid" ? m.netCents !== 0 && <span className="muted">net <Money cents={m.netCents} currency={g.currency} /></span> : g.setAt && <span className="muted">set {formatTime(g.setAt)}</span>}
                        </div>
                        <ConflictBadge conflict={refs.conflicts.get(g.id)} />
                        {next && (
                          <button
                            className="link small move"
                            onClick={(e) => {
                              e.stopPropagation();
                              move(g, next);
                            }}
                          >
                            Move to {statusLabels[next]} →
                          </button>
                        )}
                      </article>
                    );
                  })}
                </section>
              );
            })}
          </div>
        ) : (
          <section className="card">
            <table className="clickable">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Venue</th>
                  <th>Tour</th>
                  <th>Status</th>
                  <th className="num">Deal</th>
                  <th className="num">Net so far</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((g) => (
                  <tr key={g.id} className={open === g.id ? "selected" : ""} onClick={() => setOpen(g.id)}>
                    <td className="when">{formatDay(g.playOn, true)}</td>
                    <td>{gigLabel(g, refs.organizations)}</td>
                    <td className="small muted">{tourName(g.tourId)}</td>
                    <td>
                      <StatusPill status={g.status} />
                    </td>
                    <td className="num">{dealPay(g).cents ? <Money cents={dealPay(g).cents} currency={g.currency} /> : ""}</td>
                    <td className="num">{refs.money.get(g.id) ? <Money cents={refs.money.get(g.id)!.netCents} currency={g.currency} colored /> : ""}</td>
                    <td>
                      <ConflictBadge conflict={refs.conflicts.get(g.id)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visible.length === 0 && <p className="muted">No gigs match.</p>}
          </section>
        )}
      </div>
      {open && (
        <GigDrawer
          key={open}
          id={open === "new" ? null : open}
          refs={refs}
          defaults={{ tourId: tourId && tourId !== "none" ? tourId : null }}
          onClose={() => setOpen(null)}
          onChanged={(id) => setOpen(id)}
          onOpenGig={(id) => setOpen(id)}
        />
      )}
    </div>
  );
}
