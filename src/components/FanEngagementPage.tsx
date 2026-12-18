import { useCallback, useEffect, useMemo, useState } from "react";
import { label, type Contact, type Organization, type Tag } from "../db/schema";
import * as repo from "../data/repo";
import { listGigs } from "../data/liveRepo";
import { errorMessage } from "../api";
import { DRIFT_FROM_DAYS, fanEngagement, fanSegments, scoreBands, type FanGig, type FanInteraction } from "../lib/fanEngagement";
import type { SegmentFilter } from "../lib/segments";
import { ContactDetail } from "./ContactDetail";
import { ScoreBadge } from "./common";

function CountBars({ items, tone = "in" }: { items: { key: string; label: string; count: number; title?: string }[]; tone?: "in" | "out" }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  if (items.length === 0) return <p className="muted small">Nothing yet.</p>;
  return (
    <ul className="barlist">
      {items.map((i) => (
        <li key={i.key} title={i.title}>
          <span className="bar-label" title={i.label}>
            {i.label}
          </span>
          <span className="bar-track">
            <span className={`bar bar-${tone}`} style={{ width: `${Math.max(i.count ? 1 : 0, (i.count / max) * 100)}%` }} />
          </span>
          <span className="bar-value">{i.count.toLocaleString()}</span>
        </li>
      ))}
    </ul>
  );
}

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "–");

const bandHelp: Record<string, string> = {
  Superfan: "Score 70 or more",
  Engaged: "Score 40 to 69",
  Warm: "Score 15 to 39",
  Cold: "Score under 15",
};

