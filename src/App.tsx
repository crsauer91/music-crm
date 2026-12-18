import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type BackupStatus } from "./api";
import { rescoreAll } from "./data/repo";
import type { SegmentFilter } from "./lib/segments";
import { StatusBar } from "./components/StatusBar";
import { FirstRun } from "./components/FirstRun";
import { ContactsPage } from "./components/ContactsPage";
import { OrganizationsPage } from "./components/OrganizationsPage";
import { SegmentsPage } from "./components/SegmentsPage";
import { ImportPage } from "./components/ImportPage";
import { DuplicatesPage } from "./components/DuplicatesPage";
import { BackupsPage } from "./components/BackupsPage";
import { TransactionsPage } from "./components/money/TransactionsPage";
import { StatementImportPage } from "./components/money/StatementImportPage";
import { ReconcilePage } from "./components/money/ReconcilePage";
import { RoyaltiesPage } from "./components/money/RoyaltiesPage";
import { RevenuePage } from "./components/money/RevenuePage";
import { MoneySetupPage } from "./components/money/MoneySetupPage";

type Page =
  | "contacts"
  | "duplicates"
  | "organizations"
  | "segments"
  | "import"
  | "transactions"
  | "statement-import"
  | "reconcile"
  | "royalties"
  | "revenue"
  | "money-setup"
  | "backups";

// null starts a new sidebar group with that heading.
const nav: ([Page, string] | [null, string])[] = [
  [null, "People"],
  ["contacts", "Contacts"],
  ["organizations", "Organizations"],
  ["segments", "Segments"],
  ["import", "Import contacts"],
  [null, "Money"],
  ["transactions", "Transactions"],
  ["revenue", "Revenue Breakdown"],
  ["royalties", "Royalties"],
  ["reconcile", "Reconcile"],
  ["money-setup", "Money setup"],
  [null, "Data"],
  ["backups", "Backups & data"],
];

// Sub-pages that keep their parent highlighted in the sidebar.
const parentOf: Partial<Record<Page, Page>> = { duplicates: "contacts", "statement-import": "transactions" };

export default function App() {
  const [page, setPage] = useState<Page>("contacts");
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [segmentDraft, setSegmentDraft] = useState<SegmentFilter | null>(null);
  // Bumped when scores are recomputed at launch so the open page reloads.
  const [dataVersion, setDataVersion] = useState(0);

  const refresh = useCallback(() => {
    api.backupStatus().then(setStatus).catch(() => setStatus(null));
  }, []);

  useEffect(() => {
    refresh();
    // Engagement scores decay with time, so recompute once per launch.
    rescoreAll()
      .then((n) => n > 0 && setDataVersion((v) => v + 1))
      .catch(() => {});
    const timer = window.setInterval(refresh, 60_000);
    const unlisten = [
      listen("backups-changed", () => {
        setBackupError(null);
        refresh();
      }),
      listen<string>("backup-failed", (e) => {
        setBackupError(e.payload);
        refresh();
      }),
    ];
    return () => {
      window.clearInterval(timer);
      unlisten.forEach((p) => p.then((f) => f()));
    };
  }, [refresh]);

  const clearDraft = useCallback(() => setSegmentDraft(null), []);

  if (!status) return <div className="loading">Loading…</div>;

  return (
    <div className="shell">
      {!status.backup_dir && <FirstRun onDone={refresh} />}
      <nav className="sidebar">
        <div className="brand">Music CRM</div>
        {nav.map(([p, text]) =>
          p === null ? (
            <div key={text} className="nav-group">
              {text}
            </div>
          ) : (
            <button key={p} className={page === p || parentOf[page] === p ? "active" : ""} onClick={() => setPage(p)}>
              {text}
            </button>
          ),
        )}
      </nav>
      <main className="content" key={dataVersion}>
        {page === "contacts" && (
          <ContactsPage
            onFindDuplicates={() => setPage("duplicates")}
            onSaveSegment={(f) => {
              setSegmentDraft(f);
              setPage("segments");
            }}
          />
        )}
        {page === "duplicates" && <DuplicatesPage onBack={() => setPage("contacts")} />}
        {page === "organizations" && <OrganizationsPage />}
        {page === "segments" && <SegmentsPage draft={segmentDraft} onDraftUsed={clearDraft} />}
        {page === "import" && <ImportPage />}
        {page === "transactions" && <TransactionsPage onImport={() => setPage("statement-import")} />}
        {page === "statement-import" && <StatementImportPage onBack={() => setPage("transactions")} />}
        {page === "reconcile" && <ReconcilePage onSetup={() => setPage("money-setup")} />}
        {page === "royalties" && <RoyaltiesPage />}
        {page === "revenue" && <RevenuePage />}
        {page === "money-setup" && <MoneySetupPage />}
        {page === "backups" && <BackupsPage status={status} onChanged={refresh} />}
      </main>
      <StatusBar status={status} error={backupError} onClick={() => setPage("backups")} />
    </div>
  );
}
