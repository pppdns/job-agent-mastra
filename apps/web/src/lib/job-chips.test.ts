import { type ListingFacts, preferencesSchema } from "@copilot/shared";
import { describe, expect, it } from "vitest";
import { jobChips } from "./job-chips";

const prefs = preferencesSchema.parse({
  home: { city: "Budapest", country: "Hungary" },
  workMode: {
    remote: "preferred",
    hybrid: [{ place: "Budapest", level: "disliked" }],
    hybridElsewhere: "no",
    onsiteElsewhere: "no",
  },
  salary: { floor: 90_000, high: 145_000, currency: "EUR" },
  languages: [
    { name: "TypeScript", level: "preferred" },
    { name: "PHP", level: "no" },
  ],
  roleFocus: [{ focus: "ml_research", level: "no" }],
  levels: [{ level: "staff", preference: "preferred" }],
  travel: { okUpTo: "quarterly" },
});

const facts = (over: Partial<ListingFacts> = {}): ListingFacts => ({
  workMode: "remote",
  workModeQuote: "Fully remote",
  remoteScope: "restricted",
  scopeQuote: null,
  places: [{ place: "EU", basis: "residence", quote: "anywhere in the EU" }],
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
  ...over,
});

const chips = (
  f: ListingFacts | null,
  eligibility: Parameters<typeof jobChips>[0]["eligibility"],
) => jobChips({ facts: f, eligibility, eligibilityQuote: "anywhere in the EU" }, prefs);

