import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import {
  contactTypes,
  interactionChannels,
  label,
  preferredChannels,
  socialKeys,
  type Contact,
  type ContactType,
  type Interaction,
  type InteractionChannel,
  type Organization,
  type PreferredChannel,
  type Relationship,
  type Socials,
  type Tag,
} from "../db/schema";
import * as repo from "../data/repo";
import { errorMessage, saveTextAs } from "../api";
import { parseSocials, stringifySocials } from "../lib/dedupe";
import { scoreLabel } from "../lib/engagement";
import { Field, ScoreBadge, TagPicker, orNull, today } from "./common";

const socialLabel: Record<string, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  x: "X / Twitter",
  youtube: "YouTube",
  spotify: "Spotify",
  facebook: "Facebook",
  website: "Website",
};

type Form = {
  name: string;
  type: ContactType;
  email: string;
  email2: string;
  phone: string;
  phone2: string;
  organizationId: string;
  title: string;
  city: string;
  region: string;
  country: string;
  birthday: string;
  preferredChannel: string;
  consentAt: string;
  consentSource: string;
  emailOptOut: boolean;
  notes: string;
  socials: Socials;
};

const blank: Form = {
  name: "",
  type: "fan",
  email: "",
  email2: "",
  phone: "",
  phone2: "",
  organizationId: "",
  title: "",
  city: "",
  region: "",
  country: "",
  birthday: "",
  preferredChannel: "",
  consentAt: "",
  consentSource: "",
  emailOptOut: false,
  notes: "",
  socials: {},
};

function toForm(c: Contact): Form {
  return {
    name: c.name,
    type: c.type,
    email: c.email ?? "",
    email2: c.email2 ?? "",
    phone: c.phone ?? "",
    phone2: c.phone2 ?? "",
    organizationId: c.organizationId ?? "",
    title: c.title ?? "",
    city: c.city ?? "",
    region: c.region ?? "",
    country: c.country ?? "",
    birthday: c.birthday ?? "",
    preferredChannel: c.preferredChannel ?? "",
    consentAt: c.consentAt ?? "",
    consentSource: c.consentSource ?? "",
    emailOptOut: c.emailOptOut,
    notes: c.notes ?? "",
    socials: parseSocials(c.socials),
  };
}

function fromForm(f: Form) {
  return {
    name: f.name.trim(),
    type: f.type,
    email: orNull(f.email),
    email2: orNull(f.email2),
    phone: orNull(f.phone),
    phone2: orNull(f.phone2),
    organizationId: orNull(f.organizationId),
    title: orNull(f.title),
    city: orNull(f.city),
    region: orNull(f.region),
    country: orNull(f.country),
    birthday: orNull(f.birthday),
    preferredChannel: (orNull(f.preferredChannel) as PreferredChannel | null) ?? null,
    consentAt: orNull(f.consentAt),
    consentSource: orNull(f.consentSource),
    emailOptOut: f.emailOptOut,
    notes: orNull(f.notes),
    socials: stringifySocials(f.socials),
  };
}

