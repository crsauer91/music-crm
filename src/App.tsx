import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type BackupStatus, type SecurityStatus } from "./api";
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
import { SecurityPage } from "./components/SecurityPage";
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
import { FanEngagementPage } from "./components/FanEngagementPage";
import { HelpPage } from "./components/HelpPage";
import { SearchPalette, type PageEntry } from "./components/SearchPalette";
import type { SearchItem } from "./lib/search";
import { startReminders } from "./reminders";
import type { Task } from "./db/schema";

type Page =
  | "contacts"
  | "fan-engagement"
  | "help"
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
  | "backups"
  | "security";

// null starts a new sidebar group with that heading.
const nav: ([Page, string] | [null, string])[] = [
  [null, "People"],
  ["contacts", "Contacts"],
  ["fan-engagement", "Fan Engagement"],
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
  ["security", "Security"],
  ["help", "Help"],
];

// Extra words that find a page in search.
const pageKeywords: Partial<Record<Page, string>> = {
  contacts: "people fans follow-ups",
  "fan-engagement": "dashboard superfans cities consent",
  segments: "mailchimp email list export",
  import: "csv salesforce mailchimp bandcamp shopify eventbrite",
  gigs: "shows booking board deals settlement",
  calendar: "ics schedule",
  tasks: "reminders to-do",
  "tour-performance": "dashboard attendance",
  releases: "tracks splits isrc upc split sheet",
  agreements: "contracts licenses renewals sync",
  merch: "products inventory stock",
  transactions: "income expenses bank receipts",
  "statement-import": "csv bank stripe paypal distrokid",
  revenue: "dashboard finance pack accountant",
  royalties: "pro soundexchange publisher",
  reconcile: "bank statement balance",
  "money-setup": "accounts categories rules",
  backups: "restore export update",
  security: "password lock encryption passphrase",
  help: "guide manual report problem feedback",
};

const pageEntries: PageEntry[] = [
  ...nav.filter((n): n is [Page, string] => n[0] !== null).map(([id, title]) => ({ id, title, keywords: pageKeywords[id] })),
  { id: "statement-import", title: "Import statement", keywords: pageKeywords["statement-import"] },
  { id: "merch-import", title: "Import merch sales", keywords: "shopify bandcamp" },
  { id: "duplicates", title: "Find duplicates", keywords: "merge" },
];

const LAST_PAGE = "musiccrm.lastPage";
const allPages = new Set<string>([...pageEntries.map((p) => p.id), "contacts"]);
function initialPage(): Page {
  try {
    const p = localStorage.getItem(LAST_PAGE);
    if (p && allPages.has(p)) return p as Page;
  } catch {
    // Storage unavailable; use the default.
  }
  return "contacts";
}

// Sub-pages that keep their parent highlighted in the sidebar.
const parentOf: Partial<Record<Page, Page>> = { duplicates: "contacts", "statement-import": "transactions", "merch-import": "merch" };

type AppProps = {
  security: SecurityStatus | null;
  onSecurityChanged: (s: SecurityStatus) => void;
  onLock: () => void;
};

export default function App({ security, onSecurityChanged, onLock }: AppProps) {
  const [page, setPage] = useState<Page>(initialPage);
  const [searchOpen, setSearchOpen] = useState(false);
  // Record to open on pages that keep their own selection; navKey remounts the page.
  const [openOnPage, setOpenOnPage] = useState<string | null>(null);
  const [helpSection, setHelpSection] = useState<string | null>(null);
  const [navKey, setNavKey] = useState(0);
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

  useEffect(() => {
    try {
      localStorage.setItem(LAST_PAGE, page);
    } catch {
      // Ignore: remembering the page is a convenience.
    }
  }, [page]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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

  const goTo = (p: Page, openId: string | null = null, section: string | null = null) => {
    setOpenOnPage(openId);
    setHelpSection(section);
    setNavKey((k) => k + 1);
    setPage(p);
  };

  const pick = (item: SearchItem) => {
    setSearchOpen(false);
    switch (item.kind) {
      case "page":
        goTo(item.id as Page);
        break;
      case "contact":
        goTo("contacts", item.id);
        break;
      case "organization":
        goTo("organizations", item.id);
        break;
      case "tour":
        goTo("tours", item.id);
        break;
      case "gig":
        openGig(item.id);
        break;
      case "release":
      case "track":
        openRelease(item.id);
        break;
      case "agreement":
        openAgreement(item.id);
        break;
      case "product":
        openProduct(item.id);
        break;
      case "guide":
        goTo("help", null, item.id);
        break;
    }
  };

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
        <button className="sidebar-search" onClick={() => setSearchOpen(true)} title="Search everything">
          <span>Search</span>
          <kbd>{/Mac/i.test(navigator.userAgent) ? "⌘K" : "Ctrl+K"}</kbd>
        </button>
        {security?.lock_enabled && (
          <button className="sidebar-search lock-button" onClick={onLock} title="Lock Music CRM">
            <span>Lock</span>
            <kbd>{/Mac/i.test(navigator.userAgent) ? "⌘L" : "Ctrl+L"}</kbd>
          </button>
        )}
        {nav.map(([p, text]) =>
          p === null ? (
            <div key={text} className="nav-group">
              {text}
            </div>
          ) : (
            <button key={p} className={page === p || parentOf[page] === p ? "active" : ""} onClick={() => goTo(p)}>
              {text}
            </button>
          ),
        )}
      </nav>
      <main className="content" key={`${dataVersion}-${navKey}`}>
        {page === "contacts" && (
          <ContactsPage
            initialOpen={openOnPage}
            onFindDuplicates={() => setPage("duplicates")}
            onSaveSegment={(f) => {
              setSegmentDraft(f);
              setPage("segments");
            }}
          />
        )}
        {page === "fan-engagement" && (
          <FanEngagementPage
            onOpenGig={openGig}
            onSaveSegment={(f) => {
              setSegmentDraft(f);
              setPage("segments");
            }}
          />
        )}
        {page === "help" && <HelpPage status={status} section={helpSection} />}
        {page === "duplicates" && <DuplicatesPage onBack={() => setPage("contacts")} />}
        {page === "organizations" && <OrganizationsPage initialOpen={openOnPage} />}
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
        {page === "tours" && <ToursPage initialOpen={openOnPage} />}
        {page === "venues" && <VenuesPage />}
        {page === "tour-performance" && <TourPerformancePage />}
        {page === "releases" && <ReleasesPage focus={focusRelease} onFocusUsed={clearRelease} onOpenAgreement={openAgreement} onOpenProduct={openProduct} />}
        {page === "agreements" && <AgreementsPage focus={focusAgreement} onFocusUsed={clearAgreement} onOpenRelease={openRelease} />}
        {page === "merch" && <MerchPage focus={focusProduct} onFocusUsed={clearProduct} onImport={() => setPage("merch-import")} onOpenRelease={openRelease} />}
        {page === "merch-import" && <MerchImportPage onBack={() => setPage("merch")} />}
        {page === "backups" && <BackupsPage status={status} security={security} onChanged={refresh} onOpenSecurity={() => goTo("security")} />}
        {page === "security" && security && <SecurityPage security={security} onChanged={onSecurityChanged} onLock={onLock} />}
      </main>
      {searchOpen && <SearchPalette pages={pageEntries} onClose={() => setSearchOpen(false)} onPick={pick} />}
      <StatusBar status={status} error={backupError} onClick={() => setPage("backups")} />
    </div>
  );
}
