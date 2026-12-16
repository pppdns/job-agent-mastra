import type { ListingFacts } from "./listing-facts";
import {
  JOB_LEVEL_LABELS,
  JOB_LEVELS,
  type JobLevel,
  ROLE_FOCUS,
  ROLE_FOCUS_LABELS,
  type RoleFocus,
} from "./preferences";
import { KNOWN_COUNTRIES, KNOWN_REGIONS, placeTags } from "./remote-scope";

// Job tags: the structured, filterable view of a job (level, category, technologies, AI focus,
// work mode, country), derived by code from the verified listing facts and the title, with the
// user's own corrections on top. Stored per job in `app_job_tags`; the /jobs filters read them.

/** Bump when the tag rules change: every job's tags are derived again at startup (code only). */
export const TAGS_VERSION = 1;

export const TAG_KINDS = ["level", "category", "tech", "ai", "work_mode", "country"] as const;
export type TagKind = (typeof TAG_KINDS)[number];
export type JobTag = { kind: TagKind; value: string };

export const TAG_KIND_LABELS: Record<TagKind, string> = {
  level: "Level",
  category: "Category",
  tech: "Tech",
  ai: "AI-focused",
  work_mode: "Work mode",
  country: "Country",
};

/** A level tag: a job level, or `unspecified` when neither title nor listing names one. */
export const LEVEL_TAGS = [...JOB_LEVELS, "unspecified"] as const;
export const LEVEL_TAG_LABELS: Record<(typeof LEVEL_TAGS)[number], string> = {
  ...JOB_LEVEL_LABELS,
  unspecified: "Unspecified",
};

export const WORK_MODE_TAGS = ["remote", "hybrid", "onsite", "unclear"] as const;
export const WORK_MODE_TAG_LABELS: Record<(typeof WORK_MODE_TAGS)[number], string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
  unclear: "Unclear",
};

/** The one value of the `ai` kind: the role builds AI/LLM/ML systems. */
export const AI_TAG = "yes";

// ---------- technologies ----------

/** Canonical technologies (the Tech filter's choices) and their aliases (normalized). */
const TECH: [string, string[]][] = [
  ["Python", ["python3"]],
  ["TypeScript", ["ts"]],
  ["JavaScript", ["js", "es6", "ecmascript", "vanilla js"]],
  ["Go", ["golang"]],
  ["Java", ["java 17", "java 21"]],
  ["Kotlin", []],
  ["Scala", []],
  ["C#", ["c sharp", "csharp"]],
  ["C++", ["cpp", "c plus plus"]],
  ["C", []],
  ["Rust", []],
  ["Ruby", []],
  ["PHP", []],
  ["Swift", ["swiftui"]],
  ["Objective-C", ["objective c", "objc"]],
  ["Dart", []],
  ["Elixir", []],
  ["Erlang", []],
  ["Clojure", []],
  ["Haskell", []],
  ["OCaml", []],
  ["R", []],
  ["SQL", ["t sql", "tsql", "pl sql"]],
  ["Solidity", []],
  ["ABAP", []],
  ["React", ["react js", "reactjs", "react 18", "react 19"]],
  ["Next.js", ["next js", "nextjs"]],
  ["Vue", ["vue js", "vuejs", "nuxt", "nuxt js"]],
  ["Angular", ["angularjs", "angular js"]],
  ["Svelte", ["sveltekit"]],
  ["Node.js", ["node", "node js", "nodejs"]],
  ["Django", []],
  ["FastAPI", ["fast api"]],
  ["Flask", []],
  ["Ruby on Rails", ["rails", "ror"]],
  ["Spring", ["spring boot", "springboot"]],
  [".NET", ["net", "dotnet", "net core", "asp net", "asp net core"]],
  ["React Native", []],
  ["Flutter", []],
  ["GraphQL", []],
  ["AWS", ["amazon web services"]],
  ["GCP", ["google cloud", "google cloud platform"]],
  ["Azure", ["microsoft azure"]],
  ["Kubernetes", ["k8s"]],
  ["Docker", []],
  ["Terraform", []],
  ["PostgreSQL", ["postgres", "postgre sql", "postgre"]],
  ["MySQL", []],
  ["MongoDB", ["mongo"]],
  ["Redis", []],
  ["Kafka", ["apache kafka"]],
  ["Spark", ["apache spark", "pyspark"]],
  ["Snowflake", []],
  ["dbt", []],
  ["Airflow", ["apache airflow"]],
  ["PyTorch", ["torch"]],
  ["TensorFlow", []],
  ["LangChain", []],
  ["LangGraph", []],
  ["LlamaIndex", ["llama index"]],
  ["Hugging Face", ["huggingface", "hugging face transformers"]],
  ["CUDA", []],
];

