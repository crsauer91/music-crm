import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { currencies as currencyList, centsToPlain, formatMoney, parseMoney } from "../../lib/money";
import { dealTypes, gigStatuses, type DealType, type Gig, type GigStatus, type Task } from "../../db/schema";
import * as live from "../../data/liveRepo";
import * as money from "../../data/moneyRepo";
import { errorMessage } from "../../api";
import { advanceChecklist, conflictLabels, dealLabels, dealPay, emptyMoney, formatDay, owedCents, statusHelp, statusLabels } from "../../lib/live";
import { Field, orNull, today } from "../common";
import { CategorySelect, Money } from "../money/common";
import { ConflictBadge, TimeInput, exportTourSheet, gigCapacity, gigLabel, intOrNull, venueName, type LiveRefs } from "./common";
import { TaskList } from "./TaskList";

interface Form {
  playOn: string;
  status: GigStatus;
  holdRank: string;
  tourId: string;
  venueId: string;
  venueName: string;
  title: string;
  city: string;
  region: string;
  country: string;
  billing: string;
  loadInAt: string;
  soundcheckAt: string;
  doorsAt: string;
  setAt: string;
  setMinutes: string;
  curfewAt: string;
  dealType: DealType;
  currency: string;
  guarantee: string;
  splitPct: string;
  houseCosts: string;
  ticketPrice: string;
  capacity: string;
  ticketsSold: string;
  comps: string;
  deposit: string;
  depositDueOn: string;
  depositReceivedOn: string;
  promoter: string;
  dayContact: string;
  rider: string;
  hospitality: string;
  notes: string;
  settledOn: string;
}

const cents = (n: number | null | undefined) => (n === null || n === undefined ? "" : centsToPlain(n));
const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

export interface GigDefaults {
  playOn?: string;
  tourId?: string | null;
  venueId?: string | null;
}

function toForm(g: Gig | null, refs: LiveRefs, d: GigDefaults): Form {
  const name = (id: string | null) => (id ? (refs.contacts.find((c) => c.id === id)?.name ?? "") : "");
  const tour = d.tourId ? refs.tours.find((t) => t.id === d.tourId) : undefined;
  return {
    playOn: g?.playOn ?? d.playOn ?? today(),
    status: g?.status ?? "inquiry",
    holdRank: str(g?.holdRank),
    tourId: g?.tourId ?? d.tourId ?? "",
    venueId: g?.venueId ?? d.venueId ?? "",
    venueName: g?.venueName ?? "",
    title: g?.title ?? "",
    city: g?.city ?? "",
    region: g?.region ?? "",
    country: g?.country ?? "",
    billing: g?.billing ?? "",
    loadInAt: g?.loadInAt ?? "",
    soundcheckAt: g?.soundcheckAt ?? "",
    doorsAt: g?.doorsAt ?? "",
    setAt: g?.setAt ?? "",
    setMinutes: str(g?.setMinutes),
    curfewAt: g?.curfewAt ?? "",
    dealType: g?.dealType ?? "guarantee",
    currency: g?.currency ?? tour?.currency ?? "USD",
    guarantee: cents(g?.guaranteeCents),
    splitPct: str(g?.splitPct),
    houseCosts: cents(g?.houseCostsCents),
    ticketPrice: cents(g?.ticketPriceCents),
    capacity: str(g?.capacity),
    ticketsSold: str(g?.ticketsSold),
    comps: str(g?.comps),
    deposit: cents(g?.depositCents),
    depositDueOn: g?.depositDueOn ?? "",
    depositReceivedOn: g?.depositReceivedOn ?? "",
    promoter: name(g?.promoterContactId ?? null),
    dayContact: name(g?.dayContactId ?? null),
    rider: g?.rider ?? "",
    hospitality: g?.hospitality ?? "",
    notes: g?.notes ?? "",
    settledOn: g?.settledOn ?? "",
  };
}

