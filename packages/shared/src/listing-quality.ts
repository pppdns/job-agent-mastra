// How good a stored listing snapshot is, and its text without page chrome. Used to pick a job's
// listing source (`bestListingSource` in @copilot/db), by the CV export and on the job page.
// Rules tuned on the production copy of 2026-12-17 (docs/listing-data-quality.md).

import { MIN_PAGE_WORDS, wordCount } from "./listing-completeness";
import { cleanMarkdown, parseLinkedInPage } from "./listing-page";
import { MAX_POSTING_DESCRIPTION_CHARS } from "./posting";

/**
 * Why a listing may not be the whole posting, or not clean:
 * - `stub`: under `MIN_PAGE_WORDS` words of description, or only the company intro (no role)
 * - `empty-sections`: a role section ("What you'll do", "Requirements", …) that is a heading with
 *   nothing under it (content behind a sign-up or a collapsed toggle)
 * - `truncated`: cut off when stored, or the board's description hit our posting cap
 * - `encoding`: characters still garbled after repair
 * - `page-chrome`: site navigation or sign-in text left after cleaning
 */
export const LISTING_ISSUES = [
  "stub",
  "empty-sections",
  "truncated",
  "encoding",
  "page-chrome",
] as const;
export type ListingIssue = (typeof LISTING_ISSUES)[number];

/** Issues that mean the text is not the whole posting. */
const INCOMPLETE: readonly ListingIssue[] = ["stub", "empty-sections", "truncated"];

export type ListingQuality = { words: number; issues: ListingIssue[] };

export type ListingRead = {
  /** The listing text without page chrome, as markdown. */
  text: string;
  quality: ListingQuality;
  /** True when no issue says part of the posting is missing. */
  complete: boolean;
};

type StoredListing = { kind: string; provider: string; content: string; truncated?: boolean };

/** Reads a stored listing source: cleaned text, word count of its description, and issues. */
export function readListing(source: StoredListing): ListingRead {
  const raw = repairEncoding(source.content);
  const pageRead = source.provider === "tavily" || source.provider === "firecrawl";
  const text = pageRead ? cleanPageRead(source.kind, raw) : cleanSnapshot(raw);
  const description = withoutSnapshotHeader(text);
  const words = wordCount(description);
  const issues: ListingIssue[] = [];
  if (words < MIN_PAGE_WORDS || companyIntroOnly(description, words)) issues.push("stub");
  if (emptyRoleSections(description) > 0) issues.push("empty-sections");
  if (source.truncated || atPostingCap(source, description)) issues.push("truncated");
  if (GARBLED.test(text)) issues.push("encoding");
  if (chromeLeft(text)) issues.push("page-chrome");
  return {
    text,
    quality: { words, issues },
    complete: !issues.some((issue) => INCOMPLETE.includes(issue)),
  };
}

// ---- Encoding ---------------------------------------------------------------------------------

// Windows-1252 characters for bytes 0x80–0x9f: UTF-8 bytes read as Windows-1252 show up as these.
const CP1252: Record<number, number> = {
  8364: 0x80,
  8218: 0x82,
  402: 0x83,
  8222: 0x84,
  8230: 0x85,
  8224: 0x86,
  8225: 0x87,
  710: 0x88,
  8240: 0x89,
  352: 0x8a,
  8249: 0x8b,
  338: 0x8c,
  381: 0x8e,
  8216: 0x91,
  8217: 0x92,
  8220: 0x93,
  8221: 0x94,
  8226: 0x95,
  8211: 0x96,
  8212: 0x97,
  732: 0x98,
  8482: 0x99,
  353: 0x9a,
  8250: 0x9b,
  339: 0x9c,
  382: 0x9e,
  376: 0x9f,
};
const CONTINUATION =
  "\\u0080-\\u00bf\\u0152\\u0153\\u0160\\u0161\\u0178\\u017d\\u017e\\u0192\\u02c6\\u02dc\\u2013\\u2014\\u2018-\\u201a\\u201c-\\u201e\\u2020-\\u2022\\u2026\\u2030\\u2039\\u203a\\u20ac\\u2122";
// A UTF-8 lead byte read as Latin-1 / Windows-1252, then 1–3 continuation bytes read the same way.
const MOJIBAKE_RUN = new RegExp(`[\\u00c2-\\u00f4][${CONTINUATION}]{1,3}`, "g");
const GARBLED = /Ã[\u0080-¿]|â\u0080|â€|Â[ -¿]/;
const utf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * Repairs UTF-8 text that was decoded as Latin-1 / Windows-1252 ("PokÃ©mon" → "Pokémon"),
 * also when that happened twice ("Ã¢Â\x80Â\x99" → "’"). Leaves real Latin-1 text alone.
 */
export function repairEncoding(text: string): string {
  let out = text;
  for (let pass = 0; pass < 2 && /[\u00c2-\u00f4]/.test(out); pass++) {
    const next = out.replace(MOJIBAKE_RUN, decodeRun);
    if (next === out) break;
    out = next;
  }
  return out;
}

