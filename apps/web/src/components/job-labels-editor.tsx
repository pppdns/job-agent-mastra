"use client";

import {
  type JobLabel,
  MAX_JOB_LABELS,
  MAX_LABEL_LENGTH,
  normalizeJobLabels,
  normalizeLabelText,
} from "@copilot/shared";
import { cn } from "cn";
import { type LucideIcon, PlusIcon, StarIcon, XIcon, ZapIcon } from "lucide-react";
import { useId, useOptimistic, useState, useTransition } from "react";
import { setJobLabelsAction } from "@/app/actions";
import { JobLabels } from "@/components/job-labels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { saveFailed } from "@/lib/app-update";

/**
 * A job's labels with optimistic saving: each change is saved at once, and a second change before
 * the refresh lands builds on the first. `saving` stays true until every save has landed.
 */
export function useJobLabels(jobId: string, labels: readonly JobLabel[] | null) {
  const [saving, start] = useTransition();
  const [current, setCurrent] = useOptimistic<JobLabel[]>(labels ? [...labels] : []);
  const save = (next: JobLabel[]) =>
    start(async () => {
      const normalized = normalizeJobLabels(next);
      setCurrent(normalized);
      try {
        await setJobLabelsAction(jobId, normalized);
      } catch (error) {
        // The optimistic labels revert; a deploy also raises the update banner.
        saveFailed(error);
      }
    });
  return [current, save, saving] as const;
}

/** The two flags a label can carry, each with its own toggle. */
const FLAGS = {
  important: { icon: StarIcon, name: "Important", on: "text-destructive hover:text-destructive" },
  action: { icon: ZapIcon, name: "Needs action", on: "text-info hover:text-info" },
} satisfies Record<string, { icon: LucideIcon; name: string; on: string }>;
type Flag = keyof typeof FLAGS;

/**
 * Toggle of one flag on a label (or the one being added): the star marks it important, the
 * lightning bolt marks it as an action.
 */
function FlagToggle({
  flag,
  on,
  onClick,
  label,
}: {
  flag: Flag;
  on: boolean;
  onClick: () => void;
  label: string;
}) {
  const { icon: Icon, on: onClass } = FLAGS[flag];
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-pressed={on}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn("size-7 shrink-0", on && onClass)}
    >
      <Icon className={cn("size-4", on && "fill-current")} />
    </Button>
  );
}

/**
 * A field to add a label (focused on open; Enter adds; the star and lightning bolt beside it mark
 * the new label important / as an action), then the job's labels, each with both toggles and a
 * delete button. A label already on the job (any case) gets the flags picked for it, or a short
 * notice when it has them; a full job gets a notice instead of a silent no-op.
 */
export function LabelsEditor({
  labels,
  onChange,
}: {
  labels: readonly JobLabel[];
  onChange: (labels: JobLabel[]) => void;
}) {
  const [text, setText] = useState("");
  const [important, setImportant] = useState(false);
  const [action, setAction] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeId = useId();
  const full = labels.length >= MAX_JOB_LABELS;
  const add = () => {
    const clean = normalizeLabelText(text);
    if (!clean) return;
    const existing = labels.find((l) => l.text.toLowerCase() === clean.toLowerCase());
    if (existing) {
      // Same label in another case: say so instead of silently merging into it.
      const added = [
        important && !existing.important && "important",
        action && !existing.action && "an action",
      ].filter(Boolean);
      if (added.length === 0) {
        setNotice(`“${existing.text}” is already on this job`);
        return;
      }
      onChange(
        labels.map((l) =>
          l === existing
            ? { ...l, important: l.important || important, action: l.action || action }
            : l,
        ),
      );
      setNotice(`“${existing.text}” is now ${added.join(" and ")}`);
    } else if (full) {
      setNotice(`At most ${MAX_JOB_LABELS} labels: delete one first`);
      return;
    } else {
      onChange([...labels, { text: clean, important, action }]);
      setNotice(null);
    }
    setText("");
    setImportant(false);
    setAction(false);
  };
  const toggle = (label: JobLabel, flag: Flag) =>
    onChange(labels.map((l) => (l.text === label.text ? { ...l, [flag]: !l[flag] } : l)));
  return (
    <div className="flex flex-col gap-2">
      {/* The field stays enabled even when full, so it always takes the focus on open. */}
      <form
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <Input
          aria-label="New label"
          aria-describedby={notice ? noticeId : undefined}
          placeholder="New label"
          value={text}
          maxLength={MAX_LABEL_LENGTH}
          onChange={(event) => {
            setText(event.target.value);
            setNotice(null);
          }}
          className="h-7 text-sm"
        />
        <FlagToggle
          flag="important"
          on={important}
          label={FLAGS.important.name}
          onClick={() => setImportant(!important)}
        />
        <FlagToggle
          flag="action"
          on={action}
          label={FLAGS.action.name}
          onClick={() => setAction(!action)}
        />
        <Button type="submit" size="sm" className="h-7" disabled={!text.trim()}>
          Add
        </Button>
      </form>
      {notice && (
        <p id={noticeId} role="status" className="px-1 text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      {labels.length > 0 && (
        <ul aria-label="Labels on this job" className="flex flex-col gap-0.5">
          {labels.map((label) => (
            <li key={label.text} className="flex items-center gap-1">
              {(["important", "action"] as const).map((flag) => (
                <FlagToggle
                  key={flag}
                  flag={flag}
                  on={label[flag] ?? false}
                  label={`${FLAGS[flag].name}: ${label.text}`}
                  onClick={() => toggle(label, flag)}
                />
              ))}
              <span className="min-w-0 flex-1 truncate text-sm" title={label.text}>
                {label.text}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Delete label ${label.text}`}
                title="Delete"
                className="size-7 shrink-0 text-muted-foreground"
                onClick={() => onChange(labels.filter((l) => l.text !== label.text))}
              >
                <XIcon className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The editor for one job, with its own optimistic state; mounted only while a popover is open. */
export function JobLabelsEditor({
  jobId,
  labels,
}: {
  jobId: string;
  labels: readonly JobLabel[] | null;
}) {
  const [current, save] = useJobLabels(jobId, labels);
  return <LabelsEditor labels={current} onChange={save} />;
}

/** The job page's labels, with a button that opens the editor. */
export function JobLabelsField({
  jobId,
  labels,
  muted,
}: {
  jobId: string;
  labels: readonly JobLabel[] | null;
  muted?: boolean;
}) {
  const [current, save, saving] = useJobLabels(jobId, labels);
  return (
    <fieldset
      aria-label="Labels"
      aria-busy={saving}
      className="flex min-w-0 flex-wrap items-center gap-1"
    >
      <JobLabels labels={current} muted={muted} />
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" className="h-5 gap-1 px-1.5 text-[11px]">
            <PlusIcon className="size-3" />
            {current.length > 0 ? "Labels" : "Add label"}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-2">
          <LabelsEditor labels={current} onChange={save} />
        </PopoverContent>
      </Popover>
    </fieldset>
  );
}
