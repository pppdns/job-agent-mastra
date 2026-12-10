import type { JobLabel } from "@copilot/shared";
import { cn } from "cn";
import { StarIcon, TagIcon, ZapIcon } from "lucide-react";

// The user's own labels: solid fills with square corners, so they stand out above the automatic
// chips (round, tone-colored) and never read as something the model decided. Important ones
// (solid red, star) are the user's top priority and come first; actions (lightning, solid blue
// unless important) are things the user has to do.

/** Classes of one label: solid red when important, blue when an action, else ink; faded when muted. */
function labelClassName(label: JobLabel, muted?: boolean) {
  return cn(
    "inline-flex h-5 max-w-full items-center gap-1 rounded-sm px-1.5 text-[11px] font-semibold whitespace-nowrap",
    label.important
      ? muted
        ? "bg-destructive/50 text-white"
        : "bg-destructive text-white"
      : label.action
        ? muted
          ? "bg-info/50 text-white"
          : "bg-info text-white"
        : muted
          ? "bg-muted-foreground/70 text-background"
          : "bg-foreground text-background",
  );
}

/** Icons of one label: a filled star when important, a lightning bolt when an action, else a tag. */
function LabelIcons({ label }: { label: JobLabel }) {
  if (!label.important && !label.action) {
    return <TagIcon aria-hidden className="size-3 shrink-0" />;
  }
  return (
    <>
      {label.important && <StarIcon aria-hidden className="size-3 shrink-0 fill-current" />}
      {label.action && <ZapIcon aria-hidden className="size-3 shrink-0 fill-current" />}
    </>
  );
}

/** A job's labels on rows, cards and the job page; grey once the job is archived. */
export function JobLabels({
  labels,
  muted,
  className,
}: {
  labels: readonly JobLabel[] | null;
  muted?: boolean;
  className?: string;
}) {
  if (!labels?.length) return null;
  return (
    <ul aria-label="Your labels" className={cn("flex flex-wrap items-center gap-1", className)}>
      {labels.map((label) => (
        <li
          key={label.text}
          title={label.text}
          data-important={label.important || undefined}
          data-action={label.action || undefined}
          className={labelClassName(label, muted)}
        >
          <LabelIcons label={label} />
          <span className="truncate">{label.text}</span>
          {label.important && <span className="sr-only"> (important)</span>}
          {label.action && <span className="sr-only"> (action)</span>}
        </li>
      ))}
    </ul>
  );
}
