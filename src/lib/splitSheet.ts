// Split sheet: a printable page per song (or a whole release) listing who
// owns what share of the publishing and the master, with codes and signature
// lines. Like the Tour Sheet it is a self-contained HTML file the app opens
// in the browser, where Print > Save as PDF makes the PDF.

import { htmlEscape } from "./tourSheet";
import { formatDuration, formatIsrc, shareTypeLabels, splitRoleLabels, splitTotals } from "./catalog";
import { formatDay } from "./live";
import type { ShareType, SplitRole } from "../db/schema";

export interface SheetSplit {
  partyName: string;
  role: SplitRole;
  shareType: ShareType;
  percentage: number;
  pro?: string | null;
  ipi?: string | null;
  email?: string | null;
}

export interface SheetTrack {
  title: string;
  trackNo?: number | null;
  isrc?: string | null;
  iswc?: string | null;
  durationSeconds?: number | null;
  writers?: string | null;
  producers?: string | null;
  splits: SheetSplit[];
}

export interface SplitSheetOptions {
  title: string;
  artist?: string | null;
  releaseTitle?: string | null;
  releaseOn?: string | null;
  upc?: string | null;
  generatedOn: string;
}

const pct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0+$/, "")}%`;

function trackSection(t: SheetTrack): string {
  const meta = [
    t.isrc && `ISRC ${htmlEscape(formatIsrc(t.isrc))}`,
    t.iswc && `ISWC ${htmlEscape(t.iswc)}`,
    t.durationSeconds ? `Length ${formatDuration(t.durationSeconds)}` : null,
    t.writers && `Written by ${htmlEscape(t.writers)}`,
    t.producers && `Produced by ${htmlEscape(t.producers)}`,
  ].filter(Boolean);
  const totals = splitTotals(t.splits);
  const tables = (["publishing", "master"] as const)
    .map((type) => {
      const list = t.splits.filter((s) => s.shareType === type);
      if (list.length === 0) return "";
      const total = totals.find((x) => x.shareType === type)!;
      return `<h3>${htmlEscape(shareTypeLabels[type])}</h3>
  <table>
    <thead><tr><th>Name</th><th>Role</th><th>PRO</th><th>IPI / CAE</th><th class="num">Share</th><th class="sig">Signature and date</th></tr></thead>
    <tbody>${list
      .map(
        (s) =>
          `<tr><td>${htmlEscape(s.partyName)}${s.email ? `<br><small>${htmlEscape(s.email)}</small>` : ""}</td><td>${htmlEscape(splitRoleLabels[s.role])}</td><td>${htmlEscape(s.pro ?? "")}</td><td>${htmlEscape(s.ipi ?? "")}</td><td class="num">${pct(s.percentage)}</td><td class="sig"></td></tr>`,
      )
      .join("")}</tbody>
    <tfoot><tr><th colspan="4">Total</th><th class="num ${total.state === "complete" ? "" : "bad"}">${pct(total.total)}</th><th></th></tr></tfoot>
  </table>`;
    })
    .join("\n");
  return `<section class="track">
  <h2>${t.trackNo ? `${t.trackNo}. ` : ""}${htmlEscape(t.title)}</h2>
  ${meta.length ? `<p class="meta">${meta.join(" · ")}</p>` : ""}
  ${tables || `<p class="meta">No splits entered yet.</p>`}
</section>`;
}

export function buildSplitSheet(tracks: readonly SheetTrack[], o: SplitSheetOptions): string {
  const sub = [o.artist, o.releaseTitle && o.releaseTitle !== o.title ? o.releaseTitle : null, o.releaseOn ? `Release ${formatDay(o.releaseOn, true)}` : null, o.upc ? `UPC ${o.upc}` : null]
    .filter(Boolean)
    .map((s) => htmlEscape(String(s)))
    .join(" · ");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${htmlEscape(o.title)} · Split sheet</title>
<style>
  body { font: 11pt/1.4 -apple-system, "Segoe UI", Roboto, sans-serif; color: #111; max-width: 860px; margin: 2rem auto; padding: 0 1rem; }
  h1 { font-size: 20pt; margin: 0; }
  h2 { font-size: 14pt; margin: 0 0 0.2rem; }
  h3 { font-size: 11pt; margin: 0.8rem 0 0.3rem; }
  .sub, .meta, footer, .intro { color: #555; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; vertical-align: top; padding: 0.3rem 0.4rem; border-bottom: 1px solid #ddd; }
  thead th { color: #555; font-weight: 500; }
  .num { text-align: right; white-space: nowrap; }
  .sig { width: 30%; }
  td.sig { height: 2rem; }
  .bad { color: #b00020; }
  .track { border-top: 2px solid #111; padding-top: 0.6rem; margin-top: 1.4rem; break-inside: avoid; }
  .print { position: fixed; top: 1rem; right: 1rem; font: inherit; padding: 0.4rem 0.9rem; border-radius: 6px; border: 1px solid #888; background: #fff; cursor: pointer; }
  footer { margin-top: 2rem; font-size: 9pt; }
  @media print { .print { display: none; } body { margin: 0; } }
</style>
</head>
<body>
<button class="print" onclick="window.print()">Print or save as PDF</button>
<h1>Split sheet: ${htmlEscape(o.title)}</h1>
${sub ? `<p class="sub">${sub}</p>` : ""}
<p class="intro">By signing, each party agrees to the ownership shares below. Publishing covers the song (composition); master covers the recording. Each adds up to 100%.</p>
${tracks.map(trackSection).join("\n")}
<footer>Split sheet from Music CRM · ${htmlEscape(o.generatedOn)}</footer>
</body>
</html>
`;
}