export function GigDrawer({
  id,
  refs,
  defaults = {},
  onClose,
  onChanged,
  onOpenGig,
}: {
  id: string | null;
  refs: LiveRefs;
  defaults?: GigDefaults;
  onClose: () => void;
  onChanged: (id: string | null) => void;
  onOpenGig?: (id: string) => void;
}) {
  const gig = id ? (refs.gigs.find((g) => g.id === id) ?? null) : null;
  const [form, setForm] = useState<Form>(() => toForm(gig, refs, defaults));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  // When the gig changes elsewhere (dragged on the board, marked paid), show the new values.
  const stamp = gig?.updatedAt;
  useEffect(() => {
    if (gig) setForm(toForm(gig, refs, defaults));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  const venues = refs.organizations.filter((o) => o.type === "venue" || o.id === form.venueId);
  const venueCap = form.venueId ? refs.profiles.get(form.venueId)?.capacity : null;

  function pickVenue(vid: string) {
    const org = refs.organizations.find((o) => o.id === vid);
    setForm((f) => ({
      ...f,
      venueId: vid,
      city: f.city || org?.city || "",
      region: f.region || org?.region || "",
      country: f.country || org?.country || "",
    }));
  }

  function contactId(name: string, label: string): string | null {
    if (!name.trim()) return null;
    const c = refs.contacts.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    if (!c) throw new Error(`No contact called "${name}" for ${label}. Pick one from the list, or add them in Contacts first.`);
    return c.id;
  }

  function moneyField(v: string, label: string): number | null {
    if (!v.trim()) return null;
    const c = parseMoney(v);
    if (c === null || c < 0) throw new Error(`${label}: enter an amount such as 250 or 250.00.`);
    return c;
  }

  async function save() {
    setError(null);
    setNotice(null);
    try {
      if (!form.playOn) throw new Error("Enter the show date.");
      const split = form.splitPct.trim() ? Number(form.splitPct) : null;
      if (split !== null && (!Number.isFinite(split) || split < 0 || split > 100)) throw new Error("Door split must be a percentage from 0 to 100.");
      const values: live.GigValues = {
        playOn: form.playOn,
        status: form.status,
        holdRank: form.status === "hold" ? intOrNull(form.holdRank) : null,
        tourId: orNull(form.tourId),
        venueId: orNull(form.venueId),
        venueName: form.venueId ? null : orNull(form.venueName),
        title: orNull(form.title),
        city: orNull(form.city),
        region: orNull(form.region),
        country: orNull(form.country),
        billing: orNull(form.billing),
        loadInAt: orNull(form.loadInAt),
        soundcheckAt: orNull(form.soundcheckAt),
        doorsAt: orNull(form.doorsAt),
        setAt: orNull(form.setAt),
        setMinutes: intOrNull(form.setMinutes),
        curfewAt: orNull(form.curfewAt),
        dealType: form.dealType,
        currency: form.currency,
        guaranteeCents: moneyField(form.guarantee, "Guarantee"),
        splitPct: split,
        houseCostsCents: moneyField(form.houseCosts, "House costs"),
        ticketPriceCents: moneyField(form.ticketPrice, "Ticket price"),
        capacity: intOrNull(form.capacity),
        ticketsSold: intOrNull(form.ticketsSold),
        comps: intOrNull(form.comps),
        depositCents: moneyField(form.deposit, "Deposit"),
        depositDueOn: orNull(form.depositDueOn),
        depositReceivedOn: orNull(form.depositReceivedOn),
        promoterContactId: contactId(form.promoter, "promoter"),
        dayContactId: contactId(form.dayContact, "day-of contact"),
        rider: orNull(form.rider),
        hospitality: orNull(form.hospitality),
        notes: orNull(form.notes),
        settledOn: orNull(form.settledOn),
      };
      const saved = await live.saveGig(id, values);
      await refs.reload();
      onChanged(saved);
      setNotice(id ? "Saved." : null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function remove() {
    if (!gig) return;
    const ok = await ask(`Delete the ${formatDay(gig.playOn)} show at ${venueName(gig, refs.organizations)}?\n\nMoney linked to it is kept and unlinked. Its open tasks are removed.`, {
      title: "Delete gig",
      kind: "warning",
    });
    if (!ok) return;
    await live.deleteGig(gig.id);
    await refs.reload();
    onChanged(null);
  }

  const conflict = id ? refs.conflicts.get(id) : undefined;
  const others = conflict?.others.map((o) => refs.gigs.find((g) => g.id === o)).filter((g): g is Gig => !!g) ?? [];
  const tourGigs = form.tourId ? refs.gigs.filter((g) => g.tourId === form.tourId) : [];

  return (
    <aside className="drawer" aria-label="Gig">
      <div className="drawer-head">
        <h2>{gig ? gigLabel(gig, refs.organizations) : "New gig"}</h2>
        {gig && <span className="pill">{formatDay(gig.playOn, true)}</span>}
        <button className="close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>

      {conflict && (
        <div className="notice-box warn">
          <ConflictBadge conflict={conflict} /> {conflictLabels[conflict.kind]} with{" "}
          {others.map((o, i) => (
            <span key={o.id}>
              {i > 0 && ", "}
              {onOpenGig ? (
                <button className="link" onClick={() => onOpenGig(o.id)}>
                  {gigLabel(o, refs.organizations)} ({statusLabels[o.status]})
                </button>
              ) : (
                `${gigLabel(o, refs.organizations)} (${statusLabels[o.status]})`
              )}
            </span>
          ))}
          .
        </div>
      )}

      <h3>Booking</h3>
      <div className="grid-form">
        <Field label="Date">
          <input type="date" value={form.playOn} onChange={(e) => set("playOn", e.target.value)} autoFocus={!id} />
        </Field>
        <Field label="Status">
          <select value={form.status} onChange={(e) => set("status", e.target.value as GigStatus)} title={statusHelp[form.status]}>
            {gigStatuses.map((s) => (
              <option key={s} value={s}>
                {statusLabels[s]} ({statusHelp[s].toLowerCase()})
              </option>
            ))}
          </select>
        </Field>
        {form.status === "hold" && (
          <Field label="Hold (1st, 2nd…)">
            <input inputMode="numeric" value={form.holdRank} placeholder="1" onChange={(e) => set("holdRank", e.target.value)} />
          </Field>
        )}
        <Field label="Tour">
          <select value={form.tourId} onChange={(e) => set("tourId", e.target.value)}>
            <option value="">No tour (one-off show)</option>
            {refs.tours.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Venue">
          <select value={form.venueId} onChange={(e) => pickVenue(e.target.value)}>
            <option value="">Not in my venues (type below)</option>
            {venues.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
                {o.city ? `, ${o.city}` : ""}
              </option>
            ))}
          </select>
        </Field>
        {!form.venueId && (
          <Field label="Venue name">
            <input value={form.venueName} placeholder="e.g. House concert, Smith's backyard" onChange={(e) => set("venueName", e.target.value)} />
          </Field>
        )}
        <Field label="City">
          <input value={form.city} onChange={(e) => set("city", e.target.value)} />
        </Field>
        <Field label="State / region">
          <input value={form.region} onChange={(e) => set("region", e.target.value)} />
        </Field>
        <Field label="Country">
          <input value={form.country} onChange={(e) => set("country", e.target.value)} />
        </Field>
        <Field label="Event name">
          <input value={form.title} placeholder="e.g. Winter Fest" onChange={(e) => set("title", e.target.value)} />
        </Field>
        <Field label="Billing" wide>
          <input value={form.billing} placeholder="e.g. Headline, with The Openers" onChange={(e) => set("billing", e.target.value)} />
        </Field>
      </div>

      <h3 className="section-gap">Times</h3>
      <div className="grid-form">
        <Field label="Load-in">
          <TimeInput value={form.loadInAt} onChange={(v) => set("loadInAt", v)} />
        </Field>
        <Field label="Soundcheck">
          <TimeInput value={form.soundcheckAt} onChange={(v) => set("soundcheckAt", v)} />
        </Field>
        <Field label="Doors">
          <TimeInput value={form.doorsAt} onChange={(v) => set("doorsAt", v)} />
        </Field>
        <Field label="Set time">
          <TimeInput value={form.setAt} onChange={(v) => set("setAt", v)} />
        </Field>
        <Field label="Set length (minutes)">
          <input inputMode="numeric" value={form.setMinutes} onChange={(e) => set("setMinutes", e.target.value)} />
        </Field>
        <Field label="Curfew">
          <TimeInput value={form.curfewAt} onChange={(v) => set("curfewAt", v)} />
        </Field>
      </div>

      <h3 className="section-gap">Deal and tickets</h3>
      <div className="grid-form">
        <Field label="Deal">
          <select value={form.dealType} onChange={(e) => set("dealType", e.target.value as DealType)}>
            {dealTypes.map((d) => (
              <option key={d} value={d}>
                {dealLabels[d]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Currency">
          <select value={form.currency} onChange={(e) => set("currency", e.target.value)}>
            {[...new Set([form.currency, ...currencyList])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        {(form.dealType === "guarantee" || form.dealType === "versus") && (
          <Field label="Guarantee">
            <input inputMode="decimal" value={form.guarantee} placeholder="0.00" onChange={(e) => set("guarantee", e.target.value)} />
          </Field>
        )}
        {(form.dealType === "door_split" || form.dealType === "versus") && (
          <>
            <Field label="Door split (%)">
              <input inputMode="decimal" value={form.splitPct} placeholder="70" onChange={(e) => set("splitPct", e.target.value)} />
            </Field>
            <Field label="House costs off the top">
              <input inputMode="decimal" value={form.houseCosts} placeholder="0.00" onChange={(e) => set("houseCosts", e.target.value)} />
            </Field>
          </>
        )}
        <Field label="Ticket price">
          <input inputMode="decimal" value={form.ticketPrice} placeholder="0.00" onChange={(e) => set("ticketPrice", e.target.value)} />
        </Field>
        <Field label="Capacity">
          <input inputMode="numeric" value={form.capacity} placeholder={venueCap ? `${venueCap} (venue)` : ""} onChange={(e) => set("capacity", e.target.value)} />
        </Field>
        <Field label="Tickets sold">
          <input inputMode="numeric" value={form.ticketsSold} onChange={(e) => set("ticketsSold", e.target.value)} />
        </Field>
        <Field label="Comps / guest list">
          <input inputMode="numeric" value={form.comps} onChange={(e) => set("comps", e.target.value)} />
        </Field>
        <Field label="Deposit">
          <input inputMode="decimal" value={form.deposit} placeholder="0.00" onChange={(e) => set("deposit", e.target.value)} />
        </Field>
        <Field label="Deposit due">
          <input type="date" value={form.depositDueOn} onChange={(e) => set("depositDueOn", e.target.value)} />
        </Field>
        <Field label="Deposit received">
          <input type="date" value={form.depositReceivedOn} onChange={(e) => set("depositReceivedOn", e.target.value)} />
        </Field>
        <Field label="Settled on">
          <input type="date" value={form.settledOn} onChange={(e) => set("settledOn", e.target.value)} />
        </Field>
      </div>

      <h3 className="section-gap">People and details</h3>
      <div className="grid-form">
        <Field label="Promoter / booker">
          <input list="gig-contacts" value={form.promoter} placeholder="Start typing a contact" onChange={(e) => set("promoter", e.target.value)} />
        </Field>
        <Field label="Day-of contact">
          <input list="gig-contacts" value={form.dayContact} placeholder="Start typing a contact" onChange={(e) => set("dayContact", e.target.value)} />
        </Field>
        <datalist id="gig-contacts">
          {refs.contacts.map((c) => (
            <option key={c.id} value={c.name} />
          ))}
        </datalist>
        <Field label="Rider" wide>
          <textarea rows={2} value={form.rider} onChange={(e) => set("rider", e.target.value)} />
        </Field>
        <Field label="Hospitality (meals, drinks, rooms)" wide>
          <textarea rows={2} value={form.hospitality} onChange={(e) => set("hospitality", e.target.value)} />
        </Field>
        <Field label="Notes" wide>
          <textarea rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
      </div>

      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}
      <div className="row" style={{ marginTop: "0.75rem" }}>
        <button className="primary" onClick={save}>
          {id ? "Save" : "Add gig"}
        </button>
        {gig && (
          <button className="danger" onClick={remove}>
            Delete
          </button>
        )}
      </div>

      {gig && <Settlement gig={gig} refs={refs} />}
      {gig && <GigTasks gig={gig} refs={refs} />}
      {gig && (
        <TourSheetSection
          label="Tour Sheet"
          help="A printable page with times, venue specs, contacts and rider. It opens in your browser, where Print > Save as PDF makes the PDF."
          onExport={(withMoney) =>
            exportTourSheet([gig], refs, `${formatDay(gig.playOn, true)} · ${venueName(gig, refs.organizations)}`, gig.title ?? undefined, withMoney)
          }
          extra={
            tourGigs.length > 1 ? (
              <span className="muted small">For the whole tour, open it under Tours.</span>
            ) : null
          }
        />
      )}
    </aside>
  );
}

/** Deal, what has been paid, linked money and quick entry. */
function Settlement({ gig, refs }: { gig: Gig; refs: LiveRefs }) {
  const [linked, setLinked] = useState<live.LinkedTransaction[]>([]);
  const [candidates, setCandidates] = useState<Awaited<ReturnType<typeof live.candidateTransactions>>>([]);
  const [cats, setCats] = useState<money.Category[]>([]);
  const [accounts, setAccounts] = useState<money.Account[]>([]);
  const [entry, setEntry] = useState({ direction: "in" as "in" | "out", amount: "", occurredOn: gig.playOn <= today() ? today() : gig.playOn, categoryId: "cat_live_fees" as string | null, accountId: "", description: "" });
  const [pick, setPick] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [l, c, cs, as] = await Promise.all([live.linkedTransactions(gig.id), live.candidateTransactions(gig), money.listAllCategories(), money.listAccounts()]);
    setLinked(l);
    setCandidates(c);
    setCats(cs);
    setAccounts(as);
  }, [gig]);
  useEffect(() => {
    load().catch((e) => setError(errorMessage(e)));
  }, [load]);

  const m = refs.money.get(gig.id) ?? emptyMoney;
  const deal = dealPay(gig);
  const owed = owedCents(gig, m);
  const cap = gigCapacity(gig, refs.profiles);
  const where = venueName(gig, refs.organizations);
  const otherCurrency = linked.some((t) => t.currency !== gig.currency);

  async function record() {
    setError(null);
    const c = parseMoney(entry.amount);
    if (!c || c <= 0) return setError("Enter an amount, for example 250.00.");
    await money.saveTransaction(null, {
      occurredOn: entry.occurredOn,
      direction: entry.direction,
      amountCents: c,
      currency: gig.currency,
      accountId: orNull(entry.accountId),
      description: entry.description.trim() || (entry.direction === "in" ? `${where} payout` : `${where} expense`),
      categoryId: entry.categoryId,
      taxCategory: null,
      organizationId: gig.venueId,
      contactId: null,
      sourcePlatform: "Gig",
      royaltyExpectationId: null,
      cleared: false,
      notes: null,
      linkType: "gig",
      linkId: gig.id,
      externalId: null,
    });
    setEntry((e) => ({ ...e, amount: "", description: "" }));
    await Promise.all([load(), refs.reload()]);
  }

  async function link(txnId: string, gigId: string | null) {
    await live.linkTransactionToGig(txnId, gigId);
    setPick("");
    await Promise.all([load(), refs.reload()]);
  }

  async function markPaid() {
    await live.setGigStatus(gig, "paid");
    await refs.reload();
  }

  return (
    <div className="drawer-section">
      <h3>Settlement and money</h3>
      <ul className="counts">
        <li>
          <strong>
            <Money cents={deal.cents} currency={gig.currency} />
          </strong>
          <span className="muted small">owed under the deal ({deal.basis})</span>
        </li>
        <li>
          <strong>
            <Money cents={m.feeReceivedCents} currency={gig.currency} />
          </strong>
          <span className="muted small">fee received</span>
        </li>
        <li>
          <strong className={owed > 0 && (gig.status === "played" || gig.status === "paid") ? "warn-text" : ""}>
            <Money cents={owed} currency={gig.currency} />
          </strong>
          <span className="muted small">still owed</span>
        </li>
        <li>
          <strong>
            <Money cents={m.netCents} currency={gig.currency} colored />
          </strong>
          <span className="muted small">net after expenses</span>
        </li>
      </ul>
      <p className="muted small">
        {gig.ticketsSold !== null && gig.ticketPriceCents ? `Ticket gross ${formatMoney((gig.ticketsSold ?? 0) * gig.ticketPriceCents, gig.currency)}. ` : ""}
        {cap && gig.ticketsSold !== null ? `Attendance ${(gig.ticketsSold ?? 0) + (gig.comps ?? 0)} of ${cap} (${Math.round((((gig.ticketsSold ?? 0) + (gig.comps ?? 0)) / cap) * 100)}%). ` : ""}
        Income {formatMoney(m.incomeCents, gig.currency)}, expenses {formatMoney(m.expenseCents, gig.currency)}.
        {otherCurrency && " Some linked transactions are in another currency and are added as-is."}
      </p>
      {gig.status === "played" && owed === 0 && deal.cents > 0 && (
        <p className="notice small">
          Fully paid.{" "}
          <button className="link" onClick={markPaid}>
            Mark as Paid
          </button>
        </p>
      )}

      {linked.length > 0 && (
        <table className="compact">
          <tbody>
            {linked.map((t) => (
              <tr key={t.id}>
                <td className="when">{t.occurredOn}</td>
                <td>{t.description}</td>
                <td className="small muted">{t.categoryName ?? "Uncategorized"}</td>
                <td className="num">
                  <Money cents={t.direction === "in" ? t.amountCents : -t.amountCents} currency={t.currency} signed colored />
                </td>
                <td>
                  <button className="link" onClick={() => link(t.id, null)}>
                    Unlink
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <details>
        <summary>Record a payment or expense for this gig</summary>
        <div className="grid-form">
          <Field label="Money">
            <select
              value={entry.direction}
              onChange={(e) => {
                const d = e.target.value as "in" | "out";
                setEntry({ ...entry, direction: d, categoryId: d === "in" ? "cat_live_fees" : "cat_travel" });
              }}
            >
              <option value="in">In (fee, door, merch)</option>
              <option value="out">Out (travel, crew, gear)</option>
            </select>
          </Field>
          <Field label={`Amount (${gig.currency})`}>
            <input inputMode="decimal" aria-label="Payment amount" value={entry.amount} placeholder="0.00" onChange={(e) => setEntry({ ...entry, amount: e.target.value })} />
          </Field>
          <Field label="Date">
            <input type="date" value={entry.occurredOn} onChange={(e) => setEntry({ ...entry, occurredOn: e.target.value })} />
          </Field>
          <Field label="Category">
            <CategorySelect categories={cats} value={entry.categoryId} direction={entry.direction} onChange={(v) => setEntry({ ...entry, categoryId: v })} aria-label="Payment category" />
          </Field>
          <Field label="Account">
            <select value={entry.accountId} onChange={(e) => setEntry({ ...entry, accountId: e.target.value })}>
              <option value="">No account (cash, not on a statement)</option>
              {accounts
                .filter((a) => !a.archived)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Description">
            <input value={entry.description} placeholder={entry.direction === "in" ? `${where} payout` : "e.g. Fuel, van rental"} onChange={(e) => setEntry({ ...entry, description: e.target.value })} />
          </Field>
        </div>
        <div className="row" style={{ marginTop: "0.5rem" }}>
          <button onClick={record}>Add to Money</button>
          <span className="muted small">It shows under Transactions too, linked to this gig.</span>
        </div>
      </details>

      <details>
        <summary>Link a transaction that is already in Money</summary>
        {candidates.length === 0 ? (
          <p className="muted small">No unlinked transactions within two weeks of the show. Import the bank statement first, or link from the transaction itself.</p>
        ) : (
          <div className="row">
            <select className="grow" aria-label="Transaction to link" value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">Choose a transaction near {formatDay(gig.playOn)}…</option>
              {candidates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.occurredOn} · {t.description} · {t.direction === "in" ? "+" : "−"}
                  {formatMoney(t.amountCents, t.currency)}
                </option>
              ))}
            </select>
            <button disabled={!pick} onClick={() => link(pick, gig.id)}>
              Link
            </button>
          </div>
        )}
      </details>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function GigTasks({ gig, refs }: { gig: Gig; refs: LiveRefs }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => live.tasksFor("gig", gig.id).then(setTasks), [gig.id]);
  useEffect(() => {
    load();
  }, [load]);
  const where = venueName(gig, refs.organizations);
  const template = useMemo(() => advanceChecklist(gig, where), [gig, where]);
  const have = new Set(tasks.map((t) => t.autoKey));
  const missing = template.filter((t) => !have.has(t.autoKey)).length;

  return (
    <div className="drawer-section">
      <h3>Tasks and reminders</h3>
      <TaskList tasks={tasks} onChanged={load} link={{ type: "gig", id: gig.id }} />
      {missing > 0 && (
        <div className="row" style={{ marginTop: "0.5rem" }}>
          <button
            onClick={async () => {
              const n = await live.addTemplateTasks(template, "gig", gig.id);
              setNotice(`Added ${n} advance task${n === 1 ? "" : "s"}, dated from the show.`);
              load();
            }}
          >
            Add advance checklist ({missing})
          </button>
          <span className="muted small">Advance email, rider, promo, times, guest list, settlement and thank-you.</span>
        </div>
      )}
      {notice && <p className="notice small">{notice}</p>}
    </div>
  );
}

export function TourSheetSection({ label, help, onExport, extra }: { label: string; help: string; onExport: (withMoney: boolean) => Promise<string | null>; extra?: ReactNode }) {
  const [withMoney, setWithMoney] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="drawer-section">
      <h3>{label}</h3>
      <p className="muted small">{help}</p>
      <div className="row">
        <button
          onClick={async () => {
            setError(null);
            try {
              const p = await onExport(withMoney);
              if (p) setMsg(`Saved to ${p} and opened in your browser.`);
            } catch (e) {
              setError(errorMessage(e));
            }
          }}
        >
          Export Tour Sheet…
        </button>
        <label className="check small">
          <input type="checkbox" checked={withMoney} onChange={(e) => setWithMoney(e.target.checked)} />
          Include deal and money
        </label>
        {extra}
      </div>
      {msg && <p className="notice small">{msg}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
