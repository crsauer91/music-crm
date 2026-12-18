import { useCallback, useEffect, useMemo, useState } from "react";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { contactTypes, label, type ContactType, type ImportRun } from "../db/schema";
import * as repo from "../data/repo";
import { api, errorMessage } from "../api";
import { parseCsv } from "../lib/csv";
import { autoMap, detectPreset, fieldsFor, headerSignature, presets, rowHash, splitTags, type ImportTarget, type Mapping } from "../lib/importMapping";
import { planContactImport, planOrganizationImport, type DuplicatePolicy, type ExistingData, type ImportPlan } from "../lib/importPlan";
import { newId, nowIso } from "../db/client";

interface Loaded {
  fileName: string;
  headers: string[];
  rows: string[][];
  hashes: string[];
}

const policyText: Record<DuplicatePolicy, string> = {
  fill: "Merge: fill in blank fields on the existing record (recommended)",
  overwrite: "Merge: values from this file replace existing ones",
  skip: "Skip rows that match an existing record",
};

export function ImportPage() {
  const [target, setTarget] = useState<ImportTarget>("contacts");
  const [file, setFile] = useState<Loaded | null>(null);
  const [presetId, setPresetId] = useState("generic");
  const [mapping, setMapping] = useState<Mapping>({});
  const [remembered, setRemembered] = useState(false);
  const [policy, setPolicy] = useState<DuplicatePolicy>("fill");
  const [defaultType, setDefaultType] = useState<ContactType>("fan");
  const [extraTags, setExtraTags] = useState("");
  const [existing, setExisting] = useState<ExistingData | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [history, setHistory] = useState<ImportRun[]>([]);
  const [showAllFields, setShowAllFields] = useState(false);

  const loadHistory = useCallback(() => repo.listImports().then(setHistory).catch(() => {}), []);
  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const preset = presets.find((p) => p.id === presetId)!;

  async function prepare(t: ImportTarget, f: Loaded) {
    const sig = headerSignature(t, f.headers);
    const saved = await repo.savedMapping(sig);
    const detected = detectPreset(f.headers);
    setPresetId(saved?.preset ?? detected.id);
    setMapping(saved?.mapping ?? autoMap(f.headers, t));
    setRemembered(!!saved);
    setExisting(await repo.loadImportContext(t));
  }

  async function chooseFile() {
    setError(null);
    setResult(null);
    const path = await open({ multiple: false, directory: false, filters: [{ name: "CSV", extensions: ["csv", "txt", "tsv"] }] });
    if (!path) return;
    setBusy("Reading file…");
    try {
      const text = await api.readTextFile(path);
      const { headers, rows } = parseCsv(text);
      if (headers.length === 0) throw new Error("That file looks empty.");
      const hashes = await Promise.all(rows.map((r) => rowHash(target, r)));
      const loaded = { fileName: path.split(/[\\/]/).pop() ?? path, headers, rows, hashes };
      setFile(loaded);
      await prepare(target, loaded);
    } catch (e) {
      setError(errorMessage(e));
      setFile(null);
    } finally {
      setBusy(null);
    }
  }

  async function changeTarget(t: ImportTarget) {
    setTarget(t);
    if (file) {
      const hashes = await Promise.all(file.rows.map((r) => rowHash(t, r)));
      const f = { ...file, hashes };
      setFile(f);
      await prepare(t, f);
    }
  }

  const plan: ImportPlan | null = useMemo(() => {
    if (!file || !existing) return null;
    const opts = {
      headers: file.headers,
      rows: file.rows,
      hashes: file.hashes,
      mapping,
      preset,
      policy,
      defaultContactType: defaultType,
      extraTags: splitTags(extraTags),
      now: nowIso(),
      newId,
    };
    return target === "contacts" ? planContactImport(opts, existing) : planOrganizationImport(opts, existing);
  }, [file, existing, mapping, preset, policy, defaultType, extraTags, target]);

  async function runImport() {
    if (!file || !plan) return;
    setError(null);
    setBusy("Backing up before import…");
    try {
      try {
        await api.backupNow("pre-import");
      } catch (e) {
        const go = await ask(`The safety backup before this import failed:\n\n${errorMessage(e)}\n\nImport anyway?`, { title: "Backup failed", kind: "warning" });
        if (!go) return;
      }
      setBusy("Importing…");
      await repo.applyImport(plan, { target, fileName: file.fileName, preset: preset.id, mapping, signature: headerSignature(target, file.headers) });
      const c = plan.counts;
      setResult(
        `Imported ${file.fileName}: ${c.created} new, ${c.merged} merged into existing records` +
          (c.duplicateSkipped ? `, ${c.duplicateSkipped} duplicates skipped` : "") +
          (c.alreadyImported ? `, ${c.alreadyImported} rows already imported before` : "") +
          (c.invalid ? `, ${c.invalid} rows unusable` : "") +
          ". A backup was taken first, so this can be undone from Backups & data.",
      );
      setFile(null);
      setExisting(null);
      loadHistory();
    } catch (e) {
      setError(`Nothing was imported: ${errorMessage(e)}`);
    } finally {
      setBusy(null);
    }
  }

  const sample = file?.rows[0] ?? [];
  const fields = fieldsFor(target);
  const c = plan?.counts;

  return (
    <div className="page wide-page">
      <h1>Import</h1>
      <section className="card">
        <p className="muted">
          Bring in fans and industry contacts from a CSV: Salesforce exports (Data Export or Data Loader), Mailchimp, Shopify, Bandcamp, Eventbrite, or any
          spreadsheet. Duplicates are matched by email, phone or the ID from the other system. Rows imported before are skipped, so the same monthly
          report can be imported again safely.
        </p>
        <div className="row">
          <select value={target} onChange={(e) => changeTarget(e.target.value as ImportTarget)} disabled={!!busy}>
            <option value="contacts">Import people (contacts)</option>
            <option value="organizations">Import organizations (Salesforce Accounts, venues, labels…)</option>
          </select>
          <button className="primary" onClick={chooseFile} disabled={!!busy}>
            Choose CSV file…
          </button>
          {busy && <span className="muted">{busy}</span>}
        </div>
        {error && <p className="error">{error}</p>}
        {result && <p className="notice">{result}</p>}
      </section>

      {file && plan && c && (
        <>
          <section className="card">
            <h2>
              {file.fileName} · {file.rows.length} rows
            </h2>
            <div className="row">
              <label className="inline">
                Looks like
                <select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              {remembered && <span className="notice small">Using the column matches you chose last time for this layout.</span>}
            </div>
            <table className="mapping">
              <thead>
                <tr>
                  <th>Field</th>
                  <th>CSV column</th>
                  <th>First row</th>
                </tr>
              </thead>
              <tbody>
                {fields.filter((f) => showAllFields || mapping[f.key]).map((f) => {
                  const col = mapping[f.key];
                  const idx = col ? file.headers.indexOf(col) : -1;
                  return (
                    <tr key={f.key} className={col ? "" : "unmapped"}>
                      <td>{f.label}</td>
                      <td>
                        <select value={col ?? ""} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || null })}>
                          <option value="">(not imported)</option>
                          {file.headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="small muted">{idx >= 0 ? sample[idx] : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <button className="link" onClick={() => setShowAllFields(!showAllFields)}>
              {showAllFields ? "Hide fields not being imported" : `Match more fields (${fields.filter((f) => !mapping[f.key]).length} not matched)`}
            </button>
          </section>

          <section className="card grid-form">
            <label className="field wide">
              <span>When a row matches someone already in Music CRM</span>
              <select value={policy} onChange={(e) => setPolicy(e.target.value as DuplicatePolicy)}>
                {(Object.keys(policyText) as DuplicatePolicy[]).map((p) => (
                  <option key={p} value={p}>
                    {policyText[p]}
                  </option>
                ))}
              </select>
            </label>
            {target === "contacts" && (
              <label className="field">
                <span>Type when the file does not say</span>
                <select value={defaultType} onChange={(e) => setDefaultType(e.target.value as ContactType)}>
                  {contactTypes.map((t) => (
                    <option key={t} value={t}>
                      {label(t)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field">
              <span>Tag everyone in this file</span>
              <input value={extraTags} placeholder="e.g. Bandcamp 2026, merch buyers" onChange={(e) => setExtraTags(e.target.value)} />
            </label>
          </section>

          <section className="card">
            <h2>Preview</h2>
            <ul className="counts">
              <li>
                <strong>{c.created}</strong> new
              </li>
              <li>
                <strong>{c.merged}</strong> merged into existing
              </li>
              {c.duplicateSkipped > 0 && (
                <li>
                  <strong>{c.duplicateSkipped}</strong> duplicates skipped
                </li>
              )}
              <li>
                <strong>{c.alreadyImported}</strong> already imported before
              </li>
              <li>
                <strong>{c.invalid}</strong> unusable
              </li>
              {plan.newOrganizations.length > 0 && target === "contacts" && (
                <li>
                  <strong>{plan.newOrganizations.length}</strong> new organizations
                </li>
              )}
              {plan.newTags.length > 0 && (
                <li>
                  <strong>{plan.newTags.length}</strong> new tags
                </li>
              )}
            </ul>
            {plan.matches.length > 0 && (
              <details>
                <summary>{plan.matches.length} rows match existing records or earlier rows</summary>
                <ul className="small">
                  {plan.matches.slice(0, 50).map((m) => (
                    <li key={m.row}>
                      Row {m.row}: {m.name}, same {m.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {plan.issues.length > 0 && (
              <details>
                <summary>{plan.issues.length} warnings</summary>
                <ul className="small">
                  {plan.issues.slice(0, 50).map((i, n) => (
                    <li key={n}>
                      Row {i.row}: {i.message}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="row">
              <button className="primary" onClick={runImport} disabled={!!busy || c.created + c.merged === 0}>
                Back up and import
              </button>
              <button onClick={() => setFile(null)} disabled={!!busy}>
                Cancel
              </button>
            </div>
          </section>
        </>
      )}

      {history.length > 0 && (
        <section className="card">
          <h2>Recent imports</h2>
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>File</th>
                <th>Rows</th>
                <th>New</th>
                <th>Merged</th>
                <th>Skipped</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="small">{new Date(h.createdAt).toLocaleString()}</td>
                  <td>{h.fileName}</td>
                  <td>{h.rowsTotal}</td>
                  <td>{h.created}</td>
                  <td>{h.updated}</td>
                  <td>{h.skipped}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
