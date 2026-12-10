import type { PipelineStatus } from "@copilot/shared";
import { cn } from "cn";
import { ZapIcon } from "lucide-react";
import { type BoardCard, BoardColumnCards } from "@/components/board-column-cards";

/**
 * The column template every board row shares (headers and both lanes), so lanes stay aligned and
 * scroll together: one snapping column per phone screen below 64rem, five equal columns above.
 */
export const BOARD_COLUMNS =
  "grid grid-cols-[repeat(5,min(85vw,20rem))] items-start gap-3 @5xl:grid-cols-5";

export type BoardLaneId = "action" | "other";

export type BoardCell = {
  status: PipelineStatus;
  label: string;
  cards: BoardCard[];
  /** Shown when the cell has no cards; none leaves an empty slot. */
  emptyHint?: string;
};

/**
 * One horizontal lane of the board: a cell per status column. "Needs action" (jobs with an action
 * label) is a tinted band with its title; the default lane gets a title only when it sits under
 * that band.
 */
export function BoardLane({
  lane,
  title,
  cells,
}: {
  lane: BoardLaneId;
  title?: string;
  cells: BoardCell[];
}) {
  const action = lane === "action";
  const count = cells.reduce((sum, c) => sum + c.cards.length, 0);
  return (
    <section
      aria-label={action ? "Needs action" : "Other jobs"}
      data-lane={lane}
      className={cn(
        "flex flex-col gap-2",
        action && "-mx-2 rounded-2xl bg-info/5 p-2 ring-1 ring-info/25",
      )}
    >
      {title && (
        // Sticky, so the title stays in view while the phone scroller moves sideways.
        <h2
          className={cn(
            "sticky left-4 flex w-fit items-center gap-1.5 px-1 text-xs font-medium",
            action ? "text-info" : "text-muted-foreground",
          )}
        >
          {action && <ZapIcon aria-hidden className="size-3.5 fill-current" />}
          {title}
          <span className="font-normal tabular-nums">{count}</span>
        </h2>
      )}
      <div className={BOARD_COLUMNS}>
        {cells.map((cell) =>
          cell.cards.length === 0 && !cell.emptyHint ? (
            <div key={cell.status} aria-hidden />
          ) : (
            <section
              key={cell.status}
              aria-label={cell.label}
              className="flex min-w-0 flex-col gap-2 rounded-xl bg-muted/50 p-2"
            >
              {cell.cards.length === 0 ? (
                <p className="px-1 py-4 text-xs text-muted-foreground">{cell.emptyHint}</p>
              ) : (
                <BoardColumnCards lane={lane} status={cell.status} cards={cell.cards} />
              )}
            </section>
          ),
        )}
      </div>
    </section>
  );
}
