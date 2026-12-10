import { z } from "zod";

// The user's own labels on one job: shown in the UI only, never searched or sent to a model.
// Important ones are the user's top priority and always come first. Action ones name something
// the user has to do; a board job with one sits in the board's "Needs action" lane. A label can
// be both.

/** Most labels one job can carry. */
export const MAX_JOB_LABELS = 8;

/** Longest label, in characters. */
export const MAX_LABEL_LENGTH = 32;

export const jobLabelSchema = z.object({
  text: z.string().max(200),
  important: z.boolean(),
  /** Something the user has to do. Stored only when true (labels saved before it lack it). */
  action: z.boolean().optional(),
});
export type JobLabel = z.infer<typeof jobLabelSchema>;

/**
 * One label's text as stored: trimmed, inner whitespace collapsed, cut to `MAX_LABEL_LENGTH`
 * code points (so an emoji is never split in half).
 */
export function normalizeLabelText(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return Array.from(collapsed).slice(0, MAX_LABEL_LENGTH).join("").trim();
}

/** Sort rank: important first, then actions, then the rest. */
const rank = (label: JobLabel) => (label.important ? 0 : label.action ? 1 : 2);

/**
 * A job's labels as stored: text normalized, empty ones dropped, duplicates merged ignoring case
 * (the first spelling wins, important / action if any copy was), `action` kept only when true,
 * at most `MAX_JOB_LABELS`, important ones first, then actions, otherwise in the order they were
 * added.
 */
export function normalizeJobLabels(labels: readonly JobLabel[]): JobLabel[] {
  const byKey = new Map<string, JobLabel>();
  for (const { text: raw, important, action } of labels) {
    const text = normalizeLabelText(raw);
    if (!text) continue;
    const key = text.toLowerCase();
    const seen = byKey.get(key);
    if (seen) {
      seen.important ||= important;
      if (action) seen.action = true;
    } else byKey.set(key, action ? { text, important, action: true } : { text, important });
  }
  // Array sort is stable: equal ranks keep the order they were added in.
  return [...byKey.values()].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_JOB_LABELS);
}

/** Whether a job has something to do: any of its labels is an action. */
export function needsAction(labels: readonly JobLabel[] | null | undefined): boolean {
  return labels?.some((l) => l.action) ?? false;
}
