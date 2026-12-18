// Normalizers used for matching and dedupe.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normEmail(v: string | null | undefined): string | null {
  const s = (v ?? "").trim().toLowerCase();
  return s && EMAIL_RE.test(s) ? s : null;
}

export const isValidEmail = (v: string | null | undefined) => normEmail(v) !== null;

/** Digits only, with a leading US/Canada country code dropped, so "+1 (512) 555-0100" matches "512.555.0100". */
export function normPhone(v: string | null | undefined): string | null {
  let d = (v ?? "").replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  return d.length >= 7 ? d : null;
}

/** Lowercase, accents removed, punctuation dropped and spaces collapsed. */
export function normName(v: string | null | undefined): string {
  return (v ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function splitName(name: string): { first: string; last: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: parts[0] ?? "", last: "" };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

export function joinName(first: string | undefined, last: string | undefined): string {
  return [first?.trim(), last?.trim()].filter(Boolean).join(" ");
}

/** Accepts ISO dates, US M/D/YYYY and Unix-ish "YYYY-MM-DD HH:MM:SS"; returns YYYY-MM-DD or null. */
export function normDate(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  return null;
}

/** Strips URLs and @ from social handles: "https://instagram.com/foo/" -> "foo". */
export function normHandle(v: string | null | undefined): string | null {
  let s = (v ?? "").trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\/(www\.)?[^/]+\//i, "").replace(/[/?#].*$/, "").replace(/^@/, "");
  return s || null;
}

export function isTruthy(v: string | null | undefined): boolean {
  return /^(1|true|yes|y|x|opted out|unsubscribed)$/i.test((v ?? "").trim());
}
