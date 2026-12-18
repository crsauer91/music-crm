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
import { GigsPage } from "./components/live/GigsPage";
import { CalendarPage } from "./components/live/CalendarPage";
import { TasksPage } from "./components/live/TasksPage";
import { ToursPage } from "./components/live/ToursPage";
import { VenuesPage } from "./components/live/VenuesPage";
import { TourPerformancePage } from "./components/live/TourPerformancePage";
import { TodayDigest } from "./components/live/TodayDigest";
import { ReleasesPage } from "./components/catalog/ReleasesPage";
import { AgreementsPage, type AgreementDefaults } from "./components/catalog/AgreementsPage";
import { MerchPage } from "./components/catalog/MerchPage";
import { MerchImportPage } from "./components/catalog/MerchImportPage";
import { startReminders } from "./reminders";
import type { Task } from "./db/schema";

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
  | "gigs"
  | "calendar"
  | "tasks"
  | "tours"
  | "venues"
  | "tour-performance"
  | "releases"
  | "agreements"
  | "merch"
  | "merch-import"
  | "backups";

// null starts a new sidebar group with that heading.
const nav: ([Page, string] | [null, string])[] = [
  [null, "People"],
  ["contacts", "Contacts"],
  ["organizations", "Organizations"],
  ["segments", "Segments"],
  ["import", "Import contacts"],
  [null, "Live"],
  ["gigs", "Gigs"],
  ["calendar", "Calendar"],
  ["tasks", "Tasks"],
  ["tours", "Tours"],
  ["venues", "Venues"],
  ["tour-performance", "Tour Performance"],
  [null, "Music"],
  ["releases", "Releases"],
  ["agreements", "Agreements"],
  ["merch", "Merch"],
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
const parentOf: Partial<Record<Page, Page>> = { duplicates: "contacts", "statement-import": "transactions", "merch-import": "merch" };

export default function App() {
  const [page, setPage] = useState<Page>("contacts");
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [segmentDraft, setSegmentDraft] = useState<SegmentFilter | null>(null);
  // Bumped when scores are recomputed at launch so the open page reloads.
  const [dataVersion, setDataVersion] = useState(0);
  const [focusGig, setFocusGig] = useState<string | null>(null);
  const [focusRelease, setFocusRelease] = useState<string | null>(null);
  const [focusAgreement, setFocusAgreement] = useState<{ id: string | "new"; defaults?: AgreementDefaults } | null>(null);
  const [focusProduct, setFocusProduct] = useState<string | null>(null);
  const [fired, setFired] = useState<Task[]>([]);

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
    const stopReminders = startReminders((t) => setFired((f) => [...f, ...t].slice(-5)));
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
      stopReminders();
      unlisten.forEach((p) => p.then((f) => f()));
    };
  }, [refresh]);

  const clearDraft = useCallback(() => setSegmentDraft(null), []);
  const clearFocus = useCallback(() => setFocusGig(null), []);
  const openGig = useCallback((id: string) => {
    setFocusGig(id);
    setPage("gigs");
  }, []);
  const openRelease = useCallback((id: string) => {
    setFocusRelease(id);
    setPage("releases");
  }, []);
  const openAgreement = useCallback((id: string | "new", defaults?: AgreementDefaults) => {
    setFocusAgreement({ id, defaults });
    setPage("agreements");
  }, []);
  const openProduct = useCallback((id: string) => {
    setFocusProduct(id);
    setPage("merch");
  }, []);
  const clearRelease = useCallback(() => setFocusRelease(null), []);
  const clearAgreement = useCallback(() => setFocusAgreement(null), []);
  const clearProduct = useCallback(() => setFocusProduct(null), []);

  if (!status) return <div className="loading">Loading…</div>;

  return (
    <div className="shell">
      {!status.backup_dir ? <FirstRun onDone={refresh} /> : <TodayDigest onOpenGig={openGig} onOpenTasks={() => setPage("tasks")} onOpenAgreement={openAgreement} onOpenProduct={openProduct} onOpenRelease={openRelease} />}
      {fired.length > 0 && (
        <div className="toast" role="status">
          <strong>Reminder</strong>
          <ul>
            {fired.map((t) => (
              <li key={t.id}>{t.title}</li>
            ))}
          </ul>
          <div className="row">
            <button
              onClick={() => {
                setFired([]);
                setPage("tasks");
              }}
            >
              Open Tasks
            </button>
            <button onClick={() => setFired([])}>Dismiss</button>
          </div>
        </div>
      )}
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
        {page === "gigs" && <GigsPage focus={focusGig} onFocusUsed={clearFocus} />}
        {page === "calendar" && <CalendarPage onOpenRelease={openRelease} onOpenAgreement={openAgreement} />}
        {page === "tasks" && <TasksPage />}
        {page === "tours" && <ToursPage />}
        {page === "venues" && <VenuesPage />}
        {page === "tour-performance" && <TourPerformancePage />}
        {page === "releases" && <ReleasesPage focus={focusRelease} onFocusUsed={clearRelease} onOpenAgreement={openAgreement} onOpenProduct={openProduct} />}
        {page === "agreements" && <AgreementsPage focus={focusAgreement} onFocusUsed={clearAgreement} onOpenRelease={openRelease} />}
        {page === "merch" && <MerchPage focus={focusProduct} onFocusUsed={clearProduct} onImport={() => setPage("merch-import")} onOpenRelease={openRelease} />}
        {page === "merch-import" && <MerchImportPage onBack={() => setPage("merch")} />}
        {page === "backups" && <BackupsPage status={status} onChanged={refresh} />}
      </main>
      <StatusBar status={status} error={backupError} onClick={() => setPage("backups")} />
    </div>
  );
}