export function FanEngagementPage({ onSaveSegment, onOpenGig }: { onSaveSegment: (f: SegmentFilter) => void; onOpenGig: (id: string) => void }) {
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [interactions, setInteractions] = useState<FanInteraction[]>([]);
  const [gigs, setGigs] = useState<FanGig[]>([]);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [showAllCities, setShowAllCities] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, i, g, o, t] = await Promise.all([repo.listContacts(), repo.listAllInteractions(), listGigs(), repo.listOrganizations(), repo.listTags()]);
      setContacts(c);
      setInteractions(i);
      setGigs(g);
      setOrgs(o);
      setTags(t);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const d = useMemo(() => (contacts ? fanEngagement(contacts, interactions, gigs) : null), [contacts, interactions, gigs]);

  if (error) return <div className="page error">{error}</div>;
  if (!d || !contacts) return <div className="page muted">Loading…</div>;

  const maxMonth = Math.max(1, ...d.months.map((m) => Math.max(m.newFans, m.touches)));
  const cities = showAllCities ? d.cities : d.cities.slice(0, 12);

  const personList = (list: Contact[], empty: string) =>
    list.length === 0 ? (
      <p className="muted small">{empty}</p>
    ) : (
      <table className="compact clickable">
        <tbody>
          {list.map((c) => (
            <tr key={c.id} onClick={() => setSelected(c.id)}>
              <td>{c.name}</td>
              <td className="small muted">{c.city}</td>
              <td className="small muted">{c.lastInteractionAt ? `last ${c.lastInteractionAt.slice(0, 10)}` : "never contacted"}</td>
              <td>
                <ScoreBadge score={c.engagementScore} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <h1>Fan Engagement</h1>
        {d.total === 0 ? (
          <section className="card">
            <h2>No fans yet</h2>
            <p className="muted">
              This dashboard fills in once you have contacts of type <strong>fan</strong>. Import a mailing list, a Bandcamp or Shopify customer export or an
              Eventbrite attendee list from <strong>Import contacts</strong>, or add people on <strong>Contacts</strong>. Logging shows and purchases on a
              person raises their engagement score.
            </p>
          </section>
        ) : (
          <>
            <div className="kpis kpis-4">
              <div className="card kpi">
                <span className="muted">Fans</span>
                <strong>{d.total.toLocaleString()}</strong>
                <span className="small muted">{d.newLast30} added in the last 30 days</span>
              </div>
              <div className="card kpi">
                <span className="muted">Reachable by email</span>
                <strong>{d.reachable.toLocaleString()}</strong>
                <span className="small muted">{pct(d.reachable, d.total)} have an email, consent and no opt-out</span>
              </div>
              <div className="card kpi">
                <span className="muted">Active in 90 days</span>
                <strong>{d.active90.toLocaleString()}</strong>
                <span className="small muted">{pct(d.active90, d.total)} of fans</span>
              </div>
              <div className="card kpi">
                <span className="muted">Average score</span>
                <strong>{d.avgScore}</strong>
                <span className="small muted">out of 100</span>
              </div>
            </div>

            <div className="two-col">
              <section className="card">
                <div className="row">
                  <h2 style={{ margin: 0 }}>Fans by engagement</h2>
                  <button className="link" onClick={() => onSaveSegment(fanSegments.superfans())}>
                    Save superfans as a segment
                  </button>
                </div>
                <CountBars items={scoreBands.map((b) => ({ key: b, label: b, count: d.bands[b], title: bandHelp[b] }))} />
                <p className="small muted">
                  Scores come from how recently and how often you have been in touch, shows attended and purchases. {d.neverContacted === 1 ? "1 fan has" : `${d.neverContacted} fans have`} no
                  interactions logged yet.
                </p>
              </section>
              <section className="card">
                <h2>Consent and email</h2>
                <CountBars
                  items={[
                    { key: "c", label: "Email and consent", count: d.consent.consented },
                    { key: "e", label: "Email, no consent date", count: d.consent.emailNoConsent },
                    { key: "n", label: "No email", count: d.consent.noEmail },
                    { key: "o", label: "Opted out", count: d.consent.optedOut },
                  ]}
                />
                <p className="small muted">Segment exports for Mailchimp always leave out people without an email and people who opted out.</p>
              </section>
            </div>

            <section className="card">
              <div className="row">
                <h2 style={{ margin: 0 }}>Last 12 months</h2>
                <span className="legend">
                  <span className="swatch bar-in" /> New fans <span className="swatch bar-out" /> Interactions with fans
                </span>
              </div>
              <div className="months" role="table" aria-label="New fans and interactions by month">
                {d.months.map((m, idx) => (
                  <div className="month" role="row" key={m.month} title={`${m.month}: ${m.newFans} new fans, ${m.touches} interactions`}>
                    <div className="month-bars">
                      <span className="vbar bar-in" style={{ height: `${(m.newFans / maxMonth) * 100}%` }} />
                      <span className="vbar bar-out" style={{ height: `${(m.touches / maxMonth) * 100}%` }} />
                    </div>
                    <span className="month-label" role="cell">
                      {new Date(`${m.month}-15`).toLocaleDateString(undefined, { month: "short" })}
                      {m.month.endsWith("-01") || idx === 0 ? ` ${m.month.slice(2, 4)}` : ""}
                    </span>
                    <span className="sr-only" role="cell">
                      {m.newFans} new fans, {m.touches} interactions
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <div className="two-col">
              <section className="card">
                <h2>Top fans</h2>
                {personList(d.top, "Log interactions, shows and purchases to see your top fans.")}
              </section>
              <section className="card">
                <div className="row">
                  <h2 style={{ margin: 0 }}>Drifting away</h2>
                  {d.driftingCount > 0 && (
                    <button className="link" onClick={() => onSaveSegment(fanSegments.drifting())}>
                      Save all {d.driftingCount} as a segment
                    </button>
                  )}
                </div>
                <p className="small muted">Fans you last heard from {DRIFT_FROM_DAYS} days to a year ago, highest score first. Worth a personal note.</p>
                {personList(d.drifting, "Nobody is drifting away right now.")}
              </section>
            </div>

            <section className="card">
              <h2>Upcoming shows and nearby fans</h2>
              {d.nearShows.length === 0 ? (
                <p className="muted small">No held or confirmed shows in the next six months. Once there are, this shows how many fans live in each show's city.</p>
              ) : (
                <table className="compact">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Show</th>
                      <th>City</th>
                      <th className="num">Fans there</th>
                      <th className="num">Reachable</th>
                      <th className="num">Superfans</th>
                      <th className="num">Been to a show</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {d.nearShows.map((s) => (
                      <tr key={s.gig.id}>
                        <td>{s.gig.playOn}</td>
                        <td>
                          <button className="link" onClick={() => onOpenGig(s.gig.id)}>
                            {s.gig.title || s.gig.venueName || "Show"}
                          </button>{" "}
                          <span className={`gig-status gs-${s.gig.status}`}>{label(s.gig.status)}</span>
                        </td>
                        <td>{s.gig.city ?? <span className="muted">no city</span>}</td>
                        <td className="num">{s.fans}</td>
                        <td className="num">{s.reachable}</td>
                        <td className="num">{s.superfans}</td>
                        <td className="num">{s.showGoers}</td>
                        <td>
                          {s.reachable > 0 && s.gig.city && (
                            <button className="link" onClick={() => onSaveSegment(fanSegments.reachableInCity(s.gig.city!))}>
                              Make an invite list
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <div className="two-col">
              <section className="card">
                <h2>Where fans live</h2>
                {d.cities.length === 0 ? (
                  <p className="muted small">Add a city to fans (imports usually bring one) to see where they are.</p>
                ) : (
                  <>
                    <table className="compact">
                      <thead>
                        <tr>
                          <th>City</th>
                          <th className="num">Fans</th>
                          <th className="num">Reachable</th>
                          <th className="num">Superfans</th>
                          <th className="num">Avg score</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {cities.map((c) => (
                          <tr key={c.key}>
                            <td>
                              {c.city}
                              {(c.region || c.country) && <span className="small muted">, {[c.region, c.country].filter(Boolean).join(", ")}</span>}
                            </td>
                            <td className="num">{c.fans}</td>
                            <td className="num">{c.reachable}</td>
                            <td className="num">{c.superfans}</td>
                            <td className="num">{c.avgScore}</td>
                            <td>
                              <button className="link" onClick={() => onSaveSegment(fanSegments.city(c.city))}>
                                Segment
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="small muted">
                      {d.noCity > 0 && (d.noCity === 1 ? "1 fan has no city. " : `${d.noCity} fans have no city. `)}
                      {d.cities.length > 12 && (
                        <button className="link" onClick={() => setShowAllCities((v) => !v)}>
                          {showAllCities ? "Show top 12" : `Show all ${d.cities.length} cities`}
                        </button>
                      )}
                    </p>
                  </>
                )}
              </section>
              <div>
                <section className="card">
                  <h2>How you've been in touch (last 12 months)</h2>
                  <CountBars items={d.channels.map((c) => ({ key: c.channel, label: label(c.channel), count: c.count }))} tone="out" />
                </section>
                <section className="card">
                  <h2>Where fans came from</h2>
                  <CountBars items={d.sources.slice(0, 8).map((s) => ({ key: s.source, label: s.source, count: s.count }))} />
                </section>
              </div>
            </div>
          </>
        )}
      </div>
      {selected && (
        <ContactDetail
          key={selected}
          contactId={selected}
          tags={tags}
          organizations={orgs}
          contacts={contacts}
          onClose={() => setSelected(null)}
          onChanged={() => load()}
        />
      )}
    </div>
  );
}