/** The Tech filter's choices, in a fixed order. */
export const TECH_VOCABULARY = TECH.map(([name]) => name);

const TECH_KEYS = new Map<string, string>(
  TECH.flatMap(([name, aliases]) => [
    [techKey(name), name],
    ...aliases.map((a) => [techKey(a), name] as [string, string]),
  ]),
);

/** Lowercased with `#`, `+` kept (C#, C++), other punctuation as spaces. */
function techKey(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9#+]+/g, " ")
    .trim();
}

/**
 * Canonical technologies a listing's name stands for: combos split ("JavaScript/TypeScript",
 * ".NET (C#)", "Node.js / TypeScript"), aliases resolved ("Golang" → Go). Names outside the
 * vocabulary give nothing.
 */
export function normalizeTech(name: string): string[] {
  const whole = TECH_KEYS.get(techKey(name));
  if (whole) return [whole];
  const out = name
    .split(/[/,()&|]|\s+(?:and|or)\s+|\s+\+\s+/i)
    .map((part) => TECH_KEYS.get(techKey(part)))
    .filter((t): t is string => !!t);
  return [...new Set(out)];
}

/** Technologies a title names ("Full-Stack Developer (Python)"), whole words only. */
export function techFromTitle(title: string | null): string[] {
  if (!title) return [];
  const words = ` ${techKey(title)} `;
  // One-letter names and ambiguous words ("Go", "C", "R", "Spring") only count with a marker.
  const risky = new Set(["Go", "C", "R", "Spring", "Swift", "Dart", "Rust", "Ruby", "Node.js"]);
  const found = TECH.filter(([name, aliases]) =>
    [name, ...aliases].some((n) => {
      const key = techKey(n);
      if (risky.has(name) && key === techKey(name)) return false;
      return key.length > 1 && words.includes(` ${key} `);
    }),
  ).map(([name]) => name);
  if (/\bgolang\b|\bgo\s+(?:engineer|developer)\b|\(go\)/i.test(title)) found.push("Go");
  if (/\brust\s+(?:engineer|developer)\b|\(rust\)/i.test(title)) found.push("Rust");
  if (/\bruby\s+(?:engineer|developer)\b|\(ruby\)/i.test(title)) found.push("Ruby");
  if (/\bnode(?:\.?js)?\s+(?:engineer|developer)\b|\bnode\.js\b|\bnodejs\b/i.test(title)) {
    found.push("Node.js");
  }
  return [...new Set(found)];
}

// ---------- levels ----------

/**
 * Every level a title names ("Founding Software Engineer (Senior/Staff)" → founding, senior,
 * staff). "Senior Staff" and "Senior Principal" are the staff and principal levels.
 */
export function levelsFromTitle(title: string | null): JobLevel[] {
  if (!title) return [];
  const t = title.toLowerCase();
  if (/\bmember of (?:the )?technical staff\b/.test(t)) return [];
  const seniorless = t.replace(/\bsenior (?=staff\b|principal\b)/g, "");
  const rules: [JobLevel, RegExp, string][] = [
    ["founding", /\bfounding\b/, t],
    ["head", /\bhead of\b|\bdirector\b|\bvp\b|\bvice president\b|\bcto\b/, t],
    ["principal", /\bprincipal\b/, t],
    ["staff", /\bstaff\b(?! (?:accountant|nurse))/, t],
    ["lead", /\blead\b/, t],
    ["senior", /\bsenior\b|\bsr\b\.?|\bsnr\b/, seniorless],
    ["mid", /\bmid(?:-| )?level\b|\bintermediate\b|\bmedior\b|\bmid\s*[/-]\s*senior\b/, t],
    ["junior", /\bjunior\b|\bjr\b\.?|\bentry(?:-| )level\b|\bgraduate\b/, t],
  ];
  const found = rules.filter(([, re, text]) => re.test(text)).map(([level]) => level);
  return JOB_LEVELS.filter((l) => found.includes(l));
}

/** Highest level a title names (the order of `JOB_LEVELS` is low to high, then lead/head/founding). */
export function levelFromTitle(title: string | null): JobLevel | null {
  const levels = levelsFromTitle(title);
  const rank: JobLevel[] = [
    "founding",
    "head",
    "principal",
    "staff",
    "lead",
    "senior",
    "mid",
    "junior",
  ];
  return rank.find((l) => levels.includes(l)) ?? null;
}

