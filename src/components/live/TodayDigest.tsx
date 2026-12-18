import { useEffect, useState } from "react";
import * as live from "../../data/liveRepo";
import { listOrganizations } from "../../data/repo";
import { buildDigest, formatDay, type Digest } from "../../lib/live";
import { formatMoney } from "../../lib/money";
import { today } from "../common";
import { gigLabel } from "./common";

/** Shown once when the app opens if anything needs attention today. */
export function TodayDigest({ onOpenGig, onOpenTasks }: { onOpenGig: (id: string) => void; onOpenTasks: () => void }) {
  const [digest, setDigest] = useState<Digest | null>(null);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    Promise.all([live.listTasks(), live.listGigs(), listOrganizations()])
      .then(([tasks, gigs, orgs]) =>
        setDigest(
          buildDigest(
            today(),
            tasks,
            gigs.map((g) => ({ ...g, label: gigLabel(g, orgs) })),
          ),
        ),
      )
      .catch(() => {});
  }, []);

  if (!digest || digest.empty || closed) return null;
  const close = () => setClosed(true);
  const gigLink = (id: string, text: string) => (
    <button
      className="link"
      onClick={() => {
        close();
        onOpenGig(id);
      }}
    >
      {text}
    </button>
  );

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal digest" role="dialog" aria-label="Today" onClick={(e) => e.stopPropagation()}>
        <h2>Today, {formatDay(today())}</h2>
        {digest.showsSoon.length > 0 && (
          <>
            <h3>Shows</h3>
            <ul className="plain-list">
              {digest.showsSoon.map((g) => (
                <li key={g.id}>
                  {g.playOn === today() ? "Tonight" : "Tomorrow"}: {gigLink(g.id, g.label)}
                </li>
              ))}
            </ul>
          </>
        )}
        {(digest.overdue.length > 0 || digest.dueToday.length > 0) && (
          <>
            <h3>Tasks</h3>
            <ul className="plain-list">
              {digest.overdue.slice(0, 6).map((t) => (
                <li key={t.id}>
                  <span className="overdue">Overdue {formatDay(t.dueOn!)}</span> {t.title}
                </li>
              ))}
              {digest.dueToday.slice(0, 6).map((t) => (
                <li key={t.id}>
                  <span className="pill">Today</span> {t.title}
                </li>
              ))}
              {digest.overdue.length + digest.dueToday.length > 12 && <li className="muted">…and more on the Tasks page.</li>}
            </ul>
          </>
        )}
        {digest.depositsDue.length > 0 && (
          <>
            <h3>Deposits due</h3>
            <ul className="plain-list">
              {digest.depositsDue.map((g) => (
                <li key={g.id}>
                  {formatMoney(g.depositCents!, g.currency)} by {formatDay(g.depositDueOn!)}: {gigLink(g.id, g.label)}
                </li>
              ))}
            </ul>
          </>
        )}
        {digest.unsettled.length > 0 && (
          <>
            <h3>Played but not marked paid</h3>
            <ul className="plain-list">
              {digest.unsettled.map((g) => (
                <li key={g.id}>
                  {formatDay(g.playOn)}: {gigLink(g.id, g.label)}
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="row" style={{ marginTop: "1rem" }}>
          <button className="primary" onClick={close}>
            Got it
          </button>
          {(digest.overdue.length > 0 || digest.dueToday.length > 0) && (
            <button
              onClick={() => {
                close();
                onOpenTasks();
              }}
            >
              Open Tasks
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
