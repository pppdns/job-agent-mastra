import { describe, expect, it } from "vitest";
import { levelFromTitle } from "./job-tags";
import {
  companyLine,
  decideEligibility,
  type ListingFactsInput,
  listingFactsSchema,
  MAX_TECHNOLOGIES,
  recruiterPost,
  verifyFacts,
} from "./listing-facts";
import type { Home } from "./remote-scope";

const HOME: Home = { city: "Budapest", country: "Hungary" };

const NONE: ListingFactsInput = {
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
};

/** Facts whose every quote is the listing itself, so verification keeps them. */
function decide(listing: string, facts: Partial<ListingFactsInput>) {
  return decideEligibility(verifyFacts({ ...NONE, ...facts }, listing, null), HOME);
}

describe("listingFactsSchema", () => {
  it("takes a long list of allowed countries whole (home may be last)", () => {
    const countries = Array.from({ length: 59 }, (_, i) => `Country ${i + 1}`);
    const listing = `Open to residents of: ${[...countries, "Hungary"].join(", ")}.`;
    const places = [...countries, "Hungary"].map((place) => ({
      place,
      basis: "residence" as const,
      quote: place,
    }));
    const facts = listingFactsSchema.parse({ ...NONE, workMode: "remote", places });
    expect(facts.places).toHaveLength(60);
    expect(
      decide(listing, { workMode: "remote", remoteScope: "restricted", places }),
    ).toMatchObject({
      eligibility: "open",
    });
  });
});

describe("verifyFacts", () => {
  const listing = "Remote within the EU. Pay: EUR 70,000 – 90,000 a year. We use TypeScript.";

  it("drops items whose quote isn't in the listing", () => {
    const facts = verifyFacts(
      {
        ...NONE,
        languages: [
          { name: "TypeScript", required: true, quote: "We use TypeScript" },
          { name: "Rust", required: true, quote: "We love Rust" },
        ],
        remoteScope: "worldwide",
        scopeQuote: "Work from anywhere",
      },
      listing,
      null,
    );
    expect(facts.languages.map((l) => l.name)).toEqual(["TypeScript"]);
    expect(facts.remoteScope).toBe("unspecified");
  });

  it("accepts a long technology list and keeps the first ones", () => {
    const names = [
      "Python",
      "Go",
      "Java",
      "Rust",
      "Swift",
      "Kotlin",
      "Scala",
      "Ruby",
      "PHP",
      "Elixir",
    ];
    const raw = {
      ...NONE,
      languages: names.map((name) => ({ name, required: true, quote: name })),
    };
    expect(listingFactsSchema.safeParse(raw).success).toBe(true);
    const facts = verifyFacts(raw, `We hire in ${names.join(", ")}.`, null);
    expect(facts.languages.map((l) => l.name)).toEqual(names.slice(0, MAX_TECHNOLOGIES));
  });

  it("keeps a salary only when the listing states its figures", () => {
    const salary = (min: number, max: number) =>
      verifyFacts(
        {
          ...NONE,
          salary: { min, max, currency: "EUR", period: "year", quote: "EUR 70,000 – 90,000" },
        },
        listing,
        null,
      ).salary;
    expect(salary(70_000, 90_000)).toMatchObject({ min: 70_000, max: 90_000 });
    expect(salary(70_000, 95_000)).toBeNull();
  });

  it("takes the level from the title first, and reads board header places", () => {
    const facts = verifyFacts(
      { ...NONE, levels: [{ level: "senior", quote: "Pay" }] },
      "Remote: yes (Poland, Hungary)\n\nPay",
      "Senior/Staff Engineer",
    );
    expect(facts.levels).toEqual([
      { level: "senior", quote: "Senior/Staff Engineer" },
      { level: "staff", quote: "Senior/Staff Engineer" },
    ]);
    expect(facts.levelFrom).toBe("title");
    expect(facts.headerPlaces).toEqual(["Poland, Hungary"]);
  });

  it("keeps a recruiter's client name only when the listing states it", () => {
    const post =
      "Our client, Acme Robotics, is hiring. Hiring for one of Europe's top startups, " +
      "who build agents for enterprise workflows and ship them to large customers.";
    const recruiter = (employer: string | null, quote = "Our client") =>
      verifyFacts({ ...NONE, recruiter: { employer, quote } }, post, null).recruiter;
    expect(recruiter("Acme Robotics")).toEqual({ employer: "Acme Robotics", quote: "Our client" });
    expect(recruiter("Tact")).toEqual({ employer: null, quote: "Our client" });
    expect(recruiter(null, "We are a staffing firm")).toBeNull();
    // A long span from the listing isn't a company name.
    expect(recruiter(post.slice(0, 90))?.employer).toBeNull();
  });
});

describe("recruiterPost / companyLine", () => {
  const facts = (employer: string | null) => ({ recruiter: { employer, quote: "Our client" } });

  it("names the agency and the employer when stated", () => {
    expect(recruiterPost("Tact", facts(null))).toEqual({ recruiter: "Tact", employer: null });
    expect(companyLine("Tact", facts(null))).toBe("Tact (recruiter)");
    expect(companyLine("Tact", facts("Acme"))).toBe("Acme via Tact");
  });

  it("is the company itself for employer posts and older facts", () => {
    expect(companyLine("Acme", { recruiter: null })).toBe("Acme");
    expect(companyLine("Acme", {})).toBe("Acme");
    expect(companyLine("Acme", null)).toBe("Acme");
    expect(recruiterPost("Acme, Inc.", facts("ACME"))).toBeNull();
  });
});

