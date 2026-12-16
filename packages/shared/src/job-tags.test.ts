import { describe, expect, it } from "vitest";
import {
  categoriesFromTitle,
  cleanOverrides,
  effectiveTags,
  jobCategories,
  jobTags,
  levelsFromTitle,
  normalizeTech,
  techFromTitle,
} from "./job-tags";
import type { ListingFacts } from "./listing-facts";
import { placeTags } from "./remote-scope";

// Titles from production listings (2026-12).

describe("levelsFromTitle", () => {
  it.each([
    ["Founding Software Engineer (Senior/Staff) (up to £250k)", ["senior", "staff", "founding"]],
    ["Senior Staff Engineer", ["staff"]],
    ["Senior Principal Software Engineer - AI", ["principal"]],
    ["Senior/Lead Software Developer – Agentic Orchestrator", ["senior", "lead"]],
    ["Sr. Backend Engineer", ["senior"]],
    ["AI Engineering Lead", ["lead"]],
    ["Head of AI", ["head"]],
    ["Mid/Senior Python Developer", ["mid", "senior"]],
    ["Member of Technical Staff", []],
    ["Forward Deployed Engineer", []],
  ] as const)("%s", (title, levels) => {
    expect(levelsFromTitle(title)).toEqual(levels);
  });
});

describe("categoriesFromTitle / jobCategories", () => {
  it.each([
    ["Forward Deployed Engineer – Agentic AI", ["applied_ai", "forward_deployed"]],
    [
      "FDE AI/ Solutions Architect (AI, Python/Data)",
      ["applied_ai", "forward_deployed", "customer_facing"],
    ],
    ["Full-Stack Developer (Python)", ["full_stack"]],
    ["AI Platform Engineer (EU/UK Based - Remote)", ["applied_ai", "infra_platform"]],
    ["AI Research Engineer", ["ml_research"]],
    ["Senior AI / Platform Architect", ["applied_ai", "infra_platform", "architect"]],
    ["Engineering Manager, Payments", ["people_management"]],
    ["Senior Product Manager", []],
    ["Site Reliability Engineer", ["sre"]],
    ["Software Engineer, Infrastructure", ["infra_platform"]],
  ] as const)("%s", (title, categories) => {
    expect(categoriesFromTitle(title)).toEqual(categories);
  });

  it("falls back to generalist only for a plain engineering title", () => {
    expect(jobCategories("Senior Software Engineer", [])).toEqual(["generalist"]);
    expect(jobCategories("Founding Engineer", [])).toEqual(["generalist"]);
    expect(jobCategories("Staff Product Engineer", ["full_stack"])).toEqual(["full_stack"]);
    expect(jobCategories("Senior AI Engineer", ["backend", "generalist"])).toEqual([
      "applied_ai",
      "backend",
    ]);
    expect(jobCategories("Senior Product Manager", [])).toEqual([]);
  });
});

describe("normalizeTech / techFromTitle", () => {
  it.each([
    ["Golang", ["Go"]],
    ["JavaScript/TypeScript", ["JavaScript", "TypeScript"]],
    [".NET (C#)", [".NET", "C#"]],
    ["C#/.NET", ["C#", ".NET"]],
    ["Node.js / TypeScript", ["Node.js", "TypeScript"]],
    ["NodeJS", ["Node.js"]],
    ["React.js/TypeScript", ["React", "TypeScript"]],
    ["SQL/PostgreSQL", ["SQL", "PostgreSQL"]],
    ["English", []],
    ["CI/CD", []],
  ] as const)("%s", (name, tech) => {
    expect(normalizeTech(name)).toEqual(tech);
  });

  it("reads technologies from a title, careful with ambiguous names", () => {
    expect(techFromTitle("Full-Stack Developer (Python)")).toEqual(["Python"]);
    expect(techFromTitle("Senior Go Engineer")).toEqual(["Go"]);
    expect(techFromTitle("Go-to-market Engineer")).toEqual([]);
    expect(techFromTitle("Senior AI/ML Engineer (GenAI, AWS)")).toEqual(["AWS"]);
  });
});

