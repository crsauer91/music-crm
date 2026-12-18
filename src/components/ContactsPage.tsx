import { useCallback, useEffect, useMemo, useState } from "react";
import { contactTypes, label, type Contact, type ContactType, type Organization, type Tag } from "../db/schema";
import * as repo from "../data/repo";
import { errorMessage, saveTextAs } from "../api";
import { contactsCsv, matchesSegment, type SegmentFilter } from "../lib/segments";
import { ContactDetail } from "./ContactDetail";
import { ScoreBadge, today } from "./common";

const PAGE = 500;
type Sort = "name" | "score" | "recent";

export function ContactsPage({ onFindDuplicates, onSaveSegment, initialOpen }: { onFindDuplicates: () => void; onSaveSegment: (f: SegmentFilter) => void; initialOpen?: string | null }) {
  const [rows, setRows] = useState<Contact[]>([]);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [tagMap, setTagMap] = useState<Map<string, Set<string>>>(new Map());
  const [followUps, setFollowUps] = useState<repo.FollowUp[]>([]);
  const [search, setSearch] = useState("");
  const [type, setType] = useState<ContactType | "">("");
  const [tag, setTag] = useState("");
  const [sort, setSort] = useState<Sort>("name");
  const [selected, setSelected] = useState<string | null | "new">(initialOpen ?? null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const in7 = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
      const [c, o, t, tm, f] = await Promise.all([repo.listContacts(), repo.listOrganizations(), repo.listTags(), repo.tagMap("contact"), repo.followUpsDue(in7)]);
      setRows(c);
      setOrgs(o);
      setTags(t);
      setTagMap(tm);
      setFollowUps(f);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filter: SegmentFilter = useMemo(
    () => ({ search: search || undefined, types: type ? [type] : undefined, tagsAny: tag ? [tag] : undefined }),
    [search, type, tag],
  );

  const filtered = useMemo(() => {
    const empty = new Set<string>();
    const out = rows.filter((c) => matchesSegment(c, tagMap.get(c.id) ?? empty, filter));
    if (sort === "score") out.sort((a, b) => b.engagementScore - a.engagementScore);
    if (sort === "recent") out.sort((a, b) => (b.lastInteractionAt ?? "").localeCompare(a.lastInteractionAt ?? ""));
    return out;
  }, [rows, tagMap, filter, sort]);

  const orgName = useCallback((id: string | null) => orgs.find((o) => o.id === id)?.name ?? "", [orgs]);
  const tagNames = useCallback((id: string) => tags.filter((t) => tagMap.get(id)?.has(t.id)).map((t) => t.name), [tags, tagMap]);

  async function exportCsv() {
    try {
      await saveTextAs(`contacts-${today()}.csv`, contactsCsv(filtered, tagNames, orgName), "csv");
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const todayStr = today();

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <div className="page-head">
          <h1>Contacts</h1>
          <div className="row">
            <button onClick={onFindDuplicates}>Find duplicates</button>
            <button className="primary" onClick={() => setSelected("new")}>
              New contact
            </button>
          </div>
        </div>

        {followUps.length > 0 && (
          <section className="card followups">
            <h2>Follow-ups this week</h2>
            <ul>
              {followUps.map((f) => (
                <li key={f.interaction.id}>
                  <span className={f.interaction.followUpOn! < todayStr ? "overdue" : "when"}>{f.interaction.followUpOn}</span>{" "}
                  <button className="link" onClick={() => setSelected(f.interaction.contactId)}>
                    {f.contactName}
                  </button>{" "}
                  <span className="muted">{f.interaction.summary}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="card row filters">
          <input className="grow" placeholder="Search name, email, phone, city, notes" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={type} onChange={(e) => setType(e.target.value as ContactType | "")}>
            <option value="">All types</option>
            {contactTypes.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </select>
          <select value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">Any tag</option>
            {tags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="name">Sort by name</option>
            <option value="score">Most engaged first</option>
            <option value="recent">Most recent contact first</option>
          </select>
          <button onClick={exportCsv} disabled={filtered.length === 0}>
            Export CSV
          </button>
          <button onClick={() => onSaveSegment(filter)}>Save as segment</button>
        </div>
        {error && <p className="error">{error}</p>}

        <section className="card">
          <p className="muted small">
            {filtered.length} of {rows.length} contacts
            {filtered.length > PAGE ? `, showing the first ${PAGE}; narrow the search to see more` : ""}
          </p>
          {rows.length === 0 ? (
            <p className="muted">No contacts yet. Add one, or bring in a list from Import.</p>
          ) : (
            <table className="clickable">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Organization</th>
                  <th>Email</th>
                  <th>City</th>
                  <th>Tags</th>
                  <th title="Engagement score">Score</th>
                  <th>Last contact</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, PAGE).map((c) => (
                  <tr key={c.id} className={selected === c.id ? "selected" : ""} onClick={() => setSelected(c.id)}>
                    <td>{c.name}</td>
                    <td>{label(c.type)}</td>
                    <td>{orgName(c.organizationId)}</td>
                    <td>
                      {c.email}
                      {c.emailOptOut && <span className="muted small"> (opted out)</span>}
                    </td>
                    <td>{c.city}</td>
                    <td className="small">{tagNames(c.id).join(", ")}</td>
                    <td>
                      <ScoreBadge score={c.engagementScore} />
                    </td>
                    <td className="small">{c.lastInteractionAt?.slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
      {selected && (
        <ContactDetail
          key={selected}
          contactId={selected === "new" ? null : selected}
          tags={tags}
          organizations={orgs}
          contacts={rows}
          onClose={() => setSelected(null)}
          onChanged={(id) => {
            load();
            if (id && selected === "new") setSelected(id);
          }}
        />
      )}
    </div>
  );
}
