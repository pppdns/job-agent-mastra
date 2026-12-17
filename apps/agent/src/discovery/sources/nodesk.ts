import { type PostingInput, postingInputSchema } from "@copilot/shared";
import { htmlToText, httpUrl, str } from "../text";
import { CooldownError } from "../types";
import { createFeedSource, sleep } from "./feed";
import type { HttpText } from "./http";
import { parseRss, rssDate } from "./rss";

// NoDesk's public RSS feeds, one per category (`/remote-jobs/<category>/index.xml`). Small feeds
// (about 10 items each) whose descriptions are only the opening of the listing (~100 words), so
// each item's own page is read too: its schema.org JobPosting holds the whole description. A page
// that fails keeps the feed's opening. Titles are "Role at Company".

const FEED_URL = "https://nodesk.co/remote-jobs/";

export const NODESK_CATEGORY = /^[a-z0-9-]{1,80}$/;

export function parseNoDeskItem(raw: unknown): PostingInput | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, string | undefined>;
  const url = httpUrl(item.link) ?? httpUrl(item.guid);
  const slug = url?.match(/^https:\/\/nodesk\.co\/remote-jobs\/([\w-]{1,200})\/?$/)?.[1];
  const full = str(item.title, 400);
  const split = full?.lastIndexOf(" at ") ?? -1;
  if (!url || !slug || !full || split < 1) return null;
  const parsed = postingInputSchema.safeParse({
    source: "nodesk",
    externalId: slug,
    url,
    applyUrl: null,
    title: full.slice(0, split).trim(),
    company: full.slice(split + 4).trim(),
    location: "Remote",
    remote: true,
    regions: [],
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryPeriod: null,
    salaryText: null,
    seniority: null,
    employmentType: null,
    postedAt: rssDate(item.pubDate),
    description: htmlToText(item.description ?? ""),
  });
  return parsed.success ? parsed.data : null;
}

/** The description in a page's schema.org JobPosting (JSON-LD), or null. */
export function jobPostingDescription(html: string): string | null {
  for (const match of html.matchAll(
    /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    let data: unknown;
    try {
      data = JSON.parse(match[1] ?? "");
    } catch {
      continue;
    }
    const nodes = Array.isArray(data)
      ? data
      : [data, ...((data as { "@graph"?: unknown[] })?.["@graph"] ?? [])];
    for (const node of nodes) {
      const record = node as { "@type"?: unknown; description?: unknown };
      if (record?.["@type"] === "JobPosting" && typeof record.description === "string") {
        return record.description;
      }
    }
  }
  return null;
}

const PAGE_PAUSE_MS = 500;

/** Replaces each item's feed opening with its page's full description, where the page has one. */
async function withFullDescriptions(
  http: HttpText,
  items: unknown[],
  pauseMs: number,
  signal?: AbortSignal,
): Promise<unknown[]> {
  const out: unknown[] = [];
  let stop = false;
  for (const [i, raw] of items.entries()) {
    const item = raw as Record<string, string | undefined>;
    const url = httpUrl(item.link) ?? httpUrl(item.guid);
    if (stop || signal?.aborted || !url?.startsWith(FEED_URL)) {
      out.push(raw);
      continue;
    }
    if (i > 0) await sleep(pauseMs, signal);
    try {
      const description = jobPostingDescription(await http(new URL(url), { signal }));
      out.push(description ? { ...item, description } : raw);
    } catch (error) {
      // Rate limited: the rest keep their openings rather than waiting.
      if (error instanceof CooldownError) stop = true;
      out.push(raw);
    }
  }
  return out;
}

export function createNoDeskSource(http: HttpText, pauseMs?: number) {
  return createFeedSource({
    pauseMs,
    id: "nodesk",
    parse: parseNoDeskItem,
    requests: ({ settings }) =>
      settings.sources.nodesk.categories
        .filter((slug) => NODESK_CATEGORY.test(slug))
        .map((slug) => ({
          label: slug,
          load: async (signal) =>
            withFullDescriptions(
              http,
              parseRss(await http(new URL(`${FEED_URL}${slug}/index.xml`), { signal })),
              pauseMs ?? PAGE_PAUSE_MS,
              signal,
            ),
        })),
  });
}
