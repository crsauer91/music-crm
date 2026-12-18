import { useCallback, useEffect, useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { contactTypes, label, type Contact, type Organization, type Segment, type Tag } from "../db/schema";
import * as repo from "../data/repo";
import { errorMessage, saveTextAs } from "../api";
import { cleanFilter, contactsCsv, mailchimpCsv, matchesSegment, parseFilter, type SegmentFilter } from "../lib/segments";
import { Field, ScoreBadge, today } from "./common";

function TagSelect({ tags, value, onChange }: { tags: Tag[]; value: string[] | undefined; onChange: (v: string[]) => void }) {
  const v = value ?? [];
  return (
    <div className="tags">
      {v.map((id) => (
        <span className="chip" key={id}>
          {tags.find((t) => t.id === id)?.name ?? "?"}
          <button type="button" onClick={() => onChange(v.filter((x) => x !== id))}>
            ×
          </button>
        </span>
      ))}
      <select value="" onChange={(e) => e.target.value && onChange([...v, e.target.value])}>
        <option value="">Add…</option>
        {tags
          .filter((t) => !v.includes(t.id))
          .map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
      </select>
    </div>
  );
}

const num = (s: string) => (s.trim() === "" || Number.isNaN(Number(s)) ? undefined : Number(s));

export function SegmentsPage({ draft, onDraftUsed }: { draft: SegmentFilter | null; onDraftUsed: () => void }) {
  const [segments, setSegments] = useState<Segment[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [tagMap, setTagMap] = useState<Map<string, Set<string>>>(new Map());
  const [current, setCurrent] = useState<Segment | null>(null);
  const [name, setName] = useState("");
  const [filter, setFilter] = useState<SegmentFilter>({ emailable: true });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, c, o, t, tm] = await Promise.all([repo.listSegments(), repo.listContacts(), repo.listOrganizations(), repo.listTags(), repo.tagMap("contact")]);
      setSegments(s);
      setContacts(c);
      setOrgs(o);
      setTags(t);
      setTagMap(tm);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (draft) {
      setCurrent(null);
      setName("");
      setFilter({ emailable: true, ...cleanFilter(draft) });
      onDraftUsed();
    }
  }, [draft, onDraftUsed]);

  const open = (s: Segment | null) => {
    setCurrent(s);
    setName(s?.name ?? "");
    setFilter(s ? parseFilter(s.filter) : { emailable: true });
    setNotice(null);
    setError(null);
  };

  const members = useMemo(() => {
    const empty = new Set<string>();
    return contacts.filter((c) => matchesSegment(c, tagMap.get(c.id) ?? empty, filter));
  }, [contacts, tagMap, filter]);

  const upd = (patch: Partial<SegmentFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const tagNames = (id: string) => tags.filter((t) => tagMap.get(id)?.has(t.id)).map((t) => t.name);
  const orgName = (id: string | null) => orgs.find((o) => o.id === id)?.name ?? "";
  const fileBase = (name.trim() || "segment").replace(/[^\w -]+/g, "");

  async function run(fn: () => Promise<void>) {
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const save = () =>
    run(async () => {
      if (!name.trim()) throw new Error("Give the segment a name first");
      const id = await repo.saveSegment(current?.id ?? null, name.trim(), cleanFilter(filter));
      await load();
      setCurrent({ id, name: name.trim(), filter: JSON.stringify(cleanFilter(filter)) } as Segment);
      setNotice("Segment saved");
    });

  const remove = () =>
    run(async () => {
      if (!current || !(await ask(`Delete the segment "${current.name}"? The contacts in it are not affected.`, { title: "Delete segment" }))) return;
      await repo.deleteSegment(current);
      open(null);
      await load();
    });

  const exportMailchimp = () =>
    run(async () => {
      const { csv, count } = mailchimpCsv(members, tagNames);
      const path = await saveTextAs(`${fileBase} - mailchimp ${today()}.csv`, csv, "csv");
      if (path) setNotice(`${count} contacts saved for Mailchimp to ${path}. People without an email or who opted out were left out.`);
    });

  const exportCsv = () =>
    run(async () => {
      const path = await saveTextAs(`${fileBase} ${today()}.csv`, contactsCsv(members, tagNames, orgName), "csv");
      if (path) setNotice(`Saved to ${path}`);
    });

  return (
    <div className="page wide-page">
      <div className="page-head">
        <h1>Segments</h1>
        <button onClick={() => open(null)}>New segment</button>
      </div>
      <div className="split">
        <nav className="card seg-list">
          {segments.length === 0 && <p className="muted small">Saved segments appear here, for example "Austin superfans" or "Press list".</p>}
          {segments.map((s) => (
            <button key={s.id} className={current?.id === s.id ? "active" : ""} onClick={() => open(s)}>
              {s.name}
            </button>
          ))}
        </nav>
        <div>
          <section className="card grid-form">
            <Field label="Segment name" wide>
              <input value={name} placeholder="e.g. Austin superfans" onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Text search">
              <input value={filter.search ?? ""} onChange={(e) => upd({ search: e.target.value })} />
            </Field>
            <Field label="Organization">
              <select value={filter.organizationId ?? ""} onChange={(e) => upd({ organizationId: e.target.value || undefined })}>
                <option value="">Any</option>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Types" wide>
              <div className="row">
                {contactTypes.map((t) => (
                  <label key={t} className="check">
                    <input
                      type="checkbox"
                      checked={filter.types?.includes(t) ?? false}
                      onChange={(e) => upd({ types: e.target.checked ? [...(filter.types ?? []), t] : filter.types?.filter((x) => x !== t) })}
                    />
                    {label(t)}
                  </label>
                ))}
              </div>
            </Field>
            <Field label="Has any of these tags">
              <TagSelect tags={tags} value={filter.tagsAny} onChange={(v) => upd({ tagsAny: v })} />
            </Field>
            <Field label="Has all of these tags">
              <TagSelect tags={tags} value={filter.tagsAll} onChange={(v) => upd({ tagsAll: v })} />
            </Field>
            <Field label="Has none of these tags">
              <TagSelect tags={tags} value={filter.tagsNone} onChange={(v) => upd({ tagsNone: v })} />
            </Field>
            <Field label="Minimum engagement score">
              <input type="number" min={0} max={100} value={filter.minScore ?? ""} onChange={(e) => upd({ minScore: num(e.target.value) })} />
            </Field>
            <Field label="City">
              <input value={filter.city ?? ""} onChange={(e) => upd({ city: e.target.value })} />
            </Field>
            <Field label="State / region">
              <input value={filter.region ?? ""} onChange={(e) => upd({ region: e.target.value })} />
            </Field>
            <Field label="Country">
              <input value={filter.country ?? ""} onChange={(e) => upd({ country: e.target.value })} />
            </Field>
            <Field label="In touch within the last N days">
              <input type="number" min={1} value={filter.activeWithinDays ?? ""} onChange={(e) => upd({ activeWithinDays: num(e.target.value) })} />
            </Field>
            <Field label="Not in touch for N days or more">
              <input type="number" min={1} value={filter.inactiveForDays ?? ""} onChange={(e) => upd({ inactiveForDays: num(e.target.value) })} />
            </Field>
            <div className="wide row">
              <label className="check">
                <input type="checkbox" checked={!!filter.emailable} onChange={(e) => upd({ emailable: e.target.checked })} /> Has an email and has not opted out
              </label>
              <label className="check">
                <input type="checkbox" checked={!!filter.consentOnly} onChange={(e) => upd({ consentOnly: e.target.checked })} /> Gave marketing consent
              </label>
            </div>
            <div className="wide row">
              <button className="primary" onClick={save}>
                {current ? "Save changes" : "Save segment"}
              </button>
              <button onClick={exportMailchimp} disabled={members.length === 0}>
                Export for Mailchimp
              </button>
              <button onClick={exportCsv} disabled={members.length === 0}>
                Export CSV
              </button>
              {current && (
                <button onClick={remove} className="danger">
                  Delete segment
                </button>
              )}
            </div>
            {error && <p className="error wide">{error}</p>}
            {notice && <p className="notice wide">{notice}</p>}
          </section>
          <section className="card">
            <h2>
              {members.length} {members.length === 1 ? "person" : "people"}
            </h2>
            <table>
              <tbody>
                {members.slice(0, 100).map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>{label(c.type)}</td>
                    <td>{c.email}</td>
                    <td>{c.city}</td>
                    <td>
                      <ScoreBadge score={c.engagementScore} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {members.length > 100 && <p className="muted small">Showing the first 100. Exports include everyone.</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
