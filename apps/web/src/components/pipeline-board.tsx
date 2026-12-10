"use client";

import { cn } from "cn";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { BOARD_COLUMNS } from "@/components/board-lane";

export type BoardColumn = {
  id: string;
  label: string;
  /** Cards in this status, across lanes. */
  count: number;
  /** Cards that need a follow-up or look stuck. */
  attention: number;
  /** Any of them stuck (red) rather than only due a follow-up (amber). */
  stuck: boolean;
};

/** A column's attention count: amber dot for a follow-up, red once any card looks stuck. */
function AttentionDot({ column, withCount }: { column: BoardColumn; withCount?: boolean }) {
  if (column.attention === 0) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs font-normal",
        column.stuck ? "text-destructive" : "text-warning",
      )}
    >
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", column.stuck ? "bg-destructive" : "bg-warning")}
      />
      {withCount && column.attention}
      <span className="sr-only">
        {withCount ? " need attention" : `, ${column.attention} need attention`}
      </span>
    </span>
  );
}

/**
 * The board: a header per status column, then the lanes (`children`, each laid out on
 * `BOARD_COLUMNS`). Once the board is 64rem wide (container query) the columns share its width;
 * below, one horizontal scroller moves headers and lanes together, snapping per column (the next
 * one peeks in), with chips above that jump to a column and mark the visible one.
 */
export function PipelineBoard({
  columns,
  children,
}: {
  columns: BoardColumn[];
  children: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(columns[0]?.id);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (entry.isIntersecting) setVisible(entry.target.id);
      },
      { root, threshold: 0.6 },
    );
    for (const header of root.querySelectorAll("[data-column]")) observer.observe(header);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="@container flex flex-col gap-3">
      <nav
        aria-label="Board columns"
        className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] @5xl:hidden"
      >
        {columns.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-current={visible === c.id ? "true" : undefined}
            onClick={() => {
              // Scroll only the board: scrollIntoView would also shift the page sideways.
              const root = scroller.current;
              const header = document.getElementById(c.id);
              if (root && header) {
                const offset =
                  header.getBoundingClientRect().left - root.getBoundingClientRect().left;
                root.scrollTo({ left: root.scrollLeft + offset - 16, behavior: "smooth" });
              }
            }}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs whitespace-nowrap transition-colors",
              visible === c.id
                ? "border-foreground/30 bg-foreground/5 font-medium"
                : "text-muted-foreground",
            )}
          >
            {c.label}
            <span className="tabular-nums">{c.count}</span>
            <AttentionDot column={c} />
          </button>
        ))}
      </nav>
      <div
        ref={scroller}
        className="-mx-4 snap-x snap-mandatory scroll-px-4 overflow-x-auto px-4 pb-2 @5xl:mx-0 @5xl:snap-none @5xl:overflow-visible @5xl:px-0"
      >
        <div className="flex w-max flex-col gap-3 @5xl:w-auto">
          <div className={BOARD_COLUMNS}>
            {columns.map((c) => (
              <h2
                key={c.id}
                id={c.id}
                data-column
                className="flex snap-start items-center gap-2 px-3 text-sm font-medium"
              >
                {c.label}
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  {c.count}
                </span>
                <span className="ml-auto">
                  <AttentionDot column={c} withCount />
                </span>
              </h2>
            ))}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
