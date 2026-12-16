"use client";

import {
  AI_TAG,
  type JobTag,
  TAG_KIND_LABELS,
  type TagKind,
  type TagOverrides,
  tagChoices,
  tagLabel,
} from "@copilot/shared";
import { PencilIcon, RotateCcwIcon } from "lucide-react";
import { useOptimistic, useTransition } from "react";
import { setJobTagOverrideAction } from "@/app/actions";
import { FacetPicker } from "@/components/facet-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { saveFailed } from "@/lib/app-update";

// The job page's tag editor: one picker per kind. A change replaces what the listing says for
// that kind (re-reading the listing keeps it); "Use the listing's values" drops the correction.

const PICKERS: { kind: Exclude<TagKind, "ai">; searchable?: boolean; single?: boolean }[] = [
  { kind: "level" },
  { kind: "category", searchable: true },
  { kind: "tech", searchable: true },
  { kind: "work_mode", single: true },
  { kind: "country", searchable: true },
];

/** `null` for a kind: back to the listing's values. */
type Change = { kind: TagKind; values: string[] | null };

export function JobTagsEditor({
  jobId,
  tags,
  overrides,
}: {
  jobId: string;
  tags: readonly JobTag[];
  overrides: TagOverrides | null;
}) {
  const [saving, start] = useTransition();
  const [current, apply] = useOptimistic<TagOverrides, Change>(
    overrides ?? {},
    (state, { kind, values }) => {
      const next = { ...state };
      if (values === null) delete next[kind];
      else next[kind] = values;
      return next;
    },
  );
  const valuesOf = (kind: TagKind) =>
    current[kind] ?? tags.filter((t) => t.kind === kind).map((t) => t.value);
  const save = (change: Change) =>
    start(async () => {
      apply(change);
      try {
        await setJobTagOverrideAction(jobId, change.kind, change.values);
      } catch (error) {
        saveFailed(error);
      }
    });
  const options = (kind: TagKind) =>
    tagChoices(kind)
      // No level picked is "unspecified".
      .filter((value) => !(kind === "level" && value === "unspecified"))
      .map((value) => ({ value, label: tagLabel(kind, value) }));
  const ai = valuesOf("ai").includes(AI_TAG);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" className="text-muted-foreground">
          <PencilIcon />
          Edit tags
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-(--radix-popover-content-available-height) w-80 overflow-y-auto"
        aria-busy={saving}
      >
        <div className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            Your values replace what the listing says, in the chips and the job list filters.
          </p>
          {PICKERS.map(({ kind, searchable, single }) => (
            <TagRow
              key={kind}
              label={TAG_KIND_LABELS[kind]}
              edited={current[kind] !== undefined}
              onReset={() => save({ kind, values: null })}
            >
              <FacetPicker
                label={TAG_KIND_LABELS[kind]}
                options={options(kind)}
                selected={valuesOf(kind).filter((v) => !(kind === "level" && v === "unspecified"))}
                onChange={(values) => save({ kind, values })}
                searchable={searchable}
                single={single}
                showLabel={false}
                className="w-full max-w-none justify-start"
              />
            </TagRow>
          ))}
          <TagRow
            label={TAG_KIND_LABELS.ai}
            edited={current.ai !== undefined}
            onReset={() => save({ kind: "ai", values: null })}
          >
            <Button
              variant={ai ? "secondary" : "outline"}
              size="sm"
              aria-pressed={ai}
              onClick={() => save({ kind: "ai", values: ai ? [] : [AI_TAG] })}
            >
              {ai ? "AI-focused" : "Not AI-focused"}
            </Button>
          </TagRow>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function TagRow({
  label,
  edited,
  onReset,
  children,
}: {
  label: string;
  edited: boolean;
  onReset: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-6 items-center gap-2 text-xs font-medium">
        {label}
        {edited && (
          <>
            <Badge variant="outline" className="font-normal">
              edited
            </Badge>
            <Button
              variant="ghost"
              size="xs"
              className="ml-auto text-muted-foreground"
              onClick={onReset}
            >
              <RotateCcwIcon />
              Use the listing's values
            </Button>
          </>
        )}
      </div>
      {children}
    </div>
  );
}