describe("placeTags", () => {
  it("names countries, cities' countries and regions", () => {
    expect(placeTags(["Budapest, Hungary", "Remote (US)", "EMEA"])).toEqual({
      countries: ["Hungary", "United States"],
      regions: ["EMEA"],
    });
    expect(placeTags(["Austin, TX"])).toEqual({ countries: ["United States"], regions: [] });
    expect(placeTags(["Bosnia and Herzegovina"]).countries).toEqual(["Bosnia and Herzegovina"]);
  });

  it("collapses a long country list into its smallest region", () => {
    const eu = ["Germany", "France", "Spain", "Poland", "Hungary", "Portugal"];
    expect(placeTags(eu)).toEqual({ countries: [], regions: ["EU"] });
    expect(placeTags([...eu, "United States"])).toEqual({
      countries: [],
      regions: ["Europe", "North America"],
    });
  });
});

const FACTS: ListingFacts = {
  workMode: "unclear",
  workModeQuote: null,
  remoteScope: "unspecified",
  scopeQuote: null,
  places: [],
  signals: [],
  openSignals: [],
  officeDays: null,
  salary: null,
  levels: [],
  languages: [],
  roleFocus: [],
  aiFocus: null,
  travel: null,
  employmentType: null,
  timezone: null,
  recruiter: null,
  headerPlaces: [],
  levelFrom: null,
};

describe("jobTags", () => {
  const values = (tags: { kind: string; value: string }[], kind: string) =>
    tags.filter((t) => t.kind === kind).map((t) => t.value);

  it("derives every kind from title and facts", () => {
    const tags = jobTags({
      title: "Senior Full Stack Engineer",
      facts: {
        ...FACTS,
        workMode: "hybrid",
        places: [{ place: "Budapest, Hungary", basis: "office", quote: "Budapest" }],
        languages: [
          { name: "TypeScript/React", required: true, quote: "x" },
          { name: "Rust", required: false, quote: "x" },
        ],
        aiFocus: { quote: "build LLM agents" },
      },
    });
    expect(values(tags, "level")).toEqual(["senior"]);
    expect(values(tags, "category")).toEqual(["full_stack"]);
    expect(values(tags, "tech")).toEqual(["TypeScript", "React"]);
    expect(values(tags, "ai")).toEqual(["yes"]);
    expect(values(tags, "work_mode")).toEqual(["hybrid"]);
    expect(values(tags, "country")).toEqual(["Hungary"]);
  });

  it("marks a level unspecified, and a remote board settles an unclear work mode", () => {
    const tags = jobTags({ title: "AI Engineer", facts: FACTS, boardRemote: true });
    expect(values(tags, "level")).toEqual(["unspecified"]);
    expect(values(tags, "work_mode")).toEqual(["remote"]);
    expect(values(tags, "ai")).toEqual(["yes"]);
  });

  it("reads the single level of older facts", () => {
    const { levels: _, ...old } = FACTS;
    const tags = jobTags({
      title: "Software Engineer",
      facts: { ...old, level: { level: "staff", quote: "Staff level" } },
    });
    expect(values(tags, "level")).toEqual(["staff"]);
  });
});

describe("effectiveTags / cleanOverrides", () => {
  const derived = jobTags({ title: "Senior Backend Engineer (Go)", facts: FACTS });

  it("replaces only the overridden kinds", () => {
    const tags = effectiveTags(derived, { level: ["staff"], tech: [] });
    expect(tags.filter((t) => t.kind === "level").map((t) => t.value)).toEqual(["staff"]);
    expect(tags.some((t) => t.kind === "tech")).toBe(false);
    expect(tags.filter((t) => t.kind === "category").map((t) => t.value)).toEqual(["backend"]);
    expect(effectiveTags(derived, { level: [] }).find((t) => t.kind === "level")?.value).toBe(
      "unspecified",
    );
  });

  it("keeps only known values", () => {
    expect(
      cleanOverrides({ tech: ["Go", "Go", "Cobol"], work_mode: ["remote", "hybrid"] }),
    ).toEqual({ tech: ["Go"], work_mode: ["remote"] });
  });
});
