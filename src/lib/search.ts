// Search across the whole app (Cmd/Ctrl+K). Pure ranking so it can be tested.

export type SearchKind = "page" | "contact" | "organization" | "gig" | "tour" | "release" | "track" | "agreement" | "product" | "guide";

export interface SearchItem {
  kind: SearchKind;
  id: string;
  title: string;
  subtitle?: string | null;
  /** Extra text that matches but is not shown (emails, codes, notes). */
  extra?: (string | null | undefined)[];
}

export const kindLabel: Record<SearchKind, string> = {
  page: "Page",
  contact: "Contact",
  organization: "Organization",
  gig: "Gig",
  tour: "Tour",
  release: "Release",
  track: "Track",
  agreement: "Agreement",
  product: "Merch",
  guide: "Help",
};

const kindOrder: SearchKind[] = ["page", "contact", "organization", "gig", "release", "track", "agreement", "product", "tour", "guide"];

/** Lowercase and strip accents, so "beyonce" finds "Beyoncé". */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function searchItems(items: SearchItem[], query: string, limit = 30): SearchItem[] {
  const q = fold(query.trim());
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: { item: SearchItem; rank: number }[] = [];
  for (const item of items) {
    const title = fold(item.title);
    const hay = [title, fold(item.subtitle ?? ""), ...(item.extra ?? []).map((e) => fold(e ?? ""))].join(" \u0001 ");
    if (!tokens.every((t) => hay.includes(t))) continue;
    let rank: number;
    if (title === q) rank = 0;
    else if (title.startsWith(q)) rank = 1;
    else if (title.split(/[\s\-–,.()/&]+/).some((w) => w.startsWith(tokens[0]))) rank = 2;
    else if (tokens.every((t) => title.includes(t))) rank = 3;
    else rank = 4;
    scored.push({ item, rank });
  }
  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      kindOrder.indexOf(a.item.kind) - kindOrder.indexOf(b.item.kind) ||
      a.item.title.localeCompare(b.item.title),
  );
  return scored.slice(0, limit).map((s) => s.item);
}
