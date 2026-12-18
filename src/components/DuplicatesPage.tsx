import { useCallback, useEffect, useState } from "react";
import { label, type Contact } from "../db/schema";
import * as repo from "../data/repo";
import { errorMessage } from "../api";
import { findDuplicateGroups, type DuplicateGroup } from "../lib/dedupe";

/** Lists contacts that look like the same person and merges them on request. */
export function DuplicatesPage({ onBack }: { onBack: () => void }) {
  const [contacts, setContacts] = useState<Map<string, Contact>>(new Map());
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [keep, setKeep] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const all = await repo.listContacts();
      setContacts(new Map(all.map((c) => [c.id, c])));
      const g = findDuplicateGroups(all);
      setGroups(g);
      // Keep the most complete record by default.
      const filled = (c: Contact) => Object.values(c).filter((v) => v !== null && v !== "").length;
      const map = new Map(all.map((c) => [c.id, c]));
      setKeep(Object.fromEntries(g.map((grp, i) => [i, [...grp.ids].sort((a, b) => filled(map.get(b)!) - filled(map.get(a)!))[0]])));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function merge(i: number) {
    const g = groups[i];
    const primary = keep[i];
    try {
      await repo.mergeContacts(primary, g.ids.filter((id) => id !== primary));
      setNotice(`Merged into ${contacts.get(primary)?.name}. Interactions, tags and relationships moved over.`);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="page wide-page">
      <div className="page-head">
        <h1>Possible duplicates</h1>
        <button onClick={onBack}>Back to contacts</button>
      </div>
      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}
      {groups.length === 0 && <p className="card muted">No duplicates found. People are matched by email, phone, the ID from another system, or the same full name in the same city.</p>}
      {groups.map((g, i) => (
        <section className="card" key={g.ids.join()}>
          <p className="muted small">Same {g.reasons.join(", ")}. Choose the record to keep; the others are folded into it.</p>
          <table>
            <tbody>
              {g.ids.map((id) => {
                const c = contacts.get(id)!;
                return (
                  <tr key={id}>
                    <td>
                      <input type="radio" name={`keep-${i}`} checked={keep[i] === id} onChange={() => setKeep({ ...keep, [i]: id })} />
                    </td>
                    <td>{c.name}</td>
                    <td>{label(c.type)}</td>
                    <td>{[c.email, c.email2].filter(Boolean).join(", ")}</td>
                    <td>{[c.phone, c.phone2].filter(Boolean).join(", ")}</td>
                    <td>{c.city}</td>
                    <td className="small muted">{c.source ?? "added by hand"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <button className="primary" onClick={() => merge(i)}>
            Merge {g.ids.length} records
          </button>
        </section>
      ))}
    </div>
  );
}
