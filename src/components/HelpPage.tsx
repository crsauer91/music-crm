import { useEffect, useMemo, useRef, useState } from "react";
import guideText from "../../docs/USER_GUIDE.md?raw";
import { api, errorMessage, type BackupStatus } from "../api";
import { parseGuide } from "../lib/guide";
import { fold } from "../lib/search";
import { buildReport, recentErrors } from "../lib/diagnostics";
import { recordCounts, schemaVersion } from "../data/diagnosticsRepo";

export const guideSections = parseGuide(guideText);

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older webviews: fall back to a hidden text area.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

function ReportProblem({ status }: { status: BackupStatus }) {
  const [report, setReport] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  async function make() {
    setError(null);
    setCopied(null);
    try {
      const [version, schema, counts] = await Promise.all([api.appVersion(), schemaVersion(), recordCounts()]);
      const text = buildReport({
        appVersion: version,
        schemaVersion: schema,
        userAgent: navigator.userAgent,
        counts,
        backup: { folderSet: !!status.backup_dir, reachable: status.reachable, lastBackupAt: status.last_backup_at },
        errors: recentErrors(),
      });
      setReport(text);
      const ok = await copyText(text);
      setCopied(ok ? "Copied. Paste it into an email or message, and add a sentence about what you were doing." : "Couldn't copy automatically. Select the text below and copy it.");
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section className="card" id="report-a-problem">
      <h2>Report a problem</h2>
      <p className="muted">
        Makes a short report with the app version, your system, how many records of each kind you have, backup health and any recent error messages. It never
        includes names, emails, amounts, notes or file locations.
      </p>
      <button className="primary" onClick={make}>
        Copy report
      </button>
      {copied && <p className="notice">{copied}</p>}
      {error && <p className="error">{error}</p>}
      {report && <textarea ref={areaRef} className="report-text" readOnly value={report} rows={Math.min(24, report.split("\n").length + 1)} onFocus={(e) => e.target.select()} />}
    </section>
  );
}

export function HelpPage({ status, section }: { status: BackupStatus; section?: string | null }) {
  const [query, setQuery] = useState("");
  const [version, setVersion] = useState("");

  useEffect(() => {
    api.appVersion().then(setVersion).catch(() => {});
  }, []);

  useEffect(() => {
    if (section) document.getElementById(`guide-${section}`)?.scrollIntoView({ block: "start" });
  }, [section]);

  const shown = useMemo(() => {
    const q = fold(query.trim());
    if (!q) return guideSections;
    const tokens = q.split(/\s+/);
    return guideSections.filter((s) => {
      const hay = fold(`${s.title} ${s.text}`);
      return tokens.every((t) => hay.includes(t));
    });
  }, [query]);

  return (
    <div className="page help-page">
      <h1>Help</h1>
      <div className="help-layout">
        <aside className="help-toc">
          <input type="search" placeholder="Search the guide" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the guide" />
          <ul className="plain-list">
            {shown.map((s) => (
              <li key={s.id}>
                <button className="link" onClick={() => document.getElementById(`guide-${s.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                  {s.title}
                </button>
              </li>
            ))}
            <li>
              <button className="link" onClick={() => document.getElementById("report-a-problem")?.scrollIntoView({ behavior: "smooth" })}>
                Report a problem
              </button>
            </li>
          </ul>
          {version && <p className="small muted">Music CRM {version}</p>}
        </aside>
        <div className="help-body">
          {shown.length === 0 && <p className="muted">Nothing in the guide matches "{query}".</p>}
          {shown.map((s) => (
            <section className="card guide" key={s.id} id={`guide-${s.id}`}>
              <h2>{s.title}</h2>
              <div dangerouslySetInnerHTML={{ __html: s.html }} />
            </section>
          ))}
          <ReportProblem status={status} />
        </div>
      </div>
    </div>
  );
}
