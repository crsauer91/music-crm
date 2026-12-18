import { useEffect, useMemo, useRef, useState } from "react";
import { label } from "../db/schema";
import { listContacts, listOrganizations } from "../data/repo";
import { listGigs, listTours } from "../data/liveRepo";
import { listAgreements, listProducts, listReleases, listTracks } from "../data/catalogRepo";
import { errorMessage } from "../api";
import { kindLabel, searchItems, type SearchItem } from "../lib/search";
import { guideSections } from "./HelpPage";

export interface PageEntry {
  id: string;
  title: string;
  keywords?: string;
}

async function loadIndex(pages: PageEntry[]): Promise<SearchItem[]> {
  const [contacts, orgs, gigs, tours, releases, tracks, agreements, products] = await Promise.all([
    listContacts(),
    listOrganizations(),
    listGigs(),
    listTours(),
    listReleases(),
    listTracks(),
    listAgreements(),
    listProducts(),
  ]);
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));
  const releaseTitle = new Map(releases.map((r) => [r.id, r.title]));
  return [
    ...pages.map((p) => ({ kind: "page" as const, id: p.id, title: p.title, extra: [p.keywords] })),
    ...contacts.map((c) => ({
      kind: "contact" as const,
      id: c.id,
      title: c.name,
      subtitle: [label(c.type), c.organizationId ? orgName.get(c.organizationId) : null, c.city].filter(Boolean).join(" · "),
      extra: [c.email, c.email2, c.phone, c.phone2, c.title, c.region, c.country],
    })),
    ...orgs.map((o) => ({
      kind: "organization" as const,
      id: o.id,
      title: o.name,
      subtitle: [label(o.type), o.city].filter(Boolean).join(" · "),
      extra: [o.email, o.phone, o.website, o.region, o.country],
    })),
    ...gigs.map((g) => ({
      kind: "gig" as const,
      id: g.id,
      title: g.title || g.venueName || (g.venueId ? orgName.get(g.venueId) : null) || "Show",
      subtitle: [g.playOn, g.venueName ?? (g.venueId ? orgName.get(g.venueId) : null), g.city, label(g.status)].filter(Boolean).join(" · "),
      extra: [g.region, g.country, g.billing],
    })),
    ...tours.map((t) => ({ kind: "tour" as const, id: t.id, title: t.name, subtitle: [t.startOn, t.endOn].filter(Boolean).join(" to ") })),
    ...releases.map((r) => ({
      kind: "release" as const,
      id: r.id,
      title: r.title,
      subtitle: [r.artist, label(r.type), r.releaseOn].filter(Boolean).join(" · "),
      extra: [r.upc, r.catalogNumber],
    })),
    ...tracks.map((t) => ({
      kind: "track" as const,
      // Tracks open their release.
      id: t.releaseId ?? "",
      title: t.title,
      subtitle: [t.releaseId ? releaseTitle.get(t.releaseId) : "No release", t.isrc].filter(Boolean).join(" · "),
      extra: [t.isrc, t.iswc, t.writers, t.producers],
    })),
    ...agreements.map((a) => ({
      kind: "agreement" as const,
      id: a.id,
      title: a.title,
      subtitle: [label(a.type), label(a.status), a.organizationId ? orgName.get(a.organizationId) : null].filter(Boolean).join(" · "),
    })),
    ...products.map((p) => ({
      kind: "product" as const,
      id: p.id,
      title: p.variant ? `${p.name} (${p.variant})` : p.name,
      subtitle: [label(p.kind), p.sku].filter(Boolean).join(" · "),
      extra: [p.sku],
    })),
    ...guideSections.map((s) => ({ kind: "guide" as const, id: s.id, title: s.title, subtitle: "User guide", extra: [s.text] })),
  ];
}

export function SearchPalette({ pages, onClose, onPick }: { pages: PageEntry[]; onClose: () => void; onPick: (item: SearchItem) => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState<SearchItem[] | null>(null);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    loadIndex(pages)
      .then(setIndex)
      .catch((e) => setError(errorMessage(e)));
  }, [pages]);

  const results = useMemo(() => {
    if (!index) return [];
    // Tracks without a release have nowhere to open.
    return searchItems(index.filter((i) => i.kind !== "track" || i.id), query, 40);
  }, [index, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter" && results[active]) {
      e.preventDefault();
      onPick(results[active]);
    }
  }

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-label="Search everything" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <input
          ref={inputRef}
          type="search"
          placeholder="Search contacts, gigs, releases, merch, pages, help…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search everything"
          aria-controls="palette-results"
          aria-activedescendant={results[active] ? `palette-${active}` : undefined}
        />
        {error && <p className="error">{error}</p>}
        {!index && !error && <p className="muted small palette-hint">Loading…</p>}
        {index && query.trim() && results.length === 0 && <p className="muted small palette-hint">Nothing matches "{query}".</p>}
        {index && !query.trim() && <p className="muted small palette-hint">Type a name, email, city, venue, ISRC, SKU or page. ↑ ↓ to choose, Enter to open, Esc to close.</p>}
        <ul className="palette-results" id="palette-results" role="listbox" ref={listRef}>
          {results.map((r, i) => (
            <li
              key={`${r.kind}-${r.id}-${r.title}-${i}`}
              id={`palette-${i}`}
              data-idx={i}
              role="option"
              aria-selected={i === active}
              className={i === active ? "active" : ""}
              onMouseEnter={() => setActive(i)}
              onClick={() => onPick(r)}
            >
              <span className="palette-kind">{kindLabel[r.kind]}</span>
              <span className="palette-title">{r.title}</span>
              {r.subtitle && <span className="palette-sub">{r.subtitle}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
