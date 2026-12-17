import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readListing, repairEncoding, withoutSnapshotHeader } from "./listing-quality";
import { MAX_POSTING_DESCRIPTION_CHARS } from "./posting";

// Synthetic text shaped like what production stores (docs/listing-data-quality.md).
const fixture = (name: string) =>
  readFileSync(resolve(import.meta.dirname, "../../../fixtures/listings", name), "utf8");

const sentence = (i: number) =>
  `You will design and ship service ${i} with the platform team, own its reliability and review the work of others.`;
const duties = Array.from({ length: 12 }, (_, i) => `- ${sentence(i)}`).join("\n");
const requirements = Array.from(
  { length: 8 },
  (_, i) => `- ${i + 3}+ years of experience with distributed systems and TypeScript.`,
).join("\n");
const fullPosting = `## About the role\n\n${duties}\n\n## Requirements\n\n${requirements}`;

const snapshot = (description: string, source = "LinkedIn") =>
  `# Platform Engineer\n\nCompany: Northwind Robotics\nLocation: Budapest\nPosted: 2026-12-01\nSource: ${source}\n\n${description}`;
const board = (description: string, provider = "linkedin") => ({
  kind: "board",
  provider,
  content: snapshot(description),
});
const page = (content: string) => ({ kind: "ats", provider: "firecrawl", content });

describe("readListing: completeness", () => {
  it("counts only the description, not the snapshot header", () => {
    const short = Array.from({ length: 140 }, (_, i) => `word${i}`).join(" ");
    expect(withoutSnapshotHeader(snapshot(short))).toBe(short);
    const read = readListing(board(short));
    expect(read.quality).toEqual({ words: 140, issues: ["stub"] });
    expect(read.complete).toBe(false);
    expect(readListing(board(fullPosting)).complete).toBe(true);
  });

  it("calls a company intro without the role a stub", () => {
    const intro = Array.from(
      { length: 12 },
      () =>
        "Northwind Robotics builds warehouse robots for retailers across Europe and keeps growing every year.",
    ).join(" ");
    expect(readListing(board(intro, "nodesk")).quality.issues).toEqual(["stub"]);
    // Prose with a few lines or a list is a posting, in any language.
    const lines = Array.from({ length: 5 }, () => intro.slice(0, 400)).join("\n\n");
    expect(readListing(board(lines)).quality.issues).toEqual([]);
  });

  it("flags role sections that are only headings", () => {
    const hidden = `${fullPosting.split("## About the role")[0]}Northwind builds robots. ${sentence(1).repeat(12)}\n\n## What you'll do\n\n## What we're looking for\n\n## Hiring process\n\nA short call, then a take-home task.`;
    const read = readListing(page(hidden));
    expect(read.quality.issues).toEqual(["empty-sections"]);
    expect(read.complete).toBe(false);
  });

  it("accepts flattened nested headings", () => {
    const nested = `## What we're looking for\n\n### Must have\n\n### Engineering\n\n${requirements}\n\n## Requirements\n\n## What you'll do\n\n${duties}`;
    expect(readListing(board(nested)).quality.issues).toEqual([]);
  });

  it("marks text cut off when stored or at the posting cap", () => {
    expect(readListing({ ...board(fullPosting), truncated: true }).quality.issues).toEqual([
      "truncated",
    ]);
    const capped = `${fullPosting}\n\n${"x".repeat(MAX_POSTING_DESCRIPTION_CHARS)}`.slice(
      0,
      MAX_POSTING_DESCRIPTION_CHARS,
    );
    expect(readListing(board(capped)).quality.issues).toContain("truncated");
  });
});

describe("readListing: cleaning page reads", () => {
  it("drops cookie banners, navigation, images, links, the application form and the footer", () => {
    const raw = [
      "[Skip to main content](https://jobs.example/1#main)",
      "We use cookies to make this website work.",
      "Accept Cookies",
      "Back to jobs",
      "![Banner](https://jobs.example/banner.png)",
      "# Platform Engineer",
      "Share this job",
      fullPosting,
      "Read more on [our blog](https://northwind.example/blog).",
      "## Apply for this job",
      "indicates a required field",
      "First Name",
      "Resume/CV",
      "Powered by",
      "© 2026 Northwind Robotics. All rights reserved.",
    ].join("\n\n");
    const read = readListing(page(raw));
    expect(read.text.startsWith("# Platform Engineer\n\n## About the role")).toBe(true);
    expect(read.text.endsWith("Read more on our blog.")).toBe(true);
    expect(read.text).not.toMatch(/cookie|Skip to|Back to jobs|banner|https?:|First Name|Powered/i);
    expect(read.quality.issues).toEqual([]);
  });

  it("parses a LinkedIn page like ingest does", () => {
    const read = readListing({
      kind: "linkedin",
      provider: "tavily",
      content: fixture("linkedin-complete.md"),
    });
    expect(read.text).toMatch(/^# .+\n\nCompany: .+\nLocation: /);
    expect(read.text).not.toMatch(/Join or sign in|Similar jobs|linkedin\.com/i);
    expect(read.complete).toBe(true);
  });

  it("splits Workday's run-together labels", () => {
    const read = readListing(
      page(`locationsBudapest, Hungary\n\ntime typeFull time\n\n${fullPosting}`),
    );
    expect(read.text.startsWith("locations: Budapest, Hungary\n\ntime type: Full time")).toBe(true);
  });
});

describe("readListing: board noise and encoding", () => {
  it("removes RemoteOK's anti-bot line", () => {
    const content = `${fullPosting}\n\nPlease mention the word **QUIET** and tag RMTA== when applying to show you read the job post.`;
    expect(readListing(board(content, "remoteok")).text).not.toMatch(/mention the word/);
  });

  it("repairs UTF-8 read as Latin-1, also twice over, and leaves real accents", () => {
    expect(repairEncoding("PokÃ©mon")).toBe("Pokémon");
    expect(repairEncoding("careerâ\u0080\u0094anywhere")).toBe("career—anywhere");
    expect(repairEncoding("MembersÃ¢Â\u0080Â\u0099 skills")).toBe("Members’ skills");
    expect(repairEncoding("dynamic â€œcrewsâ€")).toBe("dynamic “crews”");
    expect(repairEncoding("Tâches · dinâmica · Ärger")).toBe("Tâches · dinâmica · Ärger");
    expect(readListing(board(`${fullPosting}\n\nTeam membersâ€™ growth`)).text).toContain(
      "members’ growth",
    );
  });
});