export function ContactDetail({
  contactId,
  tags,
  organizations,
  contacts,
  onClose,
  onChanged,
}: {
  contactId: string | null;
  tags: Tag[];
  organizations: Organization[];
  contacts: Contact[];
  onClose: () => void;
  onChanged: (id?: string) => void;
}) {
  const [contact, setContact] = useState<Contact | null>(null);
  const [form, setForm] = useState<Form>(blank);
  const [tagIds, setTagIds] = useState<Set<string>>(new Set());
  const [ints, setInts] = useState<Interaction[]>([]);
  const [rels, setRels] = useState<Relationship[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    if (!contactId) {
      setContact(null);
      setForm(blank);
      setTagIds(new Set());
      setInts([]);
      setRels([]);
      return;
    }
    const [c, tm, i, r] = await Promise.all([repo.getContact(contactId), repo.tagMap("contact"), repo.listInteractions(contactId), repo.listRelationships(contactId)]);
    if (!c) return;
    setContact(c);
    setForm(toForm(c));
    setTagIds(tm.get(contactId) ?? new Set());
    setInts(i);
    setRels(r);
    setDirty(false);
  }, [contactId]);

  useEffect(() => {
    setError(null);
    setNotice(null);
    load().catch((e) => setError(errorMessage(e)));
  }, [load]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setDirty(true);
  };

  async function guard(fn: () => Promise<void>) {
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return setError("Name is required");
    return guard(async () => {
      if (contact) {
        await repo.updateContact(contact.id, fromForm(form));
        await load();
        onChanged(contact.id);
      } else {
        const id = await repo.createContact(fromForm(form));
        onChanged(id);
      }
      setNotice("Saved");
    });
  };

  const addTag = (name: string) =>
    guard(async () => {
      if (!contact) return;
      const id = await repo.ensureTag(name, tags);
      await repo.addTag("contact", contact.id, id);
      await load();
      onChanged(contact.id);
    });

  const removeTag = (tagId: string) =>
    guard(async () => {
      if (!contact) return;
      await repo.removeTag("contact", contact.id, tagId);
      await load();
      onChanged(contact.id);
    });

  const remove = () =>
    guard(async () => {
      if (!contact) return;
      if (!(await ask(`Delete ${contact.name}? It can be brought back by restoring a backup.`, { title: "Delete contact", kind: "warning" }))) return;
      await repo.softDeleteContact(contact.id);
      onChanged();
      onClose();
    });

  const exportPerson = () =>
    guard(async () => {
      if (!contact) return;
      const data = await repo.exportPerson(contact.id);
      const path = await saveTextAs(`${contact.name.replace(/[^\w -]+/g, "")} - personal data.json`, JSON.stringify(data, null, 2), "json");
      if (path) setNotice(`Saved to ${path}`);
    });

  const erase = () =>
    guard(async () => {
      if (!contact) return;
      const ok = await ask(
        `Permanently erase ${contact.name}? This removes the contact, their interactions, tags, relationships and change history, and cannot be undone in the app.\n\nOlder backups still contain this person until they age out of the backup history (up to 12 months), or until you delete those backup files.`,
        { title: "Erase this person", kind: "warning", okLabel: "Erase permanently" },
      );
      if (!ok) return;
      await repo.eraseContact(contact.id);
      onChanged();
      onClose();
    });

  const name = (id: string | null) => contacts.find((c) => c.id === id)?.name ?? organizations.find((o) => o.id === id)?.name ?? "(deleted)";

  return (
    <aside className="drawer">
      <header className="drawer-head">
        <h2>{contact ? contact.name : "New contact"}</h2>
        {contact && (
          <span className="muted">
            <ScoreBadge score={contact.engagementScore} /> {scoreLabel(contact.engagementScore)}
          </span>
        )}
        <button className="close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}

      <form onSubmit={save} className="grid-form">
        <Field label="Name" wide>
          <input value={form.name} onChange={(e) => set("name", e.target.value)} required autoFocus={!contact} />
        </Field>
        <Field label="Type">
          <select value={form.type} onChange={(e) => set("type", e.target.value as ContactType)}>
            {contactTypes.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Organization">
          <select value={form.organizationId} onChange={(e) => set("organizationId", e.target.value)}>
            <option value="">None</option>
            {organizations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Email">
          <input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} />
        </Field>
        <Field label="Second email">
          <input type="email" value={form.email2} onChange={(e) => set("email2", e.target.value)} />
        </Field>
        <Field label="Phone">
          <input value={form.phone} onChange={(e) => set("phone", e.target.value)} />
        </Field>
        <Field label="Second phone">
          <input value={form.phone2} onChange={(e) => set("phone2", e.target.value)} />
        </Field>
        <Field label="Job title">
          <input value={form.title} onChange={(e) => set("title", e.target.value)} />
        </Field>
        <Field label="Birthday">
          <input type="date" value={form.birthday} onChange={(e) => set("birthday", e.target.value)} />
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
        <Field label="Preferred channel">
          <select value={form.preferredChannel} onChange={(e) => set("preferredChannel", e.target.value)}>
            <option value="">Not set</option>
            {preferredChannels.map((c) => (
              <option key={c} value={c}>
                {label(c)}
              </option>
            ))}
          </select>
        </Field>
        {socialKeys.map((k) => (
          <Field key={k} label={socialLabel[k]}>
            <input value={form.socials[k] ?? ""} onChange={(e) => set("socials", { ...form.socials, [k]: e.target.value })} />
          </Field>
        ))}
        <fieldset className="consent wide">
          <legend>Marketing consent</legend>
          <Field label="Consent date">
            <input type="date" value={form.consentAt} onChange={(e) => set("consentAt", e.target.value)} />
          </Field>
          <Field label="How they gave it">
            <input value={form.consentSource} placeholder="e.g. signup sheet at show" onChange={(e) => set("consentSource", e.target.value)} />
          </Field>
          <label className="check">
            <input type="checkbox" checked={form.emailOptOut} onChange={(e) => set("emailOptOut", e.target.checked)} /> Opted out of email
          </label>
        </fieldset>
        <Field label="Notes" wide>
          <textarea rows={3} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        <div className="row wide">
          <button className="primary" type="submit" disabled={contact !== null && !dirty}>
            {contact ? "Save changes" : "Create contact"}
          </button>
        </div>
      </form>

      {contact && (
        <>
          <section className="drawer-section">
            <h3>Tags</h3>
            <TagPicker all={tags} selected={tagIds} onAdd={addTag} onRemove={removeTag} />
          </section>

          <InteractionsSection contactId={contact.id} items={ints} onChanged={() => guard(async () => (await load(), onChanged(contact.id)))} />

          <RelationshipsSection
            contact={contact}
            items={rels}
            contacts={contacts}
            organizations={organizations}
            nameOf={name}
            onChanged={() => guard(load)}
          />

          <section className="drawer-section">
            <h3>Privacy and record</h3>
            <p className="muted small">
              Added {contact.createdAt.slice(0, 10)}
              {contact.source ? ` from ${contact.source}` : ""}. For a data request, export everything held on this person, or erase them.
            </p>
            <div className="row">
              <button onClick={exportPerson}>Export this person</button>
              <button onClick={erase} className="danger">
                Erase this person
              </button>
              <button onClick={remove}>Delete</button>
            </div>
          </section>
        </>
      )}
    </aside>
  );
}

