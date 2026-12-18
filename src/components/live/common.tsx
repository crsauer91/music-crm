// Shared pieces for the live screens (gigs, tours, venues, calendar, tasks).
import { useCallback, useEffect, useMemo, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import type { Contact, Gig, GigStatus, Organization, Tour, VenueProfile } from "../../db/schema";
import * as live from "../../data/liveRepo";
import { listContacts, listOrganizations } from "../../data/repo";
import { api } from "../../api";
import { conflictLabels, findConflicts, formatTime, parseTime, statusLabels, type Conflict, type GigMoney } from "../../lib/live";
import { buildTourSheet, type SheetContact, type SheetGig } from "../../lib/tourSheet";
import { today } from "../common";

export interface LiveRefs {
  gigs: Gig[];
  tours: Tour[];
  organizations: Organization[];
  profiles: Map<string, VenueProfile>;
  contacts: Contact[];
  money: Map<string, GigMoney>;
  conflicts: Map<string, Conflict>;
  reload: () => Promise<void>;
}

/** Everything the live screens look up: gigs, tours, organizations, venue profiles, contacts, linked money and conflicts. */
export function useLiveRefs(): LiveRefs | null {
  const [refs, setRefs] = useState<Omit<LiveRefs, "reload" | "conflicts"> | null>(null);
  const reload = useCallback(async () => {
    const [gigs, tours, organizations, profiles, contacts, money] = await Promise.all([
      live.listGigs(),
      live.listTours(),
      listOrganizations(),
      live.venueProfileMap(),
      listContacts(),
      live.gigMoneyMap(),
    ]);
    setRefs({ gigs, tours, organizations, profiles, contacts, money });
  }, []);
  useEffect(() => {
    reload().catch(() => {});
  }, [reload]);
  const conflicts = useMemo(() => findConflicts(refs?.gigs ?? []), [refs?.gigs]);
  return refs ? { ...refs, conflicts, reload } : null;
}

/** "Mohawk" for a gig at a venue organization, else its typed venue, title or "Venue TBA". */
export function venueName(g: Pick<Gig, "venueId" | "venueName" | "title">, orgs: readonly Organization[]): string {
  return (g.venueId && orgs.find((o) => o.id === g.venueId)?.name) || g.venueName || g.title || "Venue TBA";
}

export function gigLabel(g: Gig, orgs: readonly Organization[]): string {
  const v = venueName(g, orgs);
  return g.city && !v.includes(g.city) ? `${v}, ${g.city}` : v;
}

/** The gig's capacity, or its venue's. */
export const gigCapacity = (g: Pick<Gig, "capacity" | "venueId">, profiles: ReadonlyMap<string, VenueProfile>) =>
  g.capacity ?? (g.venueId ? (profiles.get(g.venueId)?.capacity ?? null) : null);

export function StatusPill({ status }: { status: GigStatus }) {
  return <span className={`gig-status gs-${status}`}>{statusLabels[status]}</span>;
}

export function ConflictBadge({ conflict }: { conflict: Conflict | undefined }) {
  if (!conflict) return null;
  return (
    <span className={`conflict conflict-${conflict.kind}`} title={conflictLabels[conflict.kind]}>
      ⚠ {conflictLabels[conflict.kind]}
    </span>
  );
}

/** A time box that accepts "8pm", "20:00" or "2030" and stores HH:MM. */
export function TimeInput({ value, onChange, ...rest }: { value: string; onChange: (v: string) => void; "aria-label"?: string }) {
  const [text, setText] = useState(value ? formatTime(value) : "");
  const [bad, setBad] = useState(false);
  useEffect(() => setText(value ? formatTime(value) : ""), [value]);
  return (
    <input
      aria-label={rest["aria-label"]}
      className={bad ? "invalid" : ""}
      value={text}
      placeholder="e.g. 8:30pm"
      onChange={(e) => {
        setText(e.target.value);
        setBad(false);
      }}
      onBlur={() => {
        const t = parseTime(text);
        if (t === null) return setBad(true);
        onChange(t);
        setText(t ? formatTime(t) : "");
      }}
    />
  );
}

/** Whole number or null from a text box. */
export const intOrNull = (s: string) => {
  const n = Number(s.replace(/[,\s]/g, ""));
  return s.trim() && Number.isFinite(n) ? Math.round(n) : null;
};

/** Builds the Tour Sheet for some gigs, asks where to save it and opens it in the browser. */
export async function exportTourSheet(gigs: readonly Gig[], refs: LiveRefs, title: string, subtitle: string | undefined, includeMoney: boolean): Promise<string | null> {
  const contact = (id: string | null, role: string): SheetContact[] => {
    const c = id ? refs.contacts.find((x) => x.id === id) : undefined;
    return c ? [{ role, name: c.name, phone: c.phone, email: c.email }] : [];
  };
  const sheet: SheetGig[] = gigs
    .filter((g) => g.status !== "cancelled")
    .map((g) => {
      const org = g.venueId ? refs.organizations.find((o) => o.id === g.venueId) : undefined;
      const p = g.venueId ? refs.profiles.get(g.venueId) : undefined;
      const address = org ? [org.address, org.city, org.region].filter(Boolean).join(", ") : null;
      return {
        ...g,
        venue: venueName(g, refs.organizations),
        address,
        city: g.city ?? org?.city ?? null,
        capacity: gigCapacity(g, refs.profiles),
        stageSpecs: p?.stageSpecs,
        paSpecs: p?.paSpecs,
        loadInNotes: p?.loadInNotes,
        parkingNotes: p?.parkingNotes,
        hospitality: [p?.hospitality, g.hospitality].filter(Boolean).join("\n") || null,
        contacts: [...contact(g.promoterContactId, "Promoter"), ...contact(g.dayContactId, "Day-of contact")],
      };
    });
  const html = buildTourSheet(sheet, { title, subtitle, includeMoney, generatedOn: today() });
  const safe = title.replace(/[^\w\- ]+/g, "").trim() || "Tour Sheet";
  const path = await save({ defaultPath: `${safe} - Tour Sheet.html`, filters: [{ name: "Web page", extensions: ["html"] }] });
  if (!path) return null;
  await api.writeTextFile(path, html);
  await api.openExport(path);
  return path;
}