function decodeRun(run: string): string {
  const bytes: number[] = [];
  for (const char of run) {
    const code = char.codePointAt(0) ?? 0;
    const byte = code <= 0xff ? code : CP1252[code];
    if (byte === undefined) return run;
    bytes.push(byte);
  }
  try {
    return utf8.decode(new Uint8Array(bytes));
  } catch {
    // "”" is E2 80 9D, and 9D has no Windows-1252 character, so it was lost on the way.
    return run === "â€" ? "”" : run;
  }
}

// ---- Cleaning ---------------------------------------------------------------------------------

/** Discovery snapshots and pasted text: only the boards' own noise is removed. */
function cleanSnapshot(text: string): string {
  return (
    text
      // RemoteOK appends an anti-bot instruction with a per-scraper token to every posting.
      .replace(/^.*Please mention the word .{1,40} and tag .{1,80} when applying.*$/gim, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

// Everything from these headings on lists other jobs or companies.
const OTHER_JOBS =
  /^(related|similar|more|other) (remote )?(jobs|roles|positions|companies hiring)\b|^similar searches$|^people also viewed$|^more jobs (at|from)\b/i;

// The application form, share box or site footer starts at the first of these lines.
const END_OF_POSTING = [
  /^apply (for|to) this (job|position|role)$/i,
  /^apply to [\w .&'-]{1,40}$/i,
  /^submit( your)? application$/i,
  /^indicates a required field$/i,
  /^this job has application limits$/i,
  /^create a job alert$/i,
  /^share (this )?(job|opportunity)( link)?$/i,
  /^share on:?$/i,
  /^powered by$/i,
  /^follow us$/i,
  /^have questions about this position\?/i,
  /^sign up now\b/i,
  /^please log in or sign up\b/i,
  /^get notified for similar jobs$/i,
  /^sign up to receive job alerts$/i,
  /^know someone (for this|who['’]?d fit)\??$/i,
  /^for (talent|companies)$/i,
  /^©/,
  /all rights reserved\.?$/i,
  /^privacy( policy)?\s*([·|]\s*)?(security|cookies|terms)/i,
];

// Lines that are site chrome wherever they appear.
const CHROME_LINE = [
  /^skip to (main )?content$/i,
  /^(back to (all )?jobs|view all (jobs|positions)|or view all positions|see all)$/i,
  /^back to .{1,60} job listings$/i,
  /^(accept|decline|reject)( all)?( cookies)?(\s*(accept|decline|reject)( all)?( cookies)?)?$/i,
  /^(we|this (web)?site) uses? cookies\b/i,
  /^cookie (policy|settings|preferences)$/i,
  /^svgs? not supported/i,
  /page is loaded$/i,
  /^(apply|apply now|save|save job|share this job)$/i,
  /^(log ?in|sign ?in|sign up|join now|post (a )?job)$/i,
  /^forgot password\?/i,
  /^share( via \w+)?$/i,
  /^undefined: /i,
  /^read more$/i,
  /^sign in with (email|google|apple|linkedin)$/i,
  /^to view or add a comment, sign in$/i,
  /^stay connected with our job alerts!?$/i,
  /^[*\-\\ ]+$/,
  /^[0-9a-f]{32}$/i,
  /^\{\{.*\}\}$/,
  /^<!--.*-->$/,
];

// Workday renders its fields as "locationsBudapest, Hungary", "time typeFull time".
const WORKDAY_LABEL = /^(locations|time type|posted on|job requisition id)(?=\S)/gim;

/** A line's words without heading marks and bold, for matching chrome. */
const bare = (line: string) =>
  line
    .replace(/^#{1,6}\s*/, "")
    .replace(/^\*\*(.*)\*\*$/, "$1")
    .trim();

/**
 * A page read from a URL: LinkedIn job pages are parsed like ingest does (card, description,
 * criteria); other pages lose images, link targets, cookie banners, navigation, and everything
 * from the application form, share box, footer or "similar jobs" list on.
 */
function cleanPageRead(kind: string, raw: string): string {
  if (kind === "linkedin") {
    const page = parseLinkedInPage(raw);
    if (page.title && page.company) {
      const header = [
        `# ${page.title}`,
        "",
        `Company: ${page.company}`,
        page.location && `Location: ${page.location}`,
        ...Object.entries(page.criteria).map(([label, value]) => `${label}: ${value}`),
      ].filter((line): line is string => typeof line === "string");
      const description = page.description
        .split("\n")
        .filter((line) => !CHROME_LINE.some((re) => re.test(bare(line))))
        .join("\n");
      return `${header.join("\n")}\n\n${description}`;
    }
  }
  const lines = cleanMarkdown(raw).replace(WORKDAY_LABEL, "$1: ").split("\n");
  const kept: string[] = [];
  const minEnd = Math.floor(lines.length * 0.3);
  for (const [i, line] of lines.entries()) {
    const words = bare(line);
    if (OTHER_JOBS.test(words) && /^#{1,6} /.test(line)) break;
    if (i >= minEnd && END_OF_POSTING.some((re) => re.test(words))) break;
    if (CHROME_LINE.some((re) => re.test(words))) continue;
    if (words === "" && line.trim() !== "") continue; // a bare "###"
    kept.push(line);
  }
  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---- Description and checks -------------------------------------------------------------------

const HEADER_LINE =
  /^(Company|Location|Remote|Salary|Seniority( level)?|Employment type|Posted|Source|Job function|Industries):/;

/** A snapshot's description: the text after its `# Title` and `Key: value` header lines. */
export function withoutSnapshotHeader(text: string): string {
  const lines = text.split("\n");
  if (!lines[0]?.startsWith("# ")) return text;
  let i = 1;
  while (i < lines.length && (lines[i]?.trim() === "" || HEADER_LINE.test(lines[i] ?? ""))) i++;
  return lines.slice(i).join("\n");
}

// Words a posting's role part uses (duties, requirements, the hire), in English. Short prose
// (a line or two, under 300 words) without two of them is a company intro ("About Revolut…") or
// a teaser. Longer or structured text is never judged on them: most non-English postings have
// none, and emoji bullets don't look like lists.
const ROLE_SIGNALS =
  /\b(you will|you['’]ll|you are|you have|we are looking for|we['’]re looking for|looking for an?\b|responsibilit\w*|requirements?|qualifications?|experience (with|in|of)|\d\+? years|years of|skills|must have|nice to have|tech stack|the role|this role|your role|what you['’]?ll do|what you bring|duties|tasks|ideal candidate|candidates?|responsible for|will (be|work|lead|build|own|design|develop|contribute)|feladat\w*|elvárás\w*|előny\w*|munkakör\w*)\b/gi;

function companyIntroOnly(description: string, words: number): boolean {
  const lines = description.split("\n").filter((line) => line.trim() !== "");
  if (words >= 300 || lines.length > 3) return false;
  return (description.match(ROLE_SIGNALS) ?? []).length < 2;
}

const HEADING = /^#{1,6}\s+\S/;
// Short headings naming the two parts a posting can't do without (English, German, Hungarian).
const PREFIX =
  "((the|your|key|our|basic|minimum|preferred|required|core|main|primary|essential) )?";
const DUTIES_SECTION = new RegExp(
  `^${PREFIX}(what you['’]?ll do|what you will do|responsibilit(y|ies)|your tasks|tasks|duties|about (the|this) (role|job|position)|(the|your) role|role overview|job description|aufgaben|ihre aufgaben|feladat(ok|aid)?)\\W*$`,
  "i",
);
const REQUIREMENTS_SECTION = new RegExp(
  `^${PREFIX}(what we['’]re looking for|what we are looking for|what we need|what you bring|what you['’]ll need|requirements|qualifications|required|must[- ]haves?|essential|skills( (&|and) experience)?|required skills.*|your profile|ihr profil|profil|anforderungen|voraussetzungen|elvárások?)\\W*$`,
  "i",
);

/**
 * Role sections with nothing under them: a run of headings without text in between that holds
 * both a duties and a requirements heading and ends in a heading that is neither (so both are
 * empty: "What you'll do", "Requirements", "Hiring process"), or a role heading that ends the
 * text. Boards flatten nested headings, so a run within one part ("What we're looking for" →
 * "Must have" → "Engineering") or one that ends in a role heading with text under it is normal.
 */
function emptyRoleSections(description: string): number {
  const lines = description.split("\n").filter((line) => bare(line) !== "");
  let empty = 0;
  let run: string[] = [];
  const role = (heading: string) =>
    DUTIES_SECTION.test(heading) || REQUIREMENTS_SECTION.test(heading);
  const close = (atEnd: boolean) => {
    const last = run.at(-1) ?? "";
    const bothParts =
      run.some((h) => DUTIES_SECTION.test(h)) && run.some((h) => REQUIREMENTS_SECTION.test(h));
    if (bothParts && !role(last)) {
      empty += run.filter(role).length;
    } else if (atEnd && role(last)) empty++;
    run = [];
  };
  for (const line of lines) {
    if (HEADING.test(line)) run.push(bare(line).replace(/^\*\*|\*\*$/g, ""));
    else if (run.length > 0) close(false);
  }
  if (run.length > 0) close(true);
  return empty;
}

/** A discovery board's description that reached our cap was cut there. */
function atPostingCap(source: StoredListing, description: string): boolean {
  const board =
    source.provider !== "user" && source.provider !== "tavily" && source.provider !== "firecrawl";
  return board && description.length >= MAX_POSTING_DESCRIPTION_CHARS - 10;
}

// Site text that should not survive cleaning; two of these lines mean chrome is left.
const CHROME_HINT =
  /^(.{0,40}\b(sign in|log in|sign up|join now|create (a )?(free )?account|subscribe|job alert|cookie)s?\b.{0,40})$/i;

function chromeLeft(text: string): boolean {
  return text.split("\n").filter((line) => CHROME_HINT.test(bare(line))).length >= 2;
}