function InteractionsSection({ contactId, items, onChanged }: { contactId: string; items: Interaction[]; onChanged: () => void }) {
  const [occurredAt, setOccurredAt] = useState(today());
  const [channel, setChannel] = useState<InteractionChannel>("email");
  const [summary, setSummary] = useState("");
  const [followUpOn, setFollowUpOn] = useState("");

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!summary.trim()) return;
    await repo.addInteraction({ contactId, occurredAt, channel, summary: summary.trim(), followUpOn: orNull(followUpOn) });
    setSummary("");
    setFollowUpOn("");
    onChanged();
  }

  return (
    <section className="drawer-section">
      <h3>Interactions</h3>
      <form className="row" onSubmit={add}>
        <input type="date" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} required />
        <select value={channel} onChange={(e) => setChannel(e.target.value as InteractionChannel)}>
          {interactionChannels.map((c) => (
            <option key={c} value={c}>
              {label(c)}
            </option>
          ))}
        </select>
        <input className="grow" placeholder="What happened" value={summary} onChange={(e) => setSummary(e.target.value)} required />
        <label className="inline muted small">
          Follow up
          <input type="date" value={followUpOn} onChange={(e) => setFollowUpOn(e.target.value)} />
        </label>
        <button type="submit">Log</button>
      </form>
      {items.length === 0 ? (
        <p className="muted small">Nothing logged yet. Shows, purchases and messages here raise the engagement score.</p>
      ) : (
        <ul className="timeline">
          {items.map((i) => (
            <li key={i.id}>
              <span className="when">{i.occurredAt.slice(0, 10)}</span>
              <span className="pill">{label(i.channel)}</span>
              <span className="grow">{i.summary}</span>
              {i.followUpOn && (
                <label className="inline small" title="Follow-up done">
                  <input
                    type="checkbox"
                    checked={i.followUpDone}
                    onChange={async (e) => {
                      await repo.setFollowUpDone(i.id, e.target.checked);
                      onChanged();
                    }}
                  />
                  follow up {i.followUpOn}
                </label>
              )}
              <button
                className="link"
                onClick={async () => {
                  await repo.deleteInteraction(i);
                  onChanged();
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RelationshipsSection({
  contact,
  items,
  contacts,
  organizations,
  nameOf,
  onChanged,
}: {
  contact: Contact;
  items: Relationship[];
  contacts: Contact[];
  organizations: Organization[];
  nameOf: (id: string | null) => string;
  onChanged: () => void;
}) {
  const [target, setTarget] = useState("");
  const [role, setRole] = useState("");
  const [strength, setStrength] = useState("");

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!target) return;
    const [kind, id] = target.split(":");
    await repo.addRelationship({
      contactId: contact.id,
      relatedContactId: kind === "c" ? id : null,
      organizationId: kind === "o" ? id : null,
      role: orNull(role),
      strength: strength ? Number(strength) : null,
    });
    setTarget("");
    setRole("");
    setStrength("");
    onChanged();
  }

  return (
    <section className="drawer-section">
      <h3>Relationships</h3>
      <form className="row" onSubmit={add}>
        <select className="grow" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Connect to…</option>
          <optgroup label="People">
            {contacts
              .filter((c) => c.id !== contact.id)
              .map((c) => (
                <option key={c.id} value={`c:${c.id}`}>
                  {c.name}
                </option>
              ))}
          </optgroup>
          <optgroup label="Organizations">
            {organizations.map((o) => (
              <option key={o.id} value={`o:${o.id}`}>
                {o.name}
              </option>
            ))}
          </optgroup>
        </select>
        <input placeholder="Role, e.g. booker, plus-one, producer" value={role} onChange={(e) => setRole(e.target.value)} />
        <select value={strength} onChange={(e) => setStrength(e.target.value)} title="Strength">
          <option value="">Strength</option>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {"★".repeat(n)}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!target}>
          Add
        </button>
      </form>
      {items.length > 0 && (
        <ul className="timeline">
          {items.map((r) => {
            const other = r.contactId === contact.id ? (r.relatedContactId ?? r.organizationId) : r.contactId;
            return (
              <li key={r.id}>
                <span className="grow">
                  {nameOf(other)}
                  {r.role && <span className="muted"> · {r.role}</span>}
                  {r.strength && <span className="muted"> · {"★".repeat(r.strength)}</span>}
                </span>
                <button
                  className="link"
                  onClick={async () => {
                    await repo.deleteRelationship(r.id);
                    onChanged();
                  }}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
