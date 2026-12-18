import { useCallback, useEffect, useState, type FormEvent } from "react";
import { asc, eq, isNull } from "drizzle-orm";
import { db, nowIso } from "../db/client";
import { contacts, contactTypes, type Contact, type ContactType } from "../db/schema";
import { errorMessage } from "../api";

// Minimal contacts screen so Phase 0 has real data to back up, restore and
// export. Phase 1 replaces it with the full contacts and fans module.
export function ContactsPage() {
  const [rows, setRows] = useState<Contact[]>([]);
  const [name, setName] = useState("");
  const [type, setType] = useState<ContactType>("fan");
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await db.select().from(contacts).where(isNull(contacts.deletedAt)).orderBy(asc(contacts.name)));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const now = nowIso();
    try {
      await db.insert(contacts).values({
        id: crypto.randomUUID(),
        name: name.trim(),
        type,
        email: email.trim() || null,
        city: city.trim() || null,
        createdAt: now,
        updatedAt: now,
      });
      setName("");
      setEmail("");
      setCity("");
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function remove(id: string) {
    const now = nowIso();
    await db.update(contacts).set({ deletedAt: now, updatedAt: now }).where(eq(contacts.id, id));
    await load();
  }

  return (
    <div className="page">
      <h1>Contacts</h1>
      <form className="card row" onSubmit={add}>
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <select value={type} onChange={(e) => setType(e.target.value as ContactType)}>
          {contactTypes.map((t) => (
            <option key={t} value={t}>
              {t.replace("_", " ")}
            </option>
          ))}
        </select>
        <input placeholder="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input placeholder="City" value={city} onChange={(e) => setCity(e.target.value)} />
        <button className="primary" type="submit">
          Add
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      <section className="card">
        {rows.length === 0 ? (
          <p className="muted">No contacts yet. Add one above, then try Backups &amp; data.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Type</th>
                <th>Email</th>
                <th>City</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>{c.type.replace("_", " ")}</td>
                  <td>{c.email}</td>
                  <td>{c.city}</td>
                  <td>
                    <button onClick={() => remove(c.id)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
