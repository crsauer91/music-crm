// Tour Sheet: a printable page per tour or gig (dates, venues, times, contacts,
// venue specs, rider) for the band, crew, tour manager or booking agent.
// It is a self-contained HTML file; the app opens it in the default browser,
// where Print > Save as PDF makes the PDF.

import { formatMoney } from "./money";
import { dealLabels, formatDay, formatTime, statusLabels } from "./live";
import type { DealType, GigStatus } from "../db/schema";

export interface SheetContact {
  role: string;
  name: string;
  phone?: string | null;
  email?: string | null;
}

export interface SheetGig {
  playOn: string;
  status: GigStatus;
  title?: string | null;
  venue: string;
  address?: string | null;
  city?: string | null;
  loadInAt?: string | null;
  soundcheckAt?: string | null;
  doorsAt?: string | null;
  setAt?: string | null;
  setMinutes?: number | null;
  curfewAt?: string | null;
  billing?: string | null;
  capacity?: number | null;
  dealType: DealType;
  currency: string;
  guaranteeCents?: number | null;
  splitPct?: number | null;
  ticketPriceCents?: number | null;
  depositCents?: number | null;
  stageSpecs?: string | null;
  paSpecs?: string | null;
  loadInNotes?: string | null;
  parkingNotes?: string | null;
  hospitality?: string | null;
  rider?: string | null;
  notes?: string | null;
  contacts: SheetContact[];
}

export interface SheetOptions {
  title: string;
  subtitle?: string;
  includeMoney: boolean;
  generatedOn: string;
}

export const htmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const text = (s: string | null | undefined) => (s ? htmlEscape(s).replace(/\r?\n/g, "<br>") : "");

function dealSummary(g: SheetGig): string {
  const money = (c: number | null | undefined) => (c ? formatMoney(c, g.currency) : "");
  switch (g.dealType) {
    case "guarantee":
      return `Guarantee ${money(g.guaranteeCents)}`;
    case "door_split":
      return `${g.splitPct ?? 0}% of the door`;
    case "versus":
      return `${money(g.guaranteeCents)} vs. ${g.splitPct ?? 0}% of the door`;
    default:
      return dealLabels.none;
  }
}

function row(label: string, value: string): string {
  return value ? `<tr><th>${htmlEscape(label)}</th><td>${value}</td></tr>` : "";
}

function gigSection(g: SheetGig, o: SheetOptions): string {
  const times = [
    ["Load-in", g.loadInAt],
    ["Soundcheck", g.soundcheckAt],
    ["Doors", g.doorsAt],
    ["Set", g.setAt ? `${formatTime(g.setAt)}${g.setMinutes ? ` (${g.setMinutes} min)` : ""}` : null],
    ["Curfew", g.curfewAt],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `<span class="time"><b>${k}</b> ${htmlEscape(k === "Set" ? String(v) : formatTime(v))}</span>`)
    .join("");
  const contacts = g.contacts
    .map((c) => `<tr><th>${htmlEscape(c.role)}</th><td>${htmlEscape(c.name)}${c.phone ? ` · ${htmlEscape(c.phone)}` : ""}${c.email ? ` · ${htmlEscape(c.email)}` : ""}</td></tr>`)
    .join("");
  const money = o.includeMoney
    ? row("Deal", htmlEscape(dealSummary(g))) +
      row("Tickets", g.ticketPriceCents ? htmlEscape(formatMoney(g.ticketPriceCents, g.currency)) : "") +
      row("Deposit", g.depositCents ? htmlEscape(formatMoney(g.depositCents, g.currency)) : "")
    : "";
  return `<section class="gig">
  <h2>${htmlEscape(formatDay(g.playOn, true))} · ${htmlEscape(g.venue)}${g.city ? `, ${htmlEscape(g.city)}` : ""}</h2>
  <p class="meta">${htmlEscape(statusLabels[g.status])}${g.title ? ` · ${htmlEscape(g.title)}` : ""}${g.billing ? ` · ${htmlEscape(g.billing)}` : ""}</p>
  ${times ? `<p class="times">${times}</p>` : ""}
  <table>
    ${row("Address", text(g.address))}
    ${row("Capacity", g.capacity ? String(g.capacity) : "")}
    ${contacts}
    ${money}
    ${row("Load-in", text(g.loadInNotes))}
    ${row("Parking", text(g.parkingNotes))}
    ${row("Stage", text(g.stageSpecs))}
    ${row("PA", text(g.paSpecs))}
    ${row("Hospitality", text(g.hospitality))}
    ${row("Rider", text(g.rider))}
    ${row("Notes", text(g.notes))}
  </table>
</section>`;
}

export function buildTourSheet(gigs: readonly SheetGig[], o: SheetOptions): string {
  const sorted = [...gigs].sort((a, b) => a.playOn.localeCompare(b.playOn));
  const overview =
    sorted.length > 1
      ? `<table class="overview"><thead><tr><th>Date</th><th>City</th><th>Venue</th><th>Doors</th><th>Set</th><th>Status</th></tr></thead><tbody>${sorted
          .map(
            (g) =>
              `<tr><td>${htmlEscape(formatDay(g.playOn))}</td><td>${htmlEscape(g.city ?? "")}</td><td>${htmlEscape(g.venue)}</td><td>${htmlEscape(formatTime(g.doorsAt))}</td><td>${htmlEscape(formatTime(g.setAt))}</td><td>${htmlEscape(statusLabels[g.status])}</td></tr>`,
          )
          .join("")}</tbody></table>`
      : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${htmlEscape(o.title)} · Tour Sheet</title>
<style>
  body { font: 11pt/1.4 -apple-system, "Segoe UI", Roboto, sans-serif; color: #111; max-width: 820px; margin: 2rem auto; padding: 0 1rem; }
  h1 { font-size: 20pt; margin: 0; }
  h2 { font-size: 13pt; margin: 0 0 0.2rem; }
  .sub, .meta, footer { color: #555; }
  .meta { margin: 0 0 0.4rem; }
  .times { display: flex; flex-wrap: wrap; gap: 0.4rem 1.2rem; margin: 0.3rem 0 0.5rem; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; vertical-align: top; padding: 0.25rem 0.4rem; border-bottom: 1px solid #ddd; }
  .gig th { width: 8.5rem; color: #555; font-weight: 500; }
  .overview { margin: 1rem 0 1.5rem; }
  .overview th { color: #555; font-weight: 500; }
  .gig { border-top: 2px solid #111; padding-top: 0.6rem; margin-top: 1.2rem; break-inside: avoid; }
  .print { position: fixed; top: 1rem; right: 1rem; font: inherit; padding: 0.4rem 0.9rem; border-radius: 6px; border: 1px solid #888; background: #fff; cursor: pointer; }
  footer { margin-top: 2rem; font-size: 9pt; }
  @media print { .print { display: none; } body { margin: 0; } }
</style>
</head>
<body>
<button class="print" onclick="window.print()">Print or save as PDF</button>
<h1>${htmlEscape(o.title)}</h1>
${o.subtitle ? `<p class="sub">${htmlEscape(o.subtitle)}</p>` : ""}
${overview}
${sorted.map((g) => gigSection(g, o)).join("\n")}
<footer>Tour Sheet from Music CRM · ${htmlEscape(o.generatedOn)}</footer>
</body>
</html>
`;
}
