import { listPipelineJobs } from "@copilot/db";
import {
  JOB_STATUS_LABELS,
  needsAction,
  PIPELINE_STATUSES,
  type PipelineStatus,
} from "@copilot/shared";
import { RadarIcon } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import type { BoardCard } from "@/components/board-column-cards";
import { type BoardCell, BoardLane } from "@/components/board-lane";
import { PageHeader } from "@/components/page-header";
import { type BoardColumn, PipelineBoard } from "@/components/pipeline-board";
import { Button } from "@/components/ui/button";
import { ViewToggle } from "@/components/view-toggle";
import { progressAge } from "@/lib/job-age";
import { appDb } from "@/server/db";

export default function JobBoardPage() {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader>
        <h1 className="text-sm font-semibold">Jobs</h1>
        <ViewToggle current="board" />
        <Button asChild size="sm" variant="ghost" className="ml-auto">
          <Link href="/discovery">
            <RadarIcon />
            Discovery
          </Link>
        </Button>
      </PageHeader>
      <div className="mx-auto w-full max-w-7xl flex-1 overflow-y-auto p-4">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading board…</p>}>
          <Board />
        </Suspense>
      </div>
    </div>
  );
}

const EMPTY_HINT: Record<PipelineStatus, string> = {
  shortlisted: "Shortlist jobs from the list to plan your applications.",
  to_apply: "Mark shortlisted jobs you've decided to apply to.",
  applied: "Nothing waiting on a reply.",
  interviewing: "No interviews going on.",
  offer: "No offers yet.",
};

async function Board() {
  await connection(); // libsql is synchronous: keep these reads out of prerendering
  const jobs = await listPipelineJobs(await appDb());
  if (jobs.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Nothing in progress yet. Shortlist jobs in the{" "}
        <Link href="/jobs" className="underline">
          list
        </Link>{" "}
        and they show up here.
      </p>
    );
  }
  const now = new Date();
  const cards = jobs.map((job) => ({ job, age: progressAge(job, now) }));
  const columns: BoardColumn[] = PIPELINE_STATUSES.map((status) => {
    const inColumn = cards.filter((c) => c.job.status === status);
    return {
      id: `column-${status}`,
      label: JOB_STATUS_LABELS[status],
      count: inColumn.length,
      attention: inColumn.filter((c) => c.age?.attention).length,
      stuck: inColumn.some((c) => c.age?.attention === "stuck"),
    };
  });
  // Every job shows once: with an action label in "Needs action", else in the default lane.
  const cellsOf = (inLane: BoardCard[], hints: boolean): BoardCell[] =>
    PIPELINE_STATUSES.map((status) => ({
      status,
      label: JOB_STATUS_LABELS[status],
      cards: inLane.filter((c) => c.job.status === status),
      emptyHint: hints ? EMPTY_HINT[status] : undefined,
    }));
  const actionCards = cards.filter((c) => needsAction(c.job.labels));
  const otherCards = cards.filter((c) => !needsAction(c.job.labels));
  const hasActions = actionCards.length > 0;
  return (
    <PipelineBoard columns={columns}>
      {hasActions && (
        <BoardLane lane="action" title="Needs action" cells={cellsOf(actionCards, false)} />
      )}
      <BoardLane
        lane="other"
        title={hasActions ? "Other jobs" : undefined}
        cells={cellsOf(otherCards, true)}
      />
    </PipelineBoard>
  );
}