/** The levels stored facts name: `levels` (version 5+) or the single `level` before it. */
export function factLevels(facts: Pick<ListingFacts, "levels" | "level"> | null | undefined) {
  if (!facts) return [];
  if (facts.levels) return facts.levels;
  return facts.level ? [facts.level] : [];
}

// ---------- categories ----------

/** Category rules on the title, most specific first. */
const TITLE_CATEGORIES: [RoleFocus, RegExp][] = [
  ["forward_deployed", /\bforward[\s-]?deployed\b|\bfde\b/],
  [
    "customer_facing",
    /\bsolutions? (?:engineer|architect|consultant)\b|\bsales engineer\b|\bpre-?sales\b|\bcustomer engineer\b|\bimplementation engineer\b|\btechnical account manager\b/,
  ],
  ["ml_research", /\bresearch (?:scientist|engineer)\b|\bresearcher\b/],
  [
    "applied_ai",
    /\bai\b|\bml\b|\bmachine learning\b|\bllms?\b|\bgen ?ai\b|\bgenerative\b|\bagentic\b|\bagents?\b|\bartificial intelligence\b|\bnlp\b|\bmlops\b/,
  ],
  ["full_stack", /\bfull[\s-]?stack\b|\bfullstack\b/],
  ["frontend", /\bfront[\s-]?end\b|\bfrontend\b|\bui engineer\b/],
  ["backend", /\bback[\s-]?end\b|\bbackend\b/],
  ["sre", /\bsre\b|\bsite reliability\b|\bdev ?ops\b|\breliability engineer\b/],
  [
    "infra_platform",
    /\bplatform\b|\binfrastructure\b|\binfra\b|\bcloud engineer\b|\bdeveloper (?:experience|productivity)\b|\bdevex\b/,
  ],
  [
    "data_pipelines",
    /\bdata (?:engineer|engineering|platform|infrastructure)\b|\banalytics engineer\b|\betl\b/,
  ],
  ["mobile", /\bmobile\b|\bios\b|\bandroid\b|\breact native\b|\bflutter\b/],
  ["embedded", /\bembedded\b|\bfirmware\b/],
  ["security", /\bsecurity\b|\bappsec\b|\bsecops\b/],
  ["architect", /\barchitect\b/],
  [
    "people_management",
    /\bengineering manager\b|\bhead of (?:engineering|ai|software|platform|data)\b|\bdirector of engineering\b|\bvp (?:of )?engineering\b|\bmanager\b/,
  ],
];

/** Managers whose title isn't about managing engineers. */
const NOT_PEOPLE = /\b(?:product|project|program|account|marketing|sales|office) manager\b/;

/** A plain software-engineering title with nothing more specific in it. */
const GENERIC_SWE =
  /\b(?:software|product|application|founding|web)\s+(?:engineer|developer)\b|\b(?:engineer|developer|programmer|swe)\b/;

/** Categories a title names, by fixed rules (high precision; empty when it names none). */
export function categoriesFromTitle(title: string | null): RoleFocus[] {
  if (!title) return [];
  const t = title.toLowerCase();
  const found = TITLE_CATEGORIES.filter(([focus, re]) => {
    if (!re.test(t)) return false;
    if (focus === "people_management" && NOT_PEOPLE.test(t)) return false;
    if (focus === "architect" && /\bsolutions? architect\b/.test(t)) return false;
    return true;
  }).map(([focus]) => focus);
  // "AI Research Engineer" is research, not applied AI.
  const out = found.includes("ml_research") ? found.filter((f) => f !== "applied_ai") : found;
  return ROLE_FOCUS.filter((f) => out.includes(f));
}

/** Most categories one job carries. */
export const MAX_CATEGORIES = 3;

/**
 * A job's categories: the title's first, then the listing's (as the model read them), at most
 * `MAX_CATEGORIES`; `generalist` only when nothing more specific applies and the title is a
 * plain engineering one.
 */
export function jobCategories(title: string | null, listed: readonly RoleFocus[]): RoleFocus[] {
  const specific = [...new Set([...categoriesFromTitle(title), ...listed])].filter(
    (f) => f !== "generalist",
  );
  if (specific.length > 0) return specific.slice(0, MAX_CATEGORIES);
  const generic = listed.includes("generalist") || GENERIC_SWE.test((title ?? "").toLowerCase());
  return generic ? ["generalist"] : [];
}

// ---------- tags ----------

