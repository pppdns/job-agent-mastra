import {
  type Eligibility,
  type FitChip,
  factLevels,
  formatPay,
  JOB_LEVEL_LABELS,
  type JobLevel,
  type JobTag,
  type ListingFacts,
  matchPlace,
  normalizeTech,
  type PreferenceLevel,
  type Preferences,
  parsePayText,
  ROLE_FOCUS_LABELS,
  type RoleFocus,
  type TagKind,
  type TagOverrides,
  TRAVEL_LIMIT_LABELS,
  TRAVEL_LIMITS,
  toAnnual,
} from "@copilot/shared";

// The at-a-glance chips of a job: pure, from its tags (level, category, tech, AI, work mode,
// country; the user's corrections applied), its verified listing facts, the eligibility code
// decided, and the person's structured preferences. Colors carry meaning only: a preference
// level, or how pay and place compare with the preferences. Dashed = not confirmed by the
// listing ("?"). Every chip keeps the listing's words for its tooltip.

export type ChipTone = "success" | "info" | "warning" | "destructive" | "muted";

export type Chip = {
  key: string;
  label: string;
  tone: ChipTone;
  /** Not confirmed by the listing: shown dashed with a "?". */
  dashed?: boolean;
  /** An extreme worth attention (high pay, staff+ levels): shown filled. */
  filled?: boolean;
  /** One line for the tooltip and screen readers. */
  hint: string;
  /** The listing's words this chip rests on. */
  quote?: string | null;
};

export type JobChipInput = {
  facts: ListingFacts | null;
  eligibility: Eligibility | null;
  eligibilityQuote: string | null;
  /** Pay as the assessment states it (a fallback when the facts have none). */
  salaryText?: string | null;
  hardConflicts?: number;
  /** Labelled assessment points (hard conflicts, quoted strengths and weaknesses). */
  fitChips?: FitChip[];
  /** The job's tags (`app_job_tags`); without them chips fall back to the facts. */
  tags?: JobTag[];
  /** Kinds the user corrected. */
  tagOverrides?: TagOverrides | null;
};

const SET_BY_YOU = "Set by you.";

/** A kind's tag values, or null when the job has no tags yet (then the facts decide). */
function tagValues(job: JobChipInput, kind: TagKind): string[] | null {
  if (!job.tags || job.tags.length === 0) return null;
  return job.tags.filter((t) => t.kind === kind).map((t) => t.value);
}

const edited = (job: JobChipInput, kind: TagKind) => job.tagOverrides?.[kind] !== undefined;

export const LEVEL_TONE: Record<PreferenceLevel, ChipTone> = {
  preferred: "success",
  ok: "muted",
  disliked: "warning",
  no: "destructive",
};

/** Levels worth attention whatever the preference. */
const EXTREME_LEVELS: readonly JobLevel[] = ["staff", "principal", "lead", "head", "founding"];

/** The pay chip's label when nothing is stated (shown without the money icon). */
export const NO_SALARY = "No salary";

/** Most chips on the second line; the rest collapse into "+N". */
export const MAX_SECONDARY = 5;

const short = (s: string, max = 22) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The place a chip names: one that includes home, else the first stated. */
function placeLabel(facts: ListingFacts, prefs: Preferences, mode: "remote" | "office") {
  if (mode === "remote" && facts.remoteScope === "worldwide") return "anywhere";
  const bases =
    mode === "remote"
      ? ["residence", "hiring_entity", "listed"]
      : ["office", "listed", "residence"];
  const places = [
    ...(mode === "remote" ? facts.headerPlaces : []),
    ...facts.places.filter((p) => bases.includes(p.basis)).map((p) => p.place),
  ];
  const home = prefs.home;
  const parts = (p: string) =>
    p
      .split(/[,;/|()]|\s+(?:and|or)\s+/i)
      .map((x) => x.trim())
      .filter(Boolean);
  // From a list ("Greece, Norway, …, Hungary") name the part that includes home.
  const covering = home
    ? places.flatMap(parts).find((p) => matchPlace(p, home) === "covers" && p.length <= 30)
    : undefined;
  const place = covering ?? (places[0] ? parts(places[0])[0] : undefined);
  return place ? short(place, 18) : null;
}

/** The preference level for office work at a place (named places first, then elsewhere). */
function officeLevel(facts: ListingFacts, prefs: Preferences, mode: "hybrid" | "onsite") {
  const wm = prefs.workMode;
  const items = mode === "hybrid" ? wm.hybrid : wm.onsite;
  const places = facts.places.filter((p) => p.basis === "office" || p.basis === "listed");
  const hit = items.find((i) =>
    places.some((p) => p.place.toLowerCase().includes(i.place.toLowerCase())),
  );
  return hit?.level ?? (mode === "hybrid" ? wm.hybridElsewhere : wm.onsiteElsewhere);
}

