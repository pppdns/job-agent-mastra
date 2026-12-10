import { describe, expect, it } from "vitest";
import {
  MAX_JOB_LABELS,
  MAX_LABEL_LENGTH,
  needsAction,
  normalizeJobLabels,
  normalizeLabelText,
} from "./job-labels";

const label = (text: string, important = false) => ({ text, important });

describe("normalizeJobLabels", () => {
  it("trims, collapses whitespace and drops empty labels", () => {
    expect(normalizeJobLabels([label("  visa   ok "), label(""), label("   ")])).toEqual([
      label("visa ok"),
    ]);
  });

  it("puts important labels first, otherwise keeping the order", () => {
    expect(
      normalizeJobLabels([label("a"), label("b", true), label("c"), label("d", true)]),
    ).toEqual([label("b", true), label("d", true), label("a"), label("c")]);
  });

  it("merges duplicates ignoring case, important if any copy was", () => {
    expect(normalizeJobLabels([label("Referral"), label("referral ", true)])).toEqual([
      label("Referral", true),
    ]);
  });

  it("puts actions after important labels, and stores the flag only when set", () => {
    expect(
      normalizeJobLabels([
        label("a"),
        { text: "b", important: false, action: true },
        { text: "c", important: true, action: false },
        { text: "d", important: true, action: true },
      ]),
    ).toEqual([
      label("c", true),
      { text: "d", important: true, action: true },
      { text: "b", important: false, action: true },
      label("a"),
    ]);
  });

  it("merges duplicates as an action if any copy was", () => {
    expect(
      normalizeJobLabels([
        label("Follow up", true),
        { text: "follow up", important: false, action: true },
      ]),
    ).toEqual([{ text: "Follow up", important: true, action: true }]);
  });

  it("caps the length of a label and the number of labels", () => {
    expect(normalizeLabelText("x".repeat(50))).toHaveLength(MAX_LABEL_LENGTH);
    // An emoji straddling the limit stays whole (no lone surrogate).
    expect(normalizeLabelText(`${"x".repeat(31)}🚀🚀`)).toBe(`${"x".repeat(31)}🚀`);
    const many = Array.from({ length: 12 }, (_, i) => label(`label ${i}`));
    expect(normalizeJobLabels(many)).toHaveLength(MAX_JOB_LABELS);
  });
});

describe("needsAction", () => {
  it("is true when any label is an action", () => {
    expect(needsAction(null)).toBe(false);
    expect(needsAction([label("a", true)])).toBe(false);
    expect(needsAction([label("a"), { text: "b", important: false, action: true }])).toBe(true);
  });
});
