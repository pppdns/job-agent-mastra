"use client";

import type { TagFacets } from "@copilot/db";
import {
  AI_TAG,
  LEVEL_TAGS,
  ROLE_FOCUS,
  type TagKind,
  tagLabel,
  WORK_MODE_TAGS,
} from "@copilot/shared";
import { cn } from "cn";
import { CalendarIcon, ChevronDownIcon, SparklesIcon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
import { type FacetOption, FacetPicker } from "@/components/facet-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  type AgeRange,
  ageRangeLabel,
  hasFilters,
  type JobListParams,
  MIN_SCORE_OPTIONS,
  POSTED_PRESETS,
  withoutFilters,
  withParams,
  withTag,
} from "@/lib/job-list";

// Filters for /jobs: tag facets (level, category, tech, work mode, country, AI-focused) with
// counts for the current tab and search, posted age (presets or a custom range in days),
// minimum match, unseen only, top only. Each change navigates to the filtered list (URL state,
// first page).

const selectClass =
  "h-7 rounded-md border bg-background px-2 text-[0.8rem] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

/** Fixed display orders; other kinds list the most common values first. */
const ORDER: Partial<Record<TagKind, readonly string[]>> = {
  level: LEVEL_TAGS,
  category: ROLE_FOCUS,
  work_mode: WORK_MODE_TAGS,
};

/** A kind's options: every value the tab has (with counts), plus any picked one it lacks. */
export function facetOptions(
  kind: TagKind,
  facets: TagFacets,
  selected: readonly string[] = [],
): FacetOption[] {
  const counts = new Map((facets[kind] ?? []).map((f) => [f.value, f.count]));
  const order = ORDER[kind];
  const values = order
    ? order.filter((v) => counts.has(v) || selected.includes(v))
    : [...counts.keys(), ...selected.filter((v) => !counts.has(v))];
  return values.map((value) => ({
    value,
    label: tagLabel(kind, value),
    count: counts.get(value) ?? 0,
  }));
}

const FACETS: { kind: TagKind; label: string; searchable?: boolean }[] = [
  { kind: "level", label: "Level" },
  { kind: "category", label: "Category", searchable: true },
  { kind: "tech", label: "Tech", searchable: true },
  { kind: "work_mode", label: "Work mode" },
  { kind: "country", label: "Country", searchable: true },
];

export function JobFilters({ params, facets }: { params: JobListParams; facets: TagFacets }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const go = (href: string) => startTransition(() => router.replace(href, { scroll: false }));
  const aiOn = params.tags.ai?.includes(AI_TAG) ?? false;
  const aiCount = facets.ai?.find((f) => f.value === AI_TAG)?.count ?? 0;
  return (
    <fieldset
      className="flex flex-wrap items-center gap-1.5 text-sm"
      aria-label="Filters"
      aria-busy={pending}
    >
      {FACETS.map(({ kind, label, searchable }) => {
        const selected = params.tags[kind] ?? [];
        return (
          <FacetPicker
            key={kind}
            label={label}
            searchable={searchable}
            options={facetOptions(kind, facets, selected)}
            selected={selected}
            onChange={(values) => go(withTag(params, kind, values))}
          />
        );
      })}
      <Button
        variant="outline"
        size="sm"
        aria-pressed={aiOn}
        className={cn(!aiOn && "border-dashed text-muted-foreground", aiOn && "bg-muted")}
        onClick={() => go(withTag(params, "ai", aiOn ? [] : [AI_TAG]))}
      >
        <SparklesIcon data-icon="inline-start" />
        AI-focused
        <span className="text-xs text-muted-foreground tabular-nums">{aiCount}</span>
      </Button>
      <PostedFilter
        value={params.posted}
        onChange={(posted) => go(withParams(params, { posted }))}
      />
      <select
        aria-label="Minimum match"
        className={selectClass}
        value={params.minScore ?? ""}
        onChange={(e) =>
          go(withParams(params, { minScore: e.target.value ? Number(e.target.value) : undefined }))
        }
      >
        <option value="">Any match</option>
        {MIN_SCORE_OPTIONS.map((n) => (
          <option key={n} value={n}>
            Match ≥ {n}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-1.5 px-1">
        <input
          type="checkbox"
          checked={params.unseen}
          onChange={(e) => go(withParams(params, { unseen: e.target.checked }))}
          className="size-4 accent-primary"
        />
        Unseen only
      </label>
      <label className="flex items-center gap-1.5 px-1">
        <input
          type="checkbox"
          checked={params.top}
          onChange={(e) => go(withParams(params, { top: e.target.checked }))}
          className="size-4 accent-primary"
        />
        Top only
      </label>
      {hasFilters(params) && (
        <Button variant="ghost" size="sm" onClick={() => go(withoutFilters(params))}>
          <XIcon data-icon="inline-start" />
          Clear filters
        </Button>
      )}
    </fieldset>
  );
}

/** Posted age: quick choices (matching the Age pill's colors) or a custom range in days. */
function PostedFilter({
  value,
  onChange,
}: {
  value: AgeRange | undefined;
  onChange: (range: AgeRange | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const pick = (range: AgeRange | undefined) => {
    setOpen(false);
    onChange(range);
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const day = (name: string) => {
      const n = Number.parseInt(String(data.get(name) ?? ""), 10);
      return Number.isFinite(n) && n >= 0 ? Math.min(n, 3_650) : undefined;
    };
    let min = day("min");
    let max = day("max");
    if (min !== undefined && max !== undefined && min > max) [min, max] = [max, min];
    if (min === 0) min = undefined;
    pick(min === undefined && max === undefined ? undefined : { min, max });
  };
  const current = (range: AgeRange) => value?.min === range.min && value?.max === range.max;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(!value && "border-dashed text-muted-foreground")}
        >
          <CalendarIcon data-icon="inline-start" />
          <span className={cn(value && "text-muted-foreground")}>Posted</span>
          {value && <span className="font-medium text-foreground">{ageRangeLabel(value)}</span>}
          <ChevronDownIcon data-icon="inline-end" className="opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-1" align="start">
        <fieldset aria-label="Posted" className="flex flex-col">
          {[{ label: "Any time", range: undefined }, ...POSTED_PRESETS].map(({ label, range }) => {
            const on = range ? current(range) : !value;
            return (
              <button
                key={label}
                type="button"
                aria-pressed={on}
                onClick={() => pick(range)}
                className={cn(
                  "rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted",
                  on && "bg-muted font-medium",
                )}
              >
                {label}
              </button>
            );
          })}
        </fieldset>
        <form
          onSubmit={submit}
          className="mt-1 flex flex-col gap-1.5 border-t px-2 pt-2 pb-1"
          aria-label="Custom posted range"
        >
          <span className="text-xs text-muted-foreground">Between … days ago</span>
          <div className="flex items-center gap-1.5">
            <Input
              name="min"
              type="number"
              min={0}
              max={3650}
              inputMode="numeric"
              placeholder="0"
              aria-label="At least days ago"
              defaultValue={value?.min ?? ""}
              className="h-7 w-16"
            />
            <span className="text-xs text-muted-foreground">and</span>
            <Input
              name="max"
              type="number"
              min={0}
              max={3650}
              inputMode="numeric"
              placeholder="any"
              aria-label="At most days ago"
              defaultValue={value?.max ?? ""}
              className="h-7 w-16"
            />
            <Button type="submit" size="sm" variant="secondary" className="ml-auto">
              Apply
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
