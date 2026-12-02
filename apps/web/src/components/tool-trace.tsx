import { JOB_STATUS_LABELS, type JobStatus } from "@copilot/shared";
import { ExternalLinkIcon, FileTextIcon } from "lucide-react";
import Link from "next/link";
import { Trace, TraceDescription, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import { toolFailure } from "@/lib/tool-output";

/** A tool part from a UI message (`tool-<name>`), as streamed or reloaded from history. */
export type ToolPart = {
  type: `tool-${string}`;
  toolCallId: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

export const isToolPart = (part: { type: string }): part is ToolPart =>
  part.type.startsWith("tool-");

/** A successful profile proposal renders as an approval prompt instead of a trace row. */
export function proposedApprovalId(part: ToolPart): string | undefined {
  if (part.type !== "tool-propose_profile_change" || part.state !== "output-available") return;
  const output = part.output as { ok?: boolean; approvalId?: string; status?: string } | undefined;
  return output?.ok && output.status !== "approved" ? output.approvalId : undefined;
}

const SOURCE_LABELS: Record<string, string> = {
  linkedin: "the LinkedIn listing",
  ats: "the employer's job posting",
  web: "the web page",
  pasted: "your pasted text",
  pdf: "your attached PDF",
};

type IngestOutput = {
  status?: string;
  jobId?: string;
  reason?: string;
  complete?: boolean;
  source?: { kind?: string; url?: string | null };
  listing?: { title?: string; company?: string };
  job?: { title?: string | null; company?: string | null; status?: JobStatus };
};

/** One trace row per tool call: what ran and, for listings, which source was actually read. */
export function ToolTrace({ parts }: { parts: ToolPart[] }) {
  return (
    <Trace>
      {parts.map((part) => (
        <ToolLine key={part.toolCallId} part={part} />
      ))}
    </Trace>
  );
}

function ToolLine({ part }: { part: ToolPart }) {
  const name = part.type.slice("tool-".length);
  const running: Record<string, string> = {
    ingest_listing: "Reading the listing",
    save_job_draft: "Saving the assessment",
    propose_profile_change: "Preparing a profile change",
    find_saved_jobs: "Searching saved jobs",
    get_job: "Loading a saved job",
    set_job_status: "Updating the job status",
    updateWorkingMemory: "Noting this for this chat",
    research_company: "Researching",
  };
  if (part.state === "output-error") {
    return <Line status="error" title={`Failed to run ${name}`} description={part.errorText} />;
  }
  if (part.state !== "output-available") {
    return <Line status="running" title={running[name] ?? `Running ${name}`} />;
  }
  const failure = toolFailure(part.output);
  if (failure !== undefined) {
    const failed: Record<string, string> = {
      save_job_draft: "Assessment not saved",
      propose_profile_change: "Profile change not proposed",
      set_job_status: "Status not changed",
      get_job: "Couldn't load the saved job",
    };
    return (
      <Line status="error" title={failed[name] ?? `Failed to run ${name}`} description={failure} />
    );
  }
  if (name === "save_job_draft") {
    const output = (part.output ?? {}) as { version?: number };
    return <Line title={`Saved assessment v${output.version}`} />;
  }
  if (name === "propose_job_snapshot") {
    // Older chats: snapshots no longer exist, every saved assessment is current.
    return <Line title="Proposed a snapshot" description="no longer needed" />;
  }
  if (name === "propose_profile_change") {
    // A successful proposal renders as an approval card (proposedApprovalId), not here.
    return <Line title="Proposed a profile change" />;
  }
  if (name === "updateWorkingMemory") {
    return <Line title="Noted for this chat only" description="not added to your profile" />;
  }
  if (name === "find_saved_jobs") {
    const output = (part.output ?? {}) as { matches?: unknown[] };
    return (
      <Line title={`Searched saved jobs`} description={`${output.matches?.length ?? 0} found`} />
    );
  }
  if (name === "get_job") {
    const output = (part.output ?? {}) as {
      job?: { title?: string; company?: string };
      profileStale?: boolean;
    };
    const what = [output.job?.title, output.job?.company].filter(Boolean).join(" · ");
    return (
      <Line
        title="Loaded saved job"
        description={`${what}${output.profileStale ? " · assessed with an older profile" : ""}`}
      />
    );
  }
  if (name === "set_job_status") {
    const output = (part.output ?? {}) as {
      title?: string;
      company?: string;
      status?: JobStatus;
      archived?: boolean;
    };
    const what = [output.title, output.company].filter(Boolean).join(" · ");
    const label = output.status ? JOB_STATUS_LABELS[output.status] : "updated";
    return (
      <Line
        title={`Marked ${label.toLowerCase()}${output.archived ? " · archived" : ""}`}
        description={what || undefined}
      />
    );
  }
  if (name !== "ingest_listing") return <Line title={`Ran ${name}`} />;

  const output = (part.output ?? {}) as IngestOutput;
  if (output.status === "saved") {
    const what = [output.listing?.title, output.listing?.company].filter(Boolean).join(" · ");
    const source = SOURCE_LABELS[output.source?.kind ?? ""] ?? "the listing";
    return (
      <Line
        title={`Read ${source}${output.complete === false ? " (may be incomplete)" : ""}`}
        description={what || output.source?.url || undefined}
        href={output.jobId && `/jobs/${output.jobId}`}
      />
    );
  }
  if (output.status === "already_saved") {
    const what = [output.job?.title, output.job?.company].filter(Boolean).join(" · ");
    const status = output.job?.status ? JOB_STATUS_LABELS[output.job.status] : undefined;
    return (
      <Line
        title="Already saved, not read again"
        description={[what, status].filter(Boolean).join(" · ") || undefined}
        href={output.jobId && `/jobs/${output.jobId}`}
      />
    );
  }
  return (
    <Line
      status={output.status === "blocked" ? "error" : undefined}
      title={
        output.status === "blocked" ? "Didn't open the link" : "Couldn't read the full listing"
      }
      description={output.reason}
    />
  );
}

function Line({
  title,
  description,
  status,
  href,
}: {
  title: string;
  description?: string;
  status?: "running" | "error";
  /** Link to the saved job's page, shown after the description. */
  href?: string;
}) {
  return (
    <TraceLine status={status}>
      <TraceIcon>
        <FileTextIcon />
      </TraceIcon>
      <TraceTitle>{title}</TraceTitle>
      {description && <TraceDescription>{description}</TraceDescription>}
      {href && (
        <Link
          href={href}
          className="inline-flex shrink-0 items-center gap-1 text-xs underline-offset-4 hover:text-foreground hover:underline"
        >
          Open job <ExternalLinkIcon className="size-3" />
        </Link>
      )}
    </TraceLine>
  );
}