/** What `jobTags` needs besides the facts. */
export type JobTagInput = {
  title: string | null;
  facts: ListingFacts | null;
  /** A board that lists only remote jobs marked a posting of this job remote. */
  boardRemote?: boolean;
};

/** Place bases that tie the job to a country (time zones don't). */
const COUNTRY_BASES = new Set([
  "residence",
  "office",
  "listed",
  "hiring_entity",
  "work_authorization",
  "citizenship",
]);

/** The tags code derives for a job; without facts, only what the title says. */
export function jobTags({ title, facts, boardRemote }: JobTagInput): JobTag[] {
  const tags: JobTag[] = [];
  const add = (kind: TagKind, value: string) => {
    if (!tags.some((t) => t.kind === kind && t.value === value)) tags.push({ kind, value });
  };

  const titleLevels = levelsFromTitle(title);
  const levels = titleLevels.length > 0 ? titleLevels : factLevels(facts).map((l) => l.level);
  for (const level of levels.length > 0 ? levels : ["unspecified"]) add("level", level);

  const categories = jobCategories(
    title,
    (facts?.roleFocus ?? []).map((r) => r.focus),
  );
  for (const c of categories) add("category", c);

  const tech = [
    ...techFromTitle(title),
    ...(facts?.languages ?? []).filter((l) => l.required).flatMap((l) => normalizeTech(l.name)),
  ];
  for (const t of tech) add("tech", t);

  const ai =
    !!facts?.aiFocus || categories.includes("applied_ai") || categories.includes("ml_research");
  if (ai) add("ai", AI_TAG);

  if (facts) {
    const headerPlaces = facts.headerPlaces ?? [];
    const remoteHint = boardRemote || headerPlaces.length > 0;
    const mode = facts.workMode ?? "unclear";
    add("work_mode", mode === "unclear" && remoteHint ? "remote" : mode);
    const places = [
      ...(facts.places ?? []).filter((p) => COUNTRY_BASES.has(p.basis)).map((p) => p.place),
      ...headerPlaces,
    ];
    const { countries, regions } = placeTags(places);
    if (facts.remoteScope === "worldwide" && facts.scopeQuote) regions.push("Worldwide");
    for (const c of [...countries, ...regions]) add("country", c);
  } else if (boardRemote) {
    add("work_mode", "remote");
  }
  return tags;
}

/** The user's corrections: per kind, the values that replace the derived ones. */
export type TagOverrides = Partial<Record<TagKind, string[]>>;

/** The tags a user sees: each overridden kind replaced by the user's values. */
export function effectiveTags(
  derived: readonly JobTag[],
  overrides: TagOverrides | null,
): JobTag[] {
  if (!overrides) return [...derived];
  const out = derived.filter((t) => overrides[t.kind] === undefined);
  for (const kind of TAG_KINDS) {
    const values = overrides[kind];
    if (!values) continue;
    const list = kind === "level" && values.length === 0 ? ["unspecified"] : values;
    for (const value of list) out.push({ kind, value });
  }
  return out;
}

/** The values a kind may take (for validating the user's corrections and the filter URL). */
export function tagChoices(kind: TagKind): readonly string[] {
  switch (kind) {
    case "level":
      return LEVEL_TAGS;
    case "category":
      return ROLE_FOCUS;
    case "tech":
      return TECH_VOCABULARY;
    case "ai":
      return [AI_TAG];
    case "work_mode":
      return WORK_MODE_TAGS;
    case "country":
      return [...KNOWN_REGIONS, ...KNOWN_COUNTRIES];
  }
}

/** A tag value's display label. */
export function tagLabel(kind: TagKind, value: string): string {
  if (kind === "level") return LEVEL_TAG_LABELS[value as keyof typeof LEVEL_TAG_LABELS] ?? value;
  if (kind === "category") return ROLE_FOCUS_LABELS[value as RoleFocus] ?? value;
  if (kind === "work_mode") {
    return WORK_MODE_TAG_LABELS[value as keyof typeof WORK_MODE_TAG_LABELS] ?? value;
  }
  if (kind === "ai") return "AI-focused";
  return value;
}

/** Overrides with only known kinds and values, deduplicated (user input). */
export function cleanOverrides(input: TagOverrides): TagOverrides {
  const out: TagOverrides = {};
  for (const kind of TAG_KINDS) {
    const values = input[kind];
    if (values === undefined) continue;
    const allowed = tagChoices(kind);
    const kept = [...new Set(values)].filter((v) => allowed.includes(v));
    out[kind] = kind === "work_mode" ? kept.slice(0, 1) : kept;
  }
  return out;
}
