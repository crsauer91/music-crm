import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { label, organizationTypes, type Contact, type Organization, type OrganizationType, type Tag } from "../db/schema";
import * as repo from "../data/repo";
import { errorMessage } from "../api";
import { Field, TagPicker, orNull } from "./common";

const fields = ["name", "website", "email", "phone", "address", "city", "region", "country", "notes"] as const;
type Form = Record<(typeof fields)[number], string> & { type: OrganizationType };
const blank: Form = { name: "", type: "venue", website: "", email: "", phone: "", address: "", city: "", region: "", country: "", notes: "" };

export function OrganizationsPage({ initialOpen }: { initialOpen?: string | null } = {}) {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [tagMap, setTagMap] = useState<Map<string, Set<string>>>(new Map());
  const [search, setSearch] = useState("");
  const [type, setType] = useState<OrganizationType | "">("");
  const [selected, setSelected] = useState<string | "new" | null>(initialOpen ?? null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [o, c, t, tm] = await Promise.all([repo.listOrganizations(), repo.listContacts(), repo.listTags(), repo.tagMap("organization")]);
      setOrgs(o);
      setContacts(c);
      setTags(t);
      setTagMap(tm);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const people = useMemo(() => {
    const m = new Map<string, Contact[]>();
    contacts.forEach((c) => c.organizationId && m.set(c.organizationId, [...(m.get(c.organizationId) ?? []), c]));
    return m;
  }, [contacts]);

  const q = search.trim().toLowerCase();
  const filtered = orgs.filter((o) => (!type || o.type === type) && (!q || [o.name, o.city, o.website, o.notes].join(" ").toLowerCase().includes(q)));

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <div className="page-head">
          <h1>Organizations</h1>
          <button className="primary" onClick={() => setSelected("new")}>
            New organization
          </button>
        </div>
        <div className="card row filters">
          <input className="grow" placeholder="Search name, city, website, notes" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={type} onChange={(e) => setType(e.target.value as OrganizationType | "")}>
            <option value="">All types</option>
            {organizationTypes.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </select>
        </div>
        {error && <p className="error">{error}</p>}
        <section className="card">
          {orgs.length === 0 ? (
            <p className="muted">Venues, labels, distributors, PROs, publishers and media outlets go here.</p>
          ) : (
            <table className="clickable">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>City</th>
                  <th>Website</th>
                  <th>People</th>
                  <th>Tags</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((o) => (
                  <tr key={o.id} className={selected === o.id ? "selected" : ""} onClick={() => setSelected(o.id)}>
                    <td>{o.name}</td>
                    <td>{label(o.type)}</td>
                    <td>{o.city}</td>
                    <td className="small">{o.website}</td>
                    <td>{people.get(o.id)?.length ?? 0}</td>
                    <td className="small">
                      {tags
                        .filter((t) => tagMap.get(o.id)?.has(t.id))
                        .map((t) => t.name)
                        .join(", ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
      {selected && (
        <OrganizationDetail
          key={selected}
          org={selected === "new" ? null : (orgs.find((o) => o.id === selected) ?? null)}
          people={selected === "new" ? [] : (people.get(selected) ?? [])}
          tags={tags}
          tagIds={selected === "new" ? new Set() : (tagMap.get(selected) ?? new Set())}
          onClose={() => setSelected(null)}
          onChanged={async (id) => {
            await load();
            if (id !== undefined) setSelected(id);
          }}
        />
      )}
    </div>
  );
}

function OrganizationDetail({
  org,
  people,
  tags,
  tagIds,
  onClose,
  onChanged,
}: {
  org: Organization | null;
  people: Contact[];
  tags: Tag[];
  tagIds: Set<string>;
  onClose: () => void;
  onChanged: (selectId?: string | null) => void;
}) {
  const [form, setForm] = useState<Form>(() => (org ? { ...blank, ...Object.fromEntries(fields.map((k) => [k, org[k] ?? ""])), type: org.type } : blank));
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      const values = { ...Object.fromEntries(fields.map((k) => [k, orNull(form[k])])), name: form.name.trim(), type: form.type };
      const id = await repo.saveOrganization(org?.id ?? null, values as Parameters<typeof repo.saveOrganization>[1]);
      onChanged(id);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function remove() {
    if (!org) return;
    if (!(await ask(`Delete ${org.name}? People linked to it are kept and unlinked.`, { title: "Delete organization", kind: "warning" }))) return;
    await repo.softDeleteOrganization(org.id);
    onChanged(null);
  }

  const set = (k: keyof Form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <aside className="drawer">
      <header className="drawer-head">
        <h2>{org ? org.name : "New organization"}</h2>
        <button className="close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      {error && <p className="error">{error}</p>}
      <form className="grid-form" onSubmit={save}>
        <Field label="Name" wide>
          <input value={form.name} onChange={(e) => set("name", e.target.value)} required autoFocus={!org} />
        </Field>
        <Field label="Type">
          <select value={form.type} onChange={(e) => set("type", e.target.value)}>
            {organizationTypes.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Website">
          <input value={form.website} onChange={(e) => set("website", e.target.value)} />
        </Field>
        <Field label="Email">
          <input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} />
        </Field>
        <Field label="Phone">
          <input value={form.phone} onChange={(e) => set("phone", e.target.value)} />
        </Field>
        <Field label="Address" wide>
          <input value={form.address} onChange={(e) => set("address", e.target.value)} />
        </Field>
        <Field label="City">
          <input value={form.city} onChange={(e) => set("city", e.target.value)} />
        </Field>
        <Field label="State / region">
          <input value={form.region} onChange={(e) => set("region", e.target.value)} />
        </Field>
        <Field label="Country">
          <input value={form.country} onChange={(e) => set("country", e.target.value)} />
        </Field>
        <Field label="Notes" wide>
          <textarea rows={3} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        <div className="row wide">
          <button className="primary" type="submit">
            {org ? "Save changes" : "Create organization"}
          </button>
          {org && <button type="button" onClick={remove}>Delete</button>}
        </div>
      </form>
      {org && (
        <>
          <section className="drawer-section">
            <h3>Tags</h3>
            <TagPicker
              all={tags}
              selected={tagIds}
              onAdd={async (name) => {
                await repo.addTag("organization", org.id, await repo.ensureTag(name, tags));
                onChanged(org.id);
              }}
              onRemove={async (id) => {
                await repo.removeTag("organization", org.id, id);
                onChanged(org.id);
              }}
            />
          </section>
          <section className="drawer-section">
            <h3>People</h3>
            {people.length === 0 ? (
              <p className="muted small">Link people from their contact page.</p>
            ) : (
              <ul className="timeline">
                {people.map((p) => (
                  <li key={p.id}>
                    <span className="grow">{p.name}</span>
                    <span className="muted small">{p.title ?? label(p.type)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </aside>
  );
}
