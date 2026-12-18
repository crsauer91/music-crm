import { useEffect, useState } from "react";
import * as live from "../../data/liveRepo";
import { listOrganizations } from "../../data/repo";
import { buildDigest, formatDay, type Digest } from "../../lib/live";
import { formatMoney } from "../../lib/money";
import { today } from "../common";
import { gigLabel } from "./common";
import * as cat from "../../data/catalogRepo";
import { agreementAlerts, buildCatalogDigest, lowStock, stockLevels, type CatalogDigest } from "../../lib/catalog";
import { agreementPaid, AlertList } from "../catalog/AgreementsPage";

/** Shown once when the app opens if anything needs attention today. */
export function TodayDigest({
  onOpenGig,
  onOpenTasks,
  onOpenAgreement,
  onOpenProduct,
  onOpenRelease,
}: {
  onOpenGig: (id: string) => void;
  onOpenTasks: () => void;
  onOpenAgreement: (id: string) => void;
  onOpenProduct: (id: string) => void;
  onOpenRelease: (id: string) => void;
}) {
  const [digest, setDigest] = useState<Digest | null>(null);
  const [catalog, setCatalog] = useState<CatalogDigest | null>(null);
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
    Promise.all([cat.listAgreements(), cat.catalogMoney(), cat.agreementRoyaltyMoney(), cat.listReleases(), cat.listProducts(), cat.listMoves()])
      .then(([agreements, money, royaltyMoney, releases, products, moves]) => {
        const now = today();
        const alerts = agreementAlerts(agreements, now, agreementPaid({ agreements, money, royaltyMoney }));
        const low = lowStock(products, stockLevels(moves)).map(({ product: p, onHand }) => ({ id: p.id, label: p.variant ? `${p.name} (${p.variant})` : p.name, onHand }));
        setCatalog(buildCatalogDigest(now, alerts, releases, low));
      })
      .catch(() => setCatalog(null));
  }, []);

  if (!digest || closed || (digest.empty && (!catalog || catalog.empty))) return null;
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
        {catalog && catalog.releasesSoon.length > 0 && (
          <>
            <h3>Releases</h3>
            <ul className="plain-list">
              {catalog.releasesSoon.map((r) => (
                <li key={r.id}>
                  {r.releaseOn === today() ? "Out today" : `Out ${formatDay(r.releaseOn)}`}:{" "}
                  <button
                    className="link"
                    onClick={() => {
                      close();
                      onOpenRelease(r.id);
                    }}
                  >
                    {r.title}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {catalog && catalog.alerts.length > 0 && (
          <>
            <h3>Agreements</h3>
            <AlertList
              alerts={catalog.alerts.slice(0, 6)}
              onOpen={(id) => {
                close();
                onOpenAgreement(id);
              }}
            />
          </>
        )}
        {catalog && catalog.lowStock.length > 0 && (
          <>
            <h3>Merch running low</h3>
            <ul className="plain-list">
              {catalog.lowStock.slice(0, 6).map((p) => (
                <li key={p.id}>
                  <span className={p.onHand <= 0 ? "overdue" : "warn-text"}>{p.onHand <= 0 ? "Out" : `${p.onHand} left`}</span>{" "}
                  <button
                    className="link"
                    onClick={() => {
                      close();
                      onOpenProduct(p.id);
                    }}
                  >
                    {p.label}
                  </button>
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