const ELIGIBILITY_HINT: Record<Eligibility, string> = {
  open: "The listing says you may work on it from where you live.",
  likely_open: "The listing hints you may work on it from where you live, but doesn't say so.",
  unclear: "The listing doesn't say whether you may work on it from where you live.",
  likely_closed: "The listing hints this job isn't open from where you live.",
  closed: "The listing says this job isn't open from where you live.",
};

function workModeChip(job: JobChipInput, prefs: Preferences): Chip {
  const f = job.facts;
  if (!f) {
    return {
      key: "mode",
      label: "Location ?",
      tone: "muted",
      dashed: true,
      hint: "The listing's facts haven't been read yet.",
    };
  }
  const days = f.officeDays ? ` · ${f.officeDays.perWeek}d/wk` : "";
  const modeTag = tagValues(job, "work_mode")?.[0];
  const mode = (modeTag ?? f.workMode) as ListingFacts["workMode"];
  const countryOverride = edited(job, "country") ? tagValues(job, "country")?.[0] : undefined;
  const where =
    countryOverride !== undefined
      ? short(countryOverride, 18)
      : mode === "remote"
        ? placeLabel(f, prefs, "remote")
        : mode === "unclear"
          ? null
          : placeLabel(f, prefs, "office");
  const base =
    mode === "remote"
      ? "Remote"
      : mode === "hybrid"
        ? "Hybrid"
        : mode === "onsite"
          ? "On-site"
          : "Work mode";
  const named = `${base}${where ? ` · ${where}` : ""}${mode === "hybrid" ? days : ""}`;
  const quote = job.eligibilityQuote ?? f.workModeQuote;
  const e = job.eligibility;
  if (edited(job, "work_mode") || edited(job, "country")) {
    const level = mode === "remote" ? prefs.workMode.remote : null;
    return {
      key: "mode",
      label: named,
      tone: level ? LEVEL_TONE[level] : "muted",
      hint: SET_BY_YOU,
    };
  }
  if (e === "closed" || e === "likely_closed") {
    return {
      key: "mode",
      label: `${named}${e === "likely_closed" ? " ?" : ""} · not for you`,
      tone: "destructive",
      dashed: e === "likely_closed",
      hint: ELIGIBILITY_HINT[e],
      quote,
    };
  }
  const level: PreferenceLevel | null =
    mode === "remote"
      ? prefs.workMode.remote
      : mode === "hybrid" || mode === "onsite"
        ? officeLevel(f, prefs, mode)
        : null;
  if (e === "unclear" || mode === "unclear") {
    return {
      key: "mode",
      label: `${named} ?`,
      tone: "warning",
      dashed: true,
      hint: e ? ELIGIBILITY_HINT[e] : "The listing doesn't state the work mode clearly.",
      quote,
    };
  }
  const tone = level ? LEVEL_TONE[level] : "muted";
  return {
    key: "mode",
    label: e === "likely_open" ? `${named} ?` : named,
    tone: e === null ? "muted" : tone,
    dashed: e === "likely_open",
    hint: e ? ELIGIBILITY_HINT[e] : "Set where you live on your profile to check it.",
    quote,
  };
}

function salaryChip(job: JobChipInput, prefs: Preferences): Chip {
  const facts = job.facts?.salary;
  // Without verified facts, the figures in the assessment's pay text.
  const parsed = !facts && job.salaryText ? parsePayText(job.salaryText) : null;
  const pay = facts ?? parsed;
  if (!pay) {
    if (job.salaryText) {
      return {
        key: "pay",
        label: short(job.salaryText, 26),
        tone: "muted",
        dashed: true,
        hint: `Pay as the assessment states it: ${job.salaryText}`,
      };
    }
    return {
      key: "pay",
      label: NO_SALARY,
      tone: "muted",
      dashed: true,
      hint: "The listing states no pay.",
    };
  }
  const { floor, high, currency } = prefs.salary;
  const top = pay.max ?? pay.min;
  const annual = top === null ? null : toAnnual(top, pay, currency);
  const approx =
    annual === null
      ? ""
      : ` About ${Math.round(annual).toLocaleString("en-US")} ${currency} a year at most.`;
  const below = annual !== null && floor !== null && annual < floor;
  const great = annual !== null && high !== null && annual >= high;
  const verdict = below
    ? "Under your floor."
    : great
      ? "At or above your great mark."
      : "Stated pay.";
  const guessed =
    parsed && !parsed.periodStated
      ? ` Period not stated; read as ${parsed.period === "month" ? "monthly" : "yearly"}.`
      : "";
  return {
    key: "pay",
    label: formatPay(pay),
    tone: below ? "destructive" : great ? "success" : "muted",
    filled: great,
    dashed: !!parsed && !parsed.periodStated,
    hint: parsed
      ? `Pay as the assessment states it: ${job.salaryText}. ${verdict}${guessed}${approx}`
      : `${verdict}${approx}`,
    quote: facts?.quote,
  };
}

