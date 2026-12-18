// Rules-based engagement score, 0 to 100 (replaces Einstein scoring in v1).
// Recent contact, frequent contact, shows attended and purchases raise it.
import type { InteractionChannel } from "../db/schema";

export interface ScoreInput {
  email: string | null;
  emailOptOut: boolean;
  consentAt: string | null;
}

export interface ScoreInteraction {
  occurredAt: string;
  channel: InteractionChannel;
}

const DAY = 86_400_000;

export function engagementScore(c: ScoreInput, interactions: ScoreInteraction[], now = new Date()): number {
  const ages = interactions
    .map((i) => ({ channel: i.channel, days: (now.getTime() - new Date(i.occurredAt).getTime()) / DAY }))
    .filter((i) => !Number.isNaN(i.days) && i.days >= -1);
  let score = 0;

  const newest = Math.min(...ages.map((a) => a.days), Infinity);
  if (newest <= 30) score += 30;
  else if (newest <= 90) score += 20;
  else if (newest <= 180) score += 10;
  else if (newest <= 365) score += 5;

  const lastYear = ages.filter((a) => a.days <= 365);
  score += Math.min(lastYear.length, 10) * 3;
  score += Math.min(ages.filter((a) => a.channel === "show" && a.days <= 730).length, 4) * 5;
  score += Math.min(ages.filter((a) => a.channel === "purchase" && a.days <= 730).length, 5) * 4;

  if (c.email && !c.emailOptOut) score += 5;
  if (c.consentAt && !c.emailOptOut) score += 5;
  return Math.min(100, Math.round(score));
}

export function scoreLabel(score: number): string {
  if (score >= 70) return "Superfan";
  if (score >= 40) return "Engaged";
  if (score >= 15) return "Warm";
  return "Cold";
}

/** Newest interaction date, for the contact's "last interaction" column. */
export function lastInteraction(interactions: ScoreInteraction[]): string | null {
  return interactions.reduce<string | null>((max, i) => (max === null || i.occurredAt > max ? i.occurredAt : max), null);
}
