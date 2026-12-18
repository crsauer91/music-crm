import { useCallback, useEffect, useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { releaseStatuses, releaseTypes, type ReleaseStatus, type ReleaseType, type Task } from "../../db/schema";
import * as cat from "../../data/catalogRepo";
import { addTemplateTasks } from "../../data/liveRepo";
import { errorMessage } from "../../api";
import {
  addLinkMoney,
  agreementStatusLabels,
  agreementTypeLabels,
  emptyLinkMoney,
  formatDuration,
  formatIsrc,
  normalizeIsrc,
  normalizeIswc,
  normalizeUpc,
  parseDuration,
  releasePlan,
  releaseStatusLabels,
  releaseTypeLabels,
  splitTotals,
  suggestedReleaseStatus,
} from "../../lib/catalog";
import { formatDay } from "../../lib/live";
import { buildSplitSheet, type SheetTrack } from "../../lib/splitSheet";
import { Field, orNull, today } from "../common";
import { Money } from "../money/common";
import { TaskList } from "../live/TaskList";
import { FilesSection, LinkedMoneySection, SplitBadge, SplitsEditor, moneyFor, productLabel, saveAndOpenHtml, useCatalogRefs, type CatalogRefs } from "./common";

type Filter = "all" | "upcoming" | "released";

export function ReleasesPage({ focus, onFocusUsed, onOpenAgreement, onOpenProduct }: { focus?: string | null; onFocusUsed?: () => void; onOpenAgreement: (id: string | "new", defaults?: { releaseId?: string; trackId?: string }) => void; onOpenProduct: (id: string) => void }) {
  const refs = useCatalogRefs();
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  useEffect(() => {
    if (focus) {
      setOpen(focus);
      onFocusUsed?.();
    }
  }, [focus, onFocusUsed]);

  const rows = useMemo(() => {
    if (!refs) return [];
    const now = today();
    return refs.releases
      .filter((r) => filter === "all" || (filter === "upcoming" ? r.status !== "released" && r.status !== "cancelled" : r.status === "released"))
      .map((r) => {
        const tracks = refs.tracks.filter((t) => t.releaseId === r.id);
        const trackSplits = refs.splits.filter((s) => s.trackId && tracks.some((t) => t.id === s.trackId));
        const productMoney = refs.products.filter((p) => p.releaseId === r.id).reduce((m, p) => addLinkMoney(m, moneyFor(refs, "product", p.id)), emptyLinkMoney);
        const missingSplits = tracks.filter((t) => !trackSplits.some((s) => s.trackId === t.id)).length;
        const offSplits = tracks.filter((t) => splitTotals(trackSplits.filter((s) => s.trackId === t.id)).some((x) => x.state !== "complete")).length;
        return { r, tracks, missingSplits, offSplits, money: addLinkMoney(moneyFor(refs, "release", r.id), productMoney), suggest: suggestedReleaseStatus(r, now) };
      });
  }, [refs, filter]);

  if (!refs) return <div className="page">Loading…</div>;
  const release = open && open !== "new" ? refs.releases.find((r) => r.id === open) : undefined;

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <div className="page-head">
          <h1>Releases</h1>
          <div className="row">
            <select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
              <option value="all">All releases</option>
              <option value="upcoming">Planning and scheduled</option>
              <option value="released">Released</option>
            </select>
            <button className="primary" onClick={() => setOpen("new")}>
              New release
            </button>
          </div>
        </div>
        <section className="card">
          {rows.length === 0 ? (
            <p className="muted">
              {refs.releases.length === 0
                ? "Add a single, EP or album to plan its release, keep track and ISRC details, record who owns what in a split sheet, and see what it earns."
                : "No releases match."}
            </p>
          ) : (
            <table className="clickable">
              <thead>
                <tr>
                  <th>Release</th>
                  <th>Type</th>
                  <th>Release date</th>
                  <th>Status</th>
                  <th className="num">Tracks</th>
                  <th>Splits</th>
                  <th className="num">Income</th>
                  <th className="num">Net</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ r, tracks, missingSplits, offSplits, money, suggest }) => (
                  <tr key={r.id} className={open === r.id ? "selected" : ""} onClick={() => setOpen(r.id)}>
                    <td>
                      {r.title}
                      {r.artist && <span className="muted small"> · {r.artist}</span>}
                    </td>
                    <td>{releaseTypeLabels[r.type]}</td>
                    <td className="when">{r.releaseOn ? formatDay(r.releaseOn, true) : ""}</td>
                    <td>
                      <span className={`rel-status rs-${r.status}`}>{releaseStatusLabels[r.status]}</span>
                      {suggest && <span className="small warn-text"> out now?</span>}
                    </td>
                    <td className="num">{tracks.length}</td>
                    <td>
                      {!tracks.length ? (
                        ""
                      ) : missingSplits ? (
                        <span className="status status-overdue">{missingSplits} without splits</span>
                      ) : offSplits ? (
                        <span className="status status-overdue">{offSplits} not at 100%</span>
                      ) : (
                        <span className="status status-paid">Splits 100%</span>
                      )}
                    </td>
                    <td className="num">
                      <Money cents={money.incomeCents} currency="USD" />
                    </td>
                    <td className="num">
                      <Money cents={money.netCents} currency="USD" colored />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <p className="muted small">
          Income and net count transactions linked to the release and to its merch. Link streaming, sync or recording costs from a transaction's "Linked to" box or from the release.
        </p>
      </div>
      {open && (
        <ReleaseDrawer
          key={open}
          release={release ?? null}
          refs={refs}
          onClose={() => setOpen(null)}
          onChanged={async (id) => {
            await refs.reload();
            setOpen(id);
          }}
          onOpenAgreement={onOpenAgreement}
          onOpenProduct={onOpenProduct}
        />
      )}
    </div>
  );
}

function ReleaseDrawer({
  release,
  refs,
  onClose,
  onChanged,
  onOpenAgreement,
  onOpenProduct,
}: {
  release: cat.Release | null;
  refs: CatalogRefs;
  onClose: () => void;
  onChanged: (id: string | null) => void;
  onOpenAgreement: (id: string | "new", defaults?: { releaseId?: string; trackId?: string }) => void;
  onOpenProduct: (id: string) => void;
}) {
  const [f, setF] = useState({
    title: release?.title ?? "",
    artist: release?.artist ?? "",
    type: (release?.type ?? "single") as ReleaseType,
    status: (release?.status ?? "planning") as ReleaseStatus,
    releaseOn: release?.releaseOn ?? "",
    distributorId: release?.distributorId ?? "",
    labelId: release?.labelId ?? "",
    upc: release?.upc ?? "",
    catalogNumber: release?.catalogNumber ?? "",
    presaveUrl: release?.presaveUrl ?? "",
    notes: release?.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const distributors = refs.organizations.filter((o) => o.type === "distributor" || o.id === f.distributorId);
  const labels = refs.organizations.filter((o) => o.type === "label" || o.id === f.labelId);

  async function save() {
    setError(null);
    if (!f.title.trim()) return setError("Give the release a title.");
    let upc: string | null = null;
    if (f.upc.trim()) {
      upc = normalizeUpc(f.upc);
      if (!upc) return setError("UPC: that is not a valid 12 or 13 digit barcode (the last digit is a check digit). Copy it again from your distributor.");
    }
    if (f.status === "scheduled" && !f.releaseOn) return setError("A scheduled release needs a release date.");
    try {
      const id = await cat.saveRelease(release?.id ?? null, {
        title: f.title.trim(),
        artist: orNull(f.artist),
        type: f.type,
        status: f.status,
        releaseOn: orNull(f.releaseOn),
        distributorId: orNull(f.distributorId),
        labelId: orNull(f.labelId),
        upc,
        catalogNumber: orNull(f.catalogNumber),
        presaveUrl: orNull(f.presaveUrl),
        notes: orNull(f.notes),
      });
      onChanged(id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function remove() {
    if (!release) return;
    if (!(await ask(`Delete "${release.title}"? Its tracks and splits are kept as loose tracks; linked money and merch are kept but unlinked.`, { title: "Delete release", kind: "warning" }))) return;
    await cat.deleteRelease(release.id);
    onChanged(null);
  }

  const tracks = release ? refs.tracks.filter((t) => t.releaseId === release.id) : [];
  const agreements = release ? refs.agreements.filter((a) => a.releaseId === release.id || (a.trackId && tracks.some((t) => t.id === a.trackId))) : [];
  const products = release ? refs.products.filter((p) => p.releaseId === release.id) : [];

  async function exportSheet() {
    if (!release) return;
    setMsg(null);
    const sheetTracks: SheetTrack[] = tracks.map((t) => ({
      ...t,
      splits: refs.splits
        .filter((s) => s.trackId === t.id)
        .map((s) => ({ ...s, email: s.contactId ? refs.contacts.find((c) => c.id === s.contactId)?.email : null })),
    }));
    const html = buildSplitSheet(sheetTracks, { title: release.title, artist: release.artist, releaseOn: release.releaseOn, upc: release.upc, generatedOn: today() });
    const safe = release.title.replace(/[^\w\- ]+/g, "").trim() || "Release";
    try {
      const p = await saveAndOpenHtml(`${safe} - Split sheet.html`, html);
      if (p) setMsg(`Saved to ${p} and opened in your browser. Print > Save as PDF makes the PDF to send for signatures.`);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <aside className="drawer" aria-label="Release">
      <div className="drawer-head">
        <h2>{release ? release.title : "New release"}</h2>
        <button className="close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="grid-form">
        <Field label="Title" wide>
          <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus={!release} placeholder="e.g. Night Drive" />
        </Field>
        <Field label="Artist">
          <input value={f.artist} onChange={(e) => setF({ ...f, artist: e.target.value })} />
        </Field>
        <Field label="Type">
          <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as ReleaseType })}>
            {releaseTypes.map((t) => (
              <option key={t} value={t}>
                {releaseTypeLabels[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as ReleaseStatus })}>
            {releaseStatuses.map((t) => (
              <option key={t} value={t}>
                {releaseStatusLabels[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Release date">
          <input type="date" value={f.releaseOn} onChange={(e) => setF({ ...f, releaseOn: e.target.value })} />
        </Field>
        <Field label="Distributor">
          <select value={f.distributorId} onChange={(e) => setF({ ...f, distributorId: e.target.value })}>
            <option value="">None</option>
            {distributors.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Label">
          <select value={f.labelId} onChange={(e) => setF({ ...f, labelId: e.target.value })}>
            <option value="">Self-released</option>
            {labels.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="UPC / EAN">
          <input value={f.upc} inputMode="numeric" onChange={(e) => setF({ ...f, upc: e.target.value })} />
        </Field>
        <Field label="Catalog number">
          <input value={f.catalogNumber} onChange={(e) => setF({ ...f, catalogNumber: e.target.value })} />
        </Field>
        <Field label="Pre-save or smart link" wide>
          <input value={f.presaveUrl} placeholder="https://" onChange={(e) => setF({ ...f, presaveUrl: e.target.value })} />
        </Field>
        <Field label="Notes" wide>
          <textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
      {distributors.length === 0 && <p className="muted small">Add your distributor (DistroKid, TuneCore, CD Baby…) under Organizations with type Distributor to pick it here.</p>}
      {error && <p className="error">{error}</p>}
      <div className="row" style={{ marginTop: "0.75rem" }}>
        <button className="primary" onClick={save}>
          {release ? "Save" : "Create release"}
        </button>
        {release && (
          <button className="danger" onClick={remove}>
            Delete
          </button>
        )}
      </div>

      {release && (
        <>
          <TracksSection release={release} tracks={tracks} refs={refs} />
          <ReleasePlan release={release} />
          <div className="drawer-section">
            <h3>Agreements and licenses</h3>
            {agreements.length === 0 && <p className="muted small">No agreements for this release yet: split sheets, sync licenses, producer or distribution deals.</p>}
            <ul className="timeline">
              {agreements.map((a) => (
                <li key={a.id}>
                  <button className="link" onClick={() => onOpenAgreement(a.id)}>
                    {a.title}
                  </button>
                  <span className="pill">{agreementTypeLabels[a.type]}</span>
                  <span className="small muted">{agreementStatusLabels[a.status]}</span>
                </li>
              ))}
            </ul>
            <button style={{ marginTop: "0.5rem" }} onClick={() => onOpenAgreement("new", { releaseId: release.id })}>
              New agreement for this release
            </button>
          </div>
          {products.length > 0 && (
            <div className="drawer-section">
              <h3>Merch</h3>
              <ul className="timeline">
                {products.map((p) => (
                  <li key={p.id}>
                    <button className="link" onClick={() => onOpenProduct(p.id)}>
                      {productLabel(p)}
                    </button>
                    <span className="small muted">
                      net <Money cents={moneyFor(refs, "product", p.id).netCents} currency={p.currency} colored />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <LinkedMoneySection
            type="release"
            id={release.id}
            name={release.title}
            currency="USD"
            defaultIncomeCategory="cat_streaming"
            defaultExpenseCategory="cat_recording"
            organizationId={release.distributorId}
            onChanged={refs.reload}
            help="Streaming, download and sync income for this release, and what it cost to make and promote (recording, mixing, mastering, artwork, ads)."
          />
          <div className="drawer-section">
            <h3>Split sheet</h3>
            <p className="muted small">One printable page with every track's publishing and master splits, codes and signature lines. It opens in your browser, where Print &gt; Save as PDF makes the PDF.</p>
            <button onClick={exportSheet} disabled={tracks.length === 0}>
              Export split sheet…
            </button>
            {msg && <p className="notice small">{msg}</p>}
          </div>
          <FilesSection recordType="release" recordId={release.id} title="Files" help="Artwork, credits, lyric sheets and distributor confirmations. Files are copied into the app, so backups include them." />
        </>
      )}
    </aside>
  );
}

function TracksSection({ release, tracks, refs }: { release: cat.Release; tracks: cat.Track[]; refs: CatalogRefs }) {
  const [open, setOpen] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    if (!title.trim()) return;
    setError(null);
    try {
      const id = await cat.saveTrack(null, {
        releaseId: release.id,
        trackNo: (tracks.at(-1)?.trackNo ?? tracks.length) + 1,
        title: title.trim(),
        isrc: null,
        iswc: null,
        durationSeconds: null,
        writers: null,
        producers: null,
        explicit: false,
        notes: null,
      });
      setTitle("");
      await refs.reload();
      if (tracks.length === 0) setOpen(id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const first = tracks[0];
  const firstSplits = first ? refs.splits.filter((s) => s.trackId === first.id) : [];
  const others = tracks.slice(1).filter((t) => !refs.splits.some((s) => s.trackId === t.id));

  return (
    <div className="drawer-section">
      <h3>Tracks</h3>
      {tracks.length > 0 && (
        <table className="compact clickable">
          <tbody>
            {tracks.map((t) => (
              <tr key={t.id} className={open === t.id ? "selected" : ""} onClick={() => setOpen(open === t.id ? null : t.id)}>
                <td className="num">{t.trackNo ?? ""}</td>
                <td>
                  {t.title}
                  {t.explicit && <span className="pill">E</span>}
                </td>
                <td className="mono small">{t.isrc ? formatIsrc(t.isrc) : <span className="muted">no ISRC</span>}</td>
                <td className="when">{formatDuration(t.durationSeconds)}</td>
                <td>
                  <SplitBadge list={refs.splits.filter((s) => s.trackId === t.id)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && tracks.find((t) => t.id === open) && <TrackEditor key={open} track={tracks.find((t) => t.id === open)!} refs={refs} onClose={() => setOpen(null)} />}
      <div className="row" style={{ marginTop: "0.5rem" }}>
        <input className="grow" aria-label="New track title" value={title} placeholder="Add a track title" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <button onClick={add}>Add track</button>
      </div>
      {firstSplits.length > 0 && others.length > 0 && (
        <div className="row" style={{ marginTop: "0.5rem" }}>
          <button
            onClick={async () => {
              const n = await cat.copySplits(firstSplits, others.map((t) => t.id), refs.splits);
              setMsg(`Copied track ${first.trackNo ?? 1}'s splits to ${n} track${n === 1 ? "" : "s"}. Edit any that differ.`);
              refs.reload();
            }}
          >
            Copy "{first.title}" splits to {others.length} track{others.length === 1 ? "" : "s"} without splits
          </button>
        </div>
      )}
      {msg && <p className="notice small">{msg}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function TrackEditor({ track, refs, onClose }: { track: cat.Track; refs: CatalogRefs; onClose: () => void }) {
  const [f, setF] = useState({
    trackNo: track.trackNo ? String(track.trackNo) : "",
    title: track.title,
    isrc: track.isrc ? formatIsrc(track.isrc) : "",
    iswc: track.iswc ?? "",
    duration: formatDuration(track.durationSeconds),
    writers: track.writers ?? "",
    producers: track.producers ?? "",
    explicit: track.explicit,
    notes: track.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const splits = refs.splits.filter((s) => s.trackId === track.id);

  async function save() {
    setError(null);
    setSaved(false);
    if (!f.title.trim()) return setError("Give the track a title.");
    const isrc = f.isrc.trim() ? normalizeIsrc(f.isrc) : null;
    if (f.isrc.trim() && !isrc) return setError("ISRC: use the 12-character code, like US-ABC-27-00001.");
    const iswc = f.iswc.trim() ? normalizeIswc(f.iswc) : null;
    if (f.iswc.trim() && !iswc) return setError("ISWC: use the code that starts with T, like T-123.456.789-0.");
    const duration = parseDuration(f.duration);
    if (Number.isNaN(duration)) return setError("Length: enter minutes and seconds, like 3:45.");
    const no = f.trackNo.trim() ? Number(f.trackNo) : null;
    if (no !== null && (!Number.isInteger(no) || no < 1)) return setError("Track number: a whole number from 1.");
    if (isrc && refs.tracks.some((t) => t.id !== track.id && t.isrc === isrc)) return setError(`ISRC ${formatIsrc(isrc)} is already on another track. Each recording has its own ISRC.`);
    try {
      await cat.saveTrack(track.id, {
        releaseId: track.releaseId,
        trackNo: no,
        title: f.title.trim(),
        isrc,
        iswc,
        durationSeconds: duration,
        writers: orNull(f.writers),
        producers: orNull(f.producers),
        explicit: f.explicit,
        notes: orNull(f.notes),
      });
      setSaved(true);
      await refs.reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function remove() {
    if (!(await ask(`Delete the track "${track.title}" and its splits?`, { title: "Delete track", kind: "warning" }))) return;
    await cat.deleteTrack(track.id);
    onClose();
    refs.reload();
  }

  return (
    <div className="subcard" aria-label={`Track ${track.title}`}>
      <div className="grid-form">
        <Field label="No.">
          <input inputMode="numeric" value={f.trackNo} onChange={(e) => setF({ ...f, trackNo: e.target.value })} />
        </Field>
        <Field label="Track title" wide>
          <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Field>
        <Field label="ISRC">
          <input value={f.isrc} placeholder="US-ABC-27-00001" onChange={(e) => setF({ ...f, isrc: e.target.value })} />
        </Field>
        <Field label="ISWC">
          <input value={f.iswc} placeholder="T-123.456.789-0" onChange={(e) => setF({ ...f, iswc: e.target.value })} />
        </Field>
        <Field label="Length">
          <input value={f.duration} placeholder="3:45" onChange={(e) => setF({ ...f, duration: e.target.value })} />
        </Field>
        <Field label="Writers" wide>
          <input value={f.writers} placeholder="As credited" onChange={(e) => setF({ ...f, writers: e.target.value })} />
        </Field>
        <Field label="Producers" wide>
          <input value={f.producers} onChange={(e) => setF({ ...f, producers: e.target.value })} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={f.explicit} onChange={(e) => setF({ ...f, explicit: e.target.checked })} />
          Explicit
        </label>
      </div>
      <div className="row" style={{ marginTop: "0.5rem" }}>
        <button onClick={save}>Save track</button>
        <button className="danger" onClick={remove}>
          Delete track
        </button>
        {saved && <span className="notice small">Saved.</span>}
      </div>
      {error && <p className="error">{error}</p>}
      <h4>Splits for "{track.title}"</h4>
      <SplitsEditor owner={{ trackId: track.id }} list={splits} refs={refs} onChanged={refs.reload} />
    </div>
  );
}

function ReleasePlan({ release }: { release: cat.Release }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => cat.catalogTasks("release", release.id).then(setTasks), [release.id]);
  useEffect(() => {
    load();
  }, [load]);
  const plan = useMemo(() => (release.releaseOn ? releasePlan({ id: release.id, title: release.title, releaseOn: release.releaseOn }) : []), [release]);
  const have = new Set(tasks.map((t) => t.autoKey));
  const missing = plan.filter((t) => !have.has(t.autoKey));
  const now = today();

  return (
    <div className="drawer-section">
      <h3>Release plan</h3>
      <TaskList tasks={tasks} onChanged={load} link={{ type: "release", id: release.id }} />
      {!release.releaseOn && <p className="muted small">Set a release date to add the standard plan (masters, distributor upload, PRO registration, pitch, pre-save, press, announce, release day, SoundExchange).</p>}
      {missing.length > 0 && (
        <div className="row" style={{ marginTop: "0.5rem" }}>
          <button
            onClick={async () => {
              const n = await addTemplateTasks(missing, "release", release.id);
              setNotice(`Added ${n} task${n === 1 ? "" : "s"}, dated back from ${formatDay(release.releaseOn!, true)}.${missing.some((t) => t.dueOn < now) ? " Some are already past due, because the release date is close." : ""}`);
              load();
            }}
          >
            Add release plan ({missing.length})
          </button>
          <span className="muted small">Distributors want 3 to 4 weeks, and Spotify pitches need at least 7 days.</span>
        </div>
      )}
      {notice && <p className="notice small">{notice}</p>}
    </div>
  );
}