function levelChips(job: JobChipInput, prefs: Preferences): Chip[] {
  const facts = job.facts;
  const listed = factLevels(facts);
  const levels = (tagValues(job, "level") ?? listed.map((l) => l.level)).filter(
    (l): l is JobLevel => l in JOB_LEVEL_LABELS,
  );
  const mine = edited(job, "level");
  return levels.map((level) => {
    const pref = prefs.levels.find((l) => l.level === level)?.preference;
    return {
      key: `level-${level}`,
      label: JOB_LEVEL_LABELS[level],
      tone: pref ? LEVEL_TONE[pref] : EXTREME_LEVELS.includes(level) ? "info" : "muted",
      filled: EXTREME_LEVELS.includes(level) && pref !== "no" && pref !== "disliked",
      hint: mine
        ? SET_BY_YOU
        : facts?.levelFrom === "title"
          ? "From the job title."
          : "As the listing states it.",
      quote: mine ? null : listed.find((l) => l.level === level)?.quote,
    };
  });
}

/** The preference for a technology (a preference "Node.js/TypeScript" counts for both). */
const techPref = (prefs: Preferences, name: string) =>
  prefs.languages.find((l) => same(l.name, name) || normalizeTech(l.name).includes(name))?.level;

function techChips(job: JobChipInput, prefs: Preferences): Chip[] {
  const f = job.facts;
  const tags = tagValues(job, "tech");
  const languages = f?.languages ?? [];
  const chips: Chip[] = [];
  if (tags) {
    const mine = edited(job, "tech");
    for (const name of tags) {
      const pref = techPref(prefs, name);
      chips.push({
        key: `lang-${name}`,
        label: name,
        tone: pref ? LEVEL_TONE[pref] : "muted",
        hint: mine ? SET_BY_YOU : "A main technology of the role.",
        quote: mine
          ? null
          : languages.find((l) => normalizeTech(l.name).includes(name) || same(l.name, name))
              ?.quote,
      });
    }
  }
  for (const lang of languages) {
    if (tags) {
      const canonical = normalizeTech(lang.name);
      // A tag already shows it.
      if (canonical.some((n) => tags.includes(n)) || tags.some((t) => same(t, lang.name))) continue;
      // A known technology that isn't a tag: the tags (or the user's edit) left it out on purpose.
      // Names outside the vocabulary can't be tags, so they still show.
      if (lang.required && canonical.length > 0) continue;
    }
    const pref = techPref(prefs, lang.name);
    // Nice-to-haves only when they matter to you.
    if (!lang.required && pref !== "preferred" && pref !== "no") continue;
    chips.push({
      key: `lang-${lang.name}`,
      label: lang.required ? lang.name : `${lang.name} (plus)`,
      tone: pref ? LEVEL_TONE[pref] : "muted",
      hint: lang.required ? "A main language of the role." : "A plus, not required.",
      quote: lang.quote,
    });
  }
  return chips;
}

function categoryChips(job: JobChipInput, prefs: Preferences): Chip[] {
  const listed = job.facts?.roleFocus ?? [];
  const values = (tagValues(job, "category") ?? listed.map((r) => r.focus)).filter(
    (c): c is RoleFocus => c in ROLE_FOCUS_LABELS,
  );
  const mine = edited(job, "category");
  return values.map((focus) => {
    const pref = prefs.roleFocus.find((r) => r.focus === focus)?.level;
    return {
      key: `focus-${focus}`,
      label: ROLE_FOCUS_LABELS[focus],
      tone: pref ? LEVEL_TONE[pref] : "muted",
      hint: mine ? SET_BY_YOU : "What the role is mainly about.",
      quote: mine ? null : listed.find((r) => r.focus === focus)?.quote,
    };
  });
}