describe("levelFromTitle", () => {
  it.each([
    ["Founding Engineer", "founding"],
    ["Staff / Principal Software Engineer", "principal"],
    ["Head of Engineering", "head"],
    ["Engineering Team Lead", "lead"],
    ["Sr. Backend Engineer", "senior"],
    ["Junior Developer", "junior"],
    ["Member of Technical Staff", null],
    ["Software Engineer", null],
  ] as const)("%s → %s", (title, level) => {
    expect(levelFromTitle(title)).toBe(level);
  });
});

// Cases from real listings in the location-scope eval.
describe("decideEligibility", () => {
  it("opens on a residence region that includes home, even next to other countries", () => {
    const listing = "Remote, from Serbia, Poland, or another Eastern European country.";
    expect(
      decide(listing, {
        workMode: "remote",
        places: [
          { place: "Poland", basis: "residence", quote: listing },
          { place: "another Eastern European country", basis: "residence", quote: listing },
        ],
      }),
    ).toEqual({ eligibility: "open", quote: listing });
  });

  it("closes on a board header that names only other countries", () => {
    expect(decide("Remote: yes (United States)\n\nBuild things.", { workMode: "remote" })).toEqual({
      eligibility: "closed",
      quote: "Remote: yes (United States)",
    });
  });

  it("calls a worldwide statement next to a country restriction unclear", () => {
    const listing = "Remote: yes (United States)\n\nThis role can be executed globally.";
    expect(
      decide(listing, {
        workMode: "remote",
        remoteScope: "worldwide",
        scopeQuote: "This role can be executed globally.",
      }).eligibility,
    ).toBe("unclear");
  });

  it("opens hybrid near Budapest and closes stated office work elsewhere", () => {
    const near = "Hybrid. Location: Törökbálint, Pest, Hungary";
    expect(
      decide(near, {
        workMode: "hybrid",
        workModeQuote: "Hybrid.",
        places: [{ place: "Törökbálint, Pest, Hungary", basis: "office", quote: near }],
      }).eligibility,
    ).toBe("open");
    const far = "On site. Location: Környe, Komárom-Esztergom, Hungary";
    expect(
      decide(far, {
        workMode: "onsite",
        workModeQuote: "On site.",
        places: [{ place: "Környe, Komárom-Esztergom, Hungary", basis: "office", quote: far }],
      }).eligibility,
    ).toBe("closed");
  });

  it("softens office work elsewhere to likely closed when remote work is possible", () => {
    const listing = "Hybrid in Munich. Remote work is also possible.";
    expect(
      decide(listing, {
        workMode: "hybrid",
        workModeQuote: "Hybrid in Munich.",
        places: [{ place: "Munich", basis: "office", quote: "Munich" }],
        openSignals: [{ kind: "remote_option", quote: "Remote work is also possible." }],
      }).eligibility,
    ).toBe("likely_closed");
  });

  it("uses a listed location for a remote role, ahead of benefit hints", () => {
    const listing = "Location: United States / EMEA. Remote: yes. 401k for US employees.";
    expect(
      decide(listing, {
        workMode: "remote",
        places: [{ place: "United States / EMEA", basis: "listed", quote: "United States / EMEA" }],
        signals: [{ kind: "country_benefits", country: "United States", quote: "401k" }],
      }).eligibility,
    ).toBe("open");
  });

  it("is likely closed on work authorization or only foreign hints, unclear with nothing", () => {
    const auth = "Must be authorized to work in the United States.";
    expect(
      decide(auth, {
        workMode: "remote",
        places: [{ place: "United States", basis: "work_authorization", quote: auth }],
      }).eligibility,
    ).toBe("likely_closed");
    expect(decide("Remote. We ship fast.", { workMode: "remote" })).toEqual({
      eligibility: "unclear",
      quote: null,
    });
  });

  it("keeps a flexible remote role with a foreign listed location unclear, not closed", () => {
    const listing = "Location: Italy. Remote-first: work from wherever you're based.";
    expect(
      decide(listing, {
        workMode: "remote",
        places: [{ place: "Italy", basis: "listed", quote: "Location: Italy" }],
        openSignals: [{ kind: "location_flexible", quote: "work from wherever you're based" }],
      }).eligibility,
    ).toBe("unclear");
  });

  it("reads a region from the title and a time-zone range as hours, not places", () => {
    const listing = "Location: Italy. Remote: yes.";
    const facts = verifyFacts(
      { ...NONE, places: [{ place: "Italy", basis: "listed", quote: "Location: Italy" }] },
      listing,
      "Staff Software Engineer, Product Engineering - EU",
    );
    expect(decideEligibility(facts, HOME).eligibility).toBe("likely_open");
    const range = "It can be executed from anywhere between the US East Coast and India.";
    expect(
      decide(range, {
        workMode: "remote",
        places: [{ place: "US East Coast to India", basis: "residence", quote: range }],
      }).eligibility,
    ).not.toMatch(/closed/);
  });
});
