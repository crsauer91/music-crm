import { useMemo, useState } from "react";
import type { Organization } from "../../db/schema";
import * as live from "../../data/liveRepo";
import { saveOrganization } from "../../data/repo";
import { errorMessage } from "../../api";
import { emptyMoney, formatDay } from "../../lib/live";
import { Field, orNull } from "../common";
import { Money } from "../money/common";
import { StatusPill, gigCapacity, intOrNull, useLiveRefs, type LiveRefs } from "./common";
import { GigDrawer } from "./GigDrawer";

const stars = (n: number | null | undefined) => (n ? "★".repeat(n) + "☆".repeat(5 - n) : "");

export function VenuesPage() {
  const refs = useLiveRefs();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [gigOpen, setGigOpen] = useState<string | "new" | null>(null);

  const venues = useMemo(() => (refs ? refs.organizations.filter((o) => o.type === "venue") : []), [refs]);
  const stats = useMemo(() => {
    const m = new Map<string, { shows: number; last: string | null; net: number; fill: number[]; currency: string | null; mixed: boolean }>();
    if (!refs) return m;
    for (const g of refs.gigs) {
      if (!g.venueId || g.status === "cancelled") continue;
      const s = m.get(g.venueId) ?? { shows: 0, last: null, net: 0, fill: [], currency: null, mixed: false };
      s.shows += 1;
      if (g.status === "played" || g.status === "paid") {
        s.last = !s.last || g.playOn > s.last ? g.playOn : s.last;
        s.net += (refs.money.get(g.id) ?? emptyMoney).netCents;
        if (s.currency && s.currency !== g.currency) s.mixed = true;
        s.currency ??= g.currency;
        const cap = gigCapacity(g, refs.profiles);
        if (cap && g.ticketsSold !== null) s.fill.push(((g.ticketsSold ?? 0) + (g.comps ?? 0)) / cap);
      }
      m.set(g.venueId, s);
    }
    return m;
  }, [refs]);

  if (!refs) return <div className="page">Loading…</div>;
  const q = search.trim().toLowerCase();
  const list = venues.filter((v) => !q || [v.name, v.city, v.region, v.notes].join(" ").toLowerCase().includes(q));
  const venue = open && open !== "new" ? venues.find((v) => v.id === open) : undefined;

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <div className="page-head">
          <h1>Venues</h1>
          <button className="primary" onClick={() => setOpen("new")}>
            New venue
          </button>
        </div>
        <div className="card row filters">
          <input className="grow" placeholder="Search name, city, notes" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <section className="card">
          {venues.length === 0 ? (
            <p className="muted">Venues are organizations of type "venue". Add one here or in Organizations, then record capacity, load-in, stage and PA details once and reuse them for every show.</p>
          ) : (
            <table className="clickable">
              <thead>
                <tr>
                  <th>Venue</th>
                  <th>City</th>
                  <th className="num">Capacity</th>
                  <th>Pays</th>
                  <th className="num">Shows</th>
                  <th className="num">Avg. fill</th>
                  <th className="num">Net from shows</th>
                  <th>Last played</th>
                </tr>
              </thead>
              <tbody>
                {list.map((v) => {
                  const p = refs.profiles.get(v.id);
                  const s = stats.get(v.id);
                  const fill = s?.fill.length ? Math.round((s.fill.reduce((a, b) => a + b, 0) / s.fill.length) * 100) : null;
                  return (
                    <tr key={v.id} className={open === v.id ? "selected" : ""} onClick={() => setOpen(v.id)}>
                      <td>{v.name}</td>
                      <td>{[v.city, v.region].filter(Boolean).join(", ")}</td>
                      <td className="num">{p?.capacity ?? ""}</td>
                      <td className="stars" title={p?.paymentRating ? `${p.paymentRating} of 5` : "Not rated"}>
                        {stars(p?.paymentRating)}
                      </td>
                      <td className="num">{s?.shows ?? 0}</td>
                      <td className="num">{fill !== null ? `${fill}%` : ""}</td>
                      <td className="num">{s?.net && !s.mixed ? <Money cents={s.net} currency={s.currency ?? "USD"} colored /> : s?.mixed ? <span className="muted small">mixed currencies</span> : ""}</td>
                      <td className="when">{s?.last ? formatDay(s.last, true) : ""}</td>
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
          defaults={{ venueId: venue?.id ?? null }}
          onClose={() => setGigOpen(null)}
          onChanged={(id) => setGigOpen(id)}
          onOpenGig={setGigOpen}
        />
      ) : (
        open && (
          <VenueDrawer
            key={open}
            venue={venue ?? null}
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

function VenueDrawer({
  venue,
  refs,
  onClose,
  onChanged,
  onOpenGig,
}: {
  venue: Organization | null;
  refs: LiveRefs;
  onClose: () => void;
  onChanged: (id: string) => void;
  onOpenGig: (id: string | "new") => void;
}) {
  const p = venue ? refs.profiles.get(venue.id) : undefined;
  const [f, setF] = useState({
    name: venue?.name ?? "",
    address: venue?.address ?? "",
    city: venue?.city ?? "",
    region: venue?.region ?? "",
    country: venue?.country ?? "",
    website: venue?.website ?? "",
    phone: venue?.phone ?? "",
    email: venue?.email ?? "",
    capacity: p?.capacity?.toString() ?? "",
    paymentRating: p?.paymentRating?.toString() ?? "",
    stageSpecs: p?.stageSpecs ?? "",
    paSpecs: p?.paSpecs ?? "",
    loadInNotes: p?.loadInNotes ?? "",
    parkingNotes: p?.parkingNotes ?? "",
    hospitality: p?.hospitality ?? "",
    audienceNotes: p?.audienceNotes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const gigs = venue ? refs.gigs.filter((g) => g.venueId === venue.id).sort((a, b) => b.playOn.localeCompare(a.playOn)) : [];
  const people = venue ? refs.contacts.filter((c) => c.organizationId === venue.id) : [];

  async function save() {
    setError(null);
    setNotice(null);
    if (!f.name.trim()) return setError("Enter the venue's name.");
    try {
      const id = await saveOrganization(venue?.id ?? null, {
        name: f.name.trim(),
        type: "venue",
        address: orNull(f.address),
        city: orNull(f.city),
        region: orNull(f.region),
        country: orNull(f.country),
        website: orNull(f.website),
        phone: orNull(f.phone),
        email: orNull(f.email),
        notes: venue?.notes ?? null,
        source: venue?.source ?? null,
        externalId: venue?.externalId ?? null,
      });
      await live.saveVenueProfile(id, {
        capacity: intOrNull(f.capacity),
        paymentRating: intOrNull(f.paymentRating),
        stageSpecs: orNull(f.stageSpecs),
        paSpecs: orNull(f.paSpecs),
        loadInNotes: orNull(f.loadInNotes),
        parkingNotes: orNull(f.parkingNotes),
        hospitality: orNull(f.hospitality),
        audienceNotes: orNull(f.audienceNotes),
      });
      setNotice("Saved.");
      onChanged(id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <aside className="drawer" aria-label="Venue">
      <div className="drawer-head">
        <h2>{venue ? venue.name : "New venue"}</h2>
        <button className="close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="grid-form">
        <Field label="Name" wide>
          <input value={f.name} onChange={(e) => set("name", e.target.value)} autoFocus={!venue} />
        </Field>
        <Field label="Address" wide>
          <input value={f.address} onChange={(e) => set("address", e.target.value)} />
        </Field>
        <Field label="City">
          <input value={f.city} onChange={(e) => set("city", e.target.value)} />
        </Field>
        <Field label="State / region">
          <input value={f.region} onChange={(e) => set("region", e.target.value)} />
        </Field>
        <Field label="Country">
          <input value={f.country} onChange={(e) => set("country", e.target.value)} />
        </Field>
        <Field label="Website">
          <input value={f.website} onChange={(e) => set("website", e.target.value)} />
        </Field>
        <Field label="Phone">
          <input value={f.phone} onChange={(e) => set("phone", e.target.value)} />
        </Field>
        <Field label="Booking email">
          <input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} />
        </Field>
        <Field label="Capacity">
          <input inputMode="numeric" value={f.capacity} onChange={(e) => set("capacity", e.target.value)} />
        </Field>
        <Field label="How they pay">
          <select value={f.paymentRating} onChange={(e) => set("paymentRating", e.target.value)}>
            <option value="">Not rated</option>
            <option value="5">★★★★★ Pays on the night, no fuss</option>
            <option value="4">★★★★☆ Pays on time</option>
            <option value="3">★★★☆☆ Needs a reminder</option>
            <option value="2">★★☆☆☆ Slow or short</option>
            <option value="1">★☆☆☆☆ Disputes or did not pay</option>
          </select>
        </Field>
        <Field label="Stage (size, backline, power)" wide>
          <textarea rows={2} value={f.stageSpecs} onChange={(e) => set("stageSpecs", e.target.value)} />
        </Field>
        <Field label="PA and engineer" wide>
          <textarea rows={2} value={f.paSpecs} onChange={(e) => set("paSpecs", e.target.value)} />
        </Field>
        <Field label="Load-in" wide>
          <textarea rows={2} value={f.loadInNotes} onChange={(e) => set("loadInNotes", e.target.value)} placeholder="e.g. Back alley door, no stairs, 15 min loading zone" />
        </Field>
        <Field label="Parking" wide>
          <textarea rows={1} value={f.parkingNotes} onChange={(e) => set("parkingNotes", e.target.value)} />
        </Field>
        <Field label="Hospitality" wide>
          <textarea rows={1} value={f.hospitality} onChange={(e) => set("hospitality", e.target.value)} />
        </Field>
        <Field label="Audience notes" wide>
          <textarea rows={2} value={f.audienceNotes} onChange={(e) => set("audienceNotes", e.target.value)} placeholder="Who comes, what sells, when they arrive" />
        </Field>
      </div>
      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}
      <div className="row" style={{ marginTop: "0.75rem" }}>
        <button className="primary" onClick={save}>
          {venue ? "Save" : "Create venue"}
        </button>
        {venue && <span className="muted small">Tags and delete are under Organizations.</span>}
      </div>
      {venue && (
        <>
          <div className="drawer-section">
            <h3>Shows here</h3>
            {gigs.length === 0 && <p className="muted small">No shows yet.</p>}
            <ul className="timeline">
              {gigs.map((g) => (
                <li key={g.id}>
                  <span className="when">{formatDay(g.playOn, true)}</span>
                  <button className="link" onClick={() => onOpenGig(g.id)}>
                    {g.title || "Show"}
                  </button>
                  <StatusPill status={g.status} />
                  {g.ticketsSold !== null && <span className="muted small">{g.ticketsSold} sold</span>}
                </li>
              ))}
            </ul>
            <button style={{ marginTop: "0.5rem" }} onClick={() => onOpenGig("new")}>
              Book a show here
            </button>
          </div>
          <div className="drawer-section">
            <h3>People</h3>
            {people.length === 0 ? (
              <p className="muted small">Link the booker or sound engineer to this venue from their contact page.</p>
            ) : (
              <ul className="timeline">
                {people.map((c) => (
                  <li key={c.id}>
                    <span className="grow">{c.name}</span>
                    <span className="muted small">{[c.title, c.phone, c.email].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