function aiChip(job: JobChipInput): Chip | null {
  const ai = tagValues(job, "ai");
  if (!ai?.length) return null;
  const mine = edited(job, "ai");
  return {
    key: "ai",
    label: "AI-focused",
    tone: "muted",
    hint: mine ? SET_BY_YOU : "Building AI, LLM or ML systems is a main part of the role.",
    quote: mine ? null : job.facts?.aiFocus?.quote,
  };
}

function secondaryChips(job: JobChipInput, prefs: Preferences): Chip[] {
  const f = job.facts;
  const chips: Chip[] = [];
  const fit = job.fitChips ?? [];
  const FIT_TONE: Record<FitChip["kind"], ChipTone> = {
    conflict: "destructive",
    strength: "success",
    weakness: "warning",
  };
  const FIT_HINT: Record<FitChip["kind"], string> = {
    conflict: "The assessment found this conflicts with a hard requirement.",
    strength: "A strength the assessment found in the listing.",
    weakness: "A weakness the assessment found in the listing.",
  };
  fit.forEach((c, i) => {
    chips.push({
      key: `fit-${c.kind}-${i}`,
      label: short(c.label, 28),
      tone: FIT_TONE[c.kind],
      hint: FIT_HINT[c.kind],
      quote: c.quote,
    });
  });
  // Without labels (older assessments): just how many conflicts there are.
  if (job.hardConflicts && !fit.some((c) => c.kind === "conflict")) {
    chips.push({
      key: "conflicts",
      label: `${job.hardConflicts} hard conflict${job.hardConflicts === 1 ? "" : "s"}`,
      tone: "destructive",
      hint: "The assessment found conflicts with your hard requirements.",
    });
  }
  const ai = aiChip(job);
  chips.push(...categoryChips(job, prefs), ...(ai ? [ai] : []), ...techChips(job, prefs));
  if (!f) return sortChips(chips);
  if (f.travel && f.travel.frequency !== "none") {
    const limit = prefs.travel.okUpTo;
    const over = limit
      ? TRAVEL_LIMITS.indexOf(f.travel.frequency) - TRAVEL_LIMITS.indexOf(limit)
      : 0;
    chips.push({
      key: "travel",
      label: `Travel: ${TRAVEL_LIMIT_LABELS[f.travel.frequency].toLowerCase()}`,
      tone: over >= 2 ? "destructive" : over === 1 ? "warning" : "muted",
      hint: limit
        ? `You're fine with ${TRAVEL_LIMIT_LABELS[limit].toLowerCase()}.`
        : "Travel the role needs.",
      quote: f.travel.quote,
    });
  }
  if (f.employmentType && f.employmentType.type !== "either") {
    chips.push({
      key: "employment",
      label: f.employmentType.type === "contractor" ? "Contract" : "Employee",
      tone: "muted",
      hint: "Employment type as the listing states it.",
      quote: f.employmentType.quote,
    });
  }
  if (f.timezone) {
    chips.push({
      key: "timezone",
      label: short(f.timezone.text, 22),
      tone: "muted",
      hint: "Working hours the listing asks for.",
      quote: f.timezone.quote,
    });
  }
  return sortChips(chips);
}

/** Meaningful colors first, then neutral facts (stable within a tone). */
function sortChips(chips: Chip[]): Chip[] {
  const order: Record<ChipTone, number> = {
    destructive: 0,
    success: 1,
    warning: 2,
    info: 3,
    muted: 4,
  };
  return chips.sort((a, b) => order[a.tone] - order[b.tone]);
}

/** Chips input from a job list row (`JobOverview`): its facts and the latest assessment. */
export const overviewChipInput = (job: {
  facts: ListingFacts | null;
  eligibility: Eligibility | null;
  eligibilityQuote: string | null;
  summary: { salary?: string; counts: { hardConflicts: number }; fitChips?: FitChip[] } | null;
  tags?: JobTag[];
  tagOverrides?: TagOverrides | null;
}): JobChipInput => ({
  facts: job.facts,
  tags: job.tags,
  tagOverrides: job.tagOverrides,
  eligibility: job.eligibility,
  eligibilityQuote: job.eligibilityQuote,
  salaryText: job.summary?.salary,
  hardConflicts: job.summary?.counts.hardConflicts,
  fitChips: job.summary?.fitChips,
});

/** The two chip lines of a job: always work mode and pay (and level when known); then extras. */
export function jobChips(
  job: JobChipInput,
  prefs: Preferences,
): { primary: Chip[]; secondary: Chip[] } {
  return {
    primary: [workModeChip(job, prefs), salaryChip(job, prefs), ...levelChips(job, prefs)],
    secondary: secondaryChips(job, prefs),
  };
}
