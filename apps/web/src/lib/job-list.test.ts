import { describe, expect, it } from "vitest";
import {
  ageRangeLabel,
  defaultSort,
  filterCount,
  hasFilters,
  jobListHref,
  parseAgeRange,
  parseJobListParams,
  withoutFilters,
  withParams,
  withTag,
} from "./job-list";

describe("parseJobListParams", () => {
  it("accepts known values and falls back to defaults", () => {
    expect(
      parseJobListParams({
        tab: "applied",
        q: "  data  ",
        sort: "fit",
        min: "75",
        posted: "7-14",
        level: "senior,staff,boss",
        cat: "full_stack",
        tech: "Go,TypeScript",
        mode: "remote",
        country: "Hungary,EMEA",
        ai: "1",
        top: "1",
        page: "3",
      }),
    ).toEqual({
      tab: "applied",
      q: "data",
      sort: "fit",
      minScore: 75,
      posted: { min: 7, max: 14 },
      tags: {
        level: ["senior", "staff"],
        category: ["full_stack"],
        tech: ["Go", "TypeScript"],
        work_mode: ["remote"],
        country: ["Hungary", "EMEA"],
        ai: ["yes"],
      },
      top: true,
      page: 3,
    });
    expect(
      parseJobListParams({
        tab: "nope",
        sort: "x",
        source: "linkedin",
        min: "33",
        posted: "x",
        tech: "Cobol",
        page: "-1",
      }),
    ).toEqual({
      tab: "new",
      q: "",
      sort: "fit",
      minScore: undefined,
      posted: undefined,
      tags: {},
      top: false,
      page: 1,
    });
  });

  it("reads age ranges, open on either side, and older links' single number", () => {
    expect(parseAgeRange("-7")).toEqual({ min: undefined, max: 7 });
    expect(parseAgeRange("28-")).toEqual({ min: 28, max: undefined });
    expect(parseAgeRange("14-7")).toEqual({ min: 7, max: 14 });
    expect(parseAgeRange("30")).toEqual({ min: undefined, max: 30 });
    expect(parseAgeRange("0-")).toBeUndefined();
    expect(parseAgeRange("-")).toBeUndefined();
    expect(ageRangeLabel({ min: 7, max: 14 })).toBe("1–2 weeks ago");
    expect(ageRangeLabel({ min: 3, max: 20 })).toBe("3–20 days ago");
    expect(ageRangeLabel({ max: 3 })).toBe("Last 3 days");
    expect(ageRangeLabel({ min: 40 })).toBe("Over 40 days ago");
  });

  it("opens on New and sorts New and Seen by best fit by default", () => {
    expect(parseJobListParams({}).tab).toBe("new");
    expect(defaultSort("new")).toBe("fit");
    expect(defaultSort("seen")).toBe("fit");
    expect(parseJobListParams({ tab: "active" }).sort).toBe("latest");
    expect(parseJobListParams({ tab: "applied" }).sort).toBe("latest");
  });

  it("round-trips through jobListHref without defaults", () => {
    const params = parseJobListParams({
      tab: "active",
      min: "60",
      posted: "-7",
      tech: "C#,.NET",
      ai: "1",
      page: "2",
    });
    expect(jobListHref(params)).toBe(
      "/jobs?tab=active&min=60&posted=-7&tech=C%23%2C.NET&ai=1&page=2",
    );
    expect(
      parseJobListParams(
        Object.fromEntries(new URL(`http://x${jobListHref(params)}`).searchParams),
      ),
    ).toEqual(params);
    expect(jobListHref(parseJobListParams({}))).toBe("/jobs");
    expect(jobListHref(parseJobListParams({ tab: "new", sort: "fit" }))).toBe("/jobs");
    expect(jobListHref(parseJobListParams({ tab: "seen" }))).toBe("/jobs?tab=seen");
  });

  it("goes back to page 1 and the tab's default sort when the list changes", () => {
    const params = parseJobListParams({ tab: "active", page: "4" });
    expect(withParams(params, { minScore: 90 })).toBe("/jobs?tab=active&min=90");
    expect(withParams(params, { tab: "applied" })).toBe("/jobs?tab=applied");
    expect(hasFilters(params)).toBe(false);
    expect(hasFilters({ ...params, top: true })).toBe(true);
    expect(withParams(params, { top: true })).toBe("/jobs?tab=active&top=1");
    expect(withTag(params, "level", ["staff"])).toBe("/jobs?tab=active&level=staff");
    const filtered = parseJobListParams({ tab: "active", level: "staff", tech: "Go", top: "1" });
    expect(filterCount(filtered)).toBe(3);
    expect(withTag(filtered, "level", [])).toBe("/jobs?tab=active&tech=Go&top=1");
    expect(withoutFilters(filtered)).toBe("/jobs?tab=active");
  });
});