describe("jobChips", () => {
  it("shows labelled fit points: conflicts red, strengths green, weaknesses amber", () => {
    const { secondary } = jobChips(
      {
        facts: facts(),
        eligibility: "open",
        eligibilityQuote: null,
        hardConflicts: 1,
        fitChips: [
          { kind: "conflict", label: "On-site in Munich", quote: null },
          { kind: "strength", label: "Agent platform", quote: "agents" },
          { kind: "weakness", label: "Python only", quote: "Python" },
        ],
      },
      prefs,
    );
    expect(secondary.map((c) => [c.label, c.tone])).toEqual([
      ["On-site in Munich", "destructive"],
      ["Agent platform", "success"],
      ["Python only", "warning"],
    ]);
  });

  it("shows an open remote role green with its place, pay and level", () => {
    const { primary } = chips(
      facts({
        salary: { min: 120_000, max: 150_000, currency: "EUR", period: "year", quote: "€120–150k" },
        levels: [{ level: "staff", quote: "Staff Engineer" }],
      }),
      "open",
    );
    expect(primary.map((c) => [c.label, c.tone, !!c.filled, !!c.dashed])).toEqual([
      ["Remote · EU", "success", false, false],
      ["€120k – 150k", "success", true, false],
      ["Staff", "success", true, false],
    ]);
    expect(primary[0]?.quote).toBe("anywhere in the EU");
  });

  it("marks unsure places dashed, closed ones red, unread facts as unknown", () => {
    expect(chips(facts(), "likely_open").primary[0]).toMatchObject({
      label: "Remote · EU ?",
      dashed: true,
      tone: "success",
    });
    expect(chips(facts({ places: [] }), "unclear").primary[0]).toMatchObject({
      label: "Remote ?",
      tone: "warning",
      dashed: true,
    });
    expect(chips(facts(), "closed").primary[0]).toMatchObject({ tone: "destructive" });
    expect(chips(null, null).primary.map((c) => c.label)).toEqual(["Location ?", "No salary"]);
  });

  it("colors hybrid by the place's level and shows office days", () => {
    const hybrid = facts({
      workMode: "hybrid",
      workModeQuote: "Hybrid",
      places: [{ place: "Budapest, Hungary", basis: "office", quote: "Budapest office" }],
      officeDays: { perWeek: 2, quote: "2 days a week" },
    });
    expect(chips(hybrid, "open").primary[0]).toMatchObject({
      label: "Hybrid · Budapest · 2d/wk",
      tone: "warning",
    });
  });

  it("puts pay under the floor in red, converting currencies roughly", () => {
    const low = facts({
      salary: { min: 50_000, max: 60_000, currency: "USD", period: "year", quote: "$50–60k" },
    });
    expect(chips(low, "open").primary[1]).toMatchObject({
      label: "$50k – 60k",
      tone: "destructive",
    });
    const monthly = facts({
      salary: { min: 6_000, max: 8_000, currency: "EUR", period: "month", quote: "€6–8k/mo" },
    });
    expect(chips(monthly, "open").primary[1]).toMatchObject({
      label: "€6k – 8k/mo",
      tone: "muted",
    });
  });

  it("reads and colors pay from the assessment's text when the facts have none", () => {
    const fromText = (salaryText: string) =>
      jobChips({ facts: null, eligibility: null, eligibilityQuote: null, salaryText }, prefs)
        .primary[1];
    expect(fromText("14,000,000 - 24,000,000 HUF")).toMatchObject({
      label: "HUF 14M – 24M",
      tone: "destructive",
      dashed: true,
    });
    expect(fromText("€12,500 – €15,000 / month + equity")).toMatchObject({
      label: "€12.5k – 15k/mo",
      tone: "success",
      filled: true,
      dashed: false,
    });
    expect(fromText("Competitive, with bonus")).toMatchObject({ tone: "muted", dashed: true });
    expect(chips(null, null).primary[1]).toMatchObject({ label: "No salary", dashed: true });
  });

  it("colors languages, focus and travel by preference, deal-breakers first", () => {
    const { secondary } = chips(
      facts({
        languages: [
          { name: "TypeScript", required: true, quote: "TypeScript" },
          { name: "PHP", required: true, quote: "PHP" },
          { name: "Go", required: false, quote: "Go is a plus" },
        ],
        roleFocus: [{ focus: "ml_research", quote: "train models" }],
        travel: { frequency: "frequent", quote: "travel to client sites" },
      }),
      "open",
    );
    expect(secondary.map((c) => [c.label, c.tone])).toEqual([
      ["ML research / training", "destructive"],
      ["PHP", "destructive"],
      ["Travel: frequent travel", "destructive"],
      ["TypeScript", "success"],
    ]);
  });

  it("reads level, category, tech and AI from tags, with the user's corrections", () => {
    const job = {
      facts: facts({
        levels: [{ level: "senior", quote: "Senior" }],
        languages: [{ name: "Golang", required: true, quote: "Golang" }],
        aiFocus: { quote: "build LLM agents" },
      }),
      eligibility: "open" as const,
      eligibilityQuote: null,
      tags: [
        { kind: "level", value: "staff" },
        { kind: "level", value: "senior" },
        { kind: "category", value: "backend" },
        { kind: "tech", value: "Go" },
        { kind: "ai", value: "yes" },
        { kind: "work_mode", value: "hybrid" },
        { kind: "country", value: "Austria" },
      ] as const,
      tagOverrides: { level: ["staff", "senior"], work_mode: ["hybrid"], country: ["Austria"] },
    };
    const { primary, secondary } = jobChips({ ...job, tags: [...job.tags] }, prefs);
    expect(primary.map((c) => [c.label, c.hint])).toEqual([
      ["Hybrid · Austria", "Set by you."],
      ["No salary", "The listing states no pay."],
      ["Staff", "Set by you."],
      ["Senior", "Set by you."],
    ]);
    expect(secondary.find((c) => c.label === "Go")?.quote).toBe("Golang");
    expect(secondary.find((c) => c.key === "ai")?.quote).toBe("build LLM agents");
    expect(secondary.some((c) => c.label === "Backend")).toBe(true);
  });

  it("shows each tech once, and required languages the tags can't hold", () => {
    const { secondary } = jobChips(
      {
        facts: facts({
          languages: [
            { name: "TypeScript", required: false, quote: "TypeScript is a plus" },
            { name: "COBOL", required: true, quote: "COBOL" },
            { name: "Rust", required: true, quote: "Rust" },
          ],
        }),
        eligibility: "open",
        eligibilityQuote: null,
        // The title made TypeScript a tag; the user's tech edit left Rust out.
        tags: [
          { kind: "level", value: "senior" },
          { kind: "tech", value: "TypeScript" },
        ],
        tagOverrides: { tech: ["TypeScript"] },
      },
      prefs,
    );
    const labels = secondary.map((c) => c.label);
    expect(labels.filter((l) => l.startsWith("TypeScript"))).toEqual(["TypeScript"]);
    expect(labels).toContain("COBOL");
    expect(labels).not.toContain("Rust");
    expect(new Set(secondary.map((c) => c.key)).size).toBe(secondary.length);
  });
});
