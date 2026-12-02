"use client";

import { useChat } from "@ai-sdk/react";
import { researchRequestText } from "@copilot/shared";
import { APICallError, DefaultChatTransport, type UIMessage } from "ai";
import { ArrowUpIcon, PaperclipIcon, SquareIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  type ComponentProps,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { Streamdown } from "streamdown";
import { ApprovalCard } from "@/components/approval-card";
import { AssessmentCard, savedDraft } from "@/components/assessment-card";
import { CompactionLine, isCompactionPart, isHiddenMemoryPart } from "@/components/compaction-line";
import { PageHeader } from "@/components/page-header";
import {
  PdfChip,
  pdfFilePart,
  pdfFileProblem,
  userMessageContent,
} from "@/components/pdf-attachment";
import {
  isRescorePart,
  type RescorePart,
  RescoreProgress,
  RescoreResult,
} from "@/components/rescore-trace";
import {
  isProgressPart,
  type ProgressPart,
  ResearchProgress,
  ResearchResult,
} from "@/components/research-trace";
import { TechnicalPanel } from "@/components/technical-panel";
import { RUN_STARTED_EVENT } from "@/components/thread-run-markers";
import { isToolPart, proposedApprovalId, type ToolPart, ToolTrace } from "@/components/tool-trace";
import { AttachmentGroup } from "@/components/ui/attachment";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Message, MessageContent } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import type { ChatRequestBody } from "@/lib/chat-schema";

const transport = new DefaultChatTransport({
  api: "/api/chat",
  // Mastra memory holds the history: send only the chat id and the new message.
  prepareSendMessagesRequest: ({ id, messages }) => ({
    body: { threadId: id, message: messages.at(-1) } as ChatRequestBody,
  }),
});

export function Chat({
  threadId,
  initialMessages,
}: {
  threadId: string;
  initialMessages: UIMessage[];
}) {
  const router = useRouter();
  const { messages, sendMessage, setMessages, status, stop, error, clearError } = useChat({
    id: threadId,
    messages: initialMessages,
    transport,
    // Reconnects to a reply that is still running after a refresh (GET /api/chat/<id>/stream).
    resume: true,
    // Picks up the new chat in the sidebar; the title is generated after the run, so look again.
    onFinish: () => {
      router.refresh();
      setTimeout(() => router.refresh(), 4000);
    },
    // A refused message (an unreadable PDF, 422) never reached the agent: put it back in the
    // composer with the reason on the attachment.
    onError: (failure) => {
      const sent = lastSent.current;
      if (!sent || !APICallError.isInstance(failure) || failure.statusCode !== 422) return;
      setMessages((current) =>
        current.slice(
          0,
          current.findLastIndex((m) => m.role === "user"),
        ),
      );
      setInput(sent.text);
      setAttached(sent.file ? { file: sent.file, error: routeErrorText(failure) } : null);
      clearError();
    },
  });
  const [input, setInput] = useState("");
  const [attached, setAttached] = useState<{ file: File; error?: string } | null>(null);
  const lastSent = useRef<{ text: string; file?: File } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const isEmpty = messages.length === 0;
  const busy = status === "submitted" || status === "streaming";

  // A new (empty) chat focuses the input so you can start typing. An effect, not `autoFocus`:
  // Next keeps visited pages mounted but hidden, and effects re-run when one is shown again.
  useEffect(() => {
    if (isEmpty) inputRef.current?.focus();
  }, [isEmpty]);

  /** Stops the run on the server (research included), then closes the stream. */
  function stopRun() {
    void fetch(`/api/chat/${encodeURIComponent(threadId)}/stop`, { method: "POST" }).finally(stop);
  }

  /** Sends, then tells the sidebar a run is starting so its spinner shows right away. */
  async function send(text: string, file?: File) {
    lastSent.current = { text, file };
    const files = file ? [await pdfFilePart(file)] : undefined;
    void sendMessage({ text, files });
    window.dispatchEvent(new Event(RUN_STARTED_EVENT));
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    const text = input.trim();
    if ((!text && !attached) || attached?.error || busy) return;
    void send(text, attached?.file);
    setInput("");
    setAttached(null);
  }

  function attach(file: File | undefined) {
    if (!file) return;
    setAttached({ file, error: pdfFileProblem(file) });
    inputRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) submit(event);
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader>
        <TechnicalPanel threadId={threadId} />
      </PageHeader>
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        <MessageScrollerProvider autoScroll>
          <MessageScroller className="min-h-0 flex-1">
            <MessageScrollerViewport>
              <MessageScrollerContent className="gap-4 p-4" aria-label="Conversation">
                {isEmpty && (
                  <p className="py-16 text-center text-sm text-muted-foreground">
                    Paste a job listing or ask a question to get started.
                  </p>
                )}
                {messages.map((message) => (
                  <MessageScrollerItem
                    key={message.id}
                    messageId={message.id}
                    scrollAnchor={message.role === "user"}
                  >
                    <ChatMessage
                      message={message}
                      streaming={status === "streaming" && message.id === messages.at(-1)?.id}
                      threadId={threadId}
                      onResearch={busy ? undefined : (job) => send(researchRequestText(job))}
                    />
                  </MessageScrollerItem>
                ))}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton />
          </MessageScroller>
        </MessageScrollerProvider>

        {error && (
          <p role="alert" className="px-4 pb-2 text-sm text-destructive">
            {clientErrorText(error)}
          </p>
        )}

        <form onSubmit={submit} className="border-t p-4">
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            aria-label="Attach PDF file"
            onChange={(event) => {
              attach(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <InputGroup>
            {attached && (
              <InputGroupAddon align="block-start">
                <PdfChip
                  name={attached.file.name}
                  size={attached.file.size}
                  error={attached.error}
                  onRemove={() => setAttached(null)}
                />
              </InputGroupAddon>
            )}
            <InputGroupTextarea
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Paste a job listing or URL, or attach a PDF…"
              aria-label="Message"
              rows={2}
              className="max-h-48 min-h-12"
            />
            <InputGroupAddon align="block-end">
              <InputGroupButton
                size="icon-sm"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                aria-label="Attach PDF"
              >
                <PaperclipIcon />
              </InputGroupButton>
              {busy ? (
                <InputGroupButton
                  size="icon-sm"
                  variant="outline"
                  className="ml-auto"
                  onClick={stopRun}
                  aria-label="Stop"
                >
                  <SquareIcon />
                </InputGroupButton>
              ) : (
                <InputGroupButton
                  type="submit"
                  size="icon-sm"
                  variant="default"
                  className="ml-auto"
                  disabled={(!input.trim() && !attached) || Boolean(attached?.error)}
                  aria-label="Send"
                >
                  <ArrowUpIcon />
                </InputGroupButton>
              )}
            </InputGroupAddon>
          </InputGroup>
        </form>
      </div>
    </div>
  );
}

function ChatMessage({
  message,
  streaming,
  threadId,
  onResearch,
}: {
  message: UIMessage;
  streaming: boolean;
  threadId: string;
  /** Unset while a reply runs: the research buttons are disabled then. */
  onResearch?: ComponentProps<typeof AssessmentCard>["onResearch"];
}) {
  if (message.role === "user") {
    const { text, pdfs } = userMessageContent(message);
    return (
      <Message align="end" data-role="user">
        <MessageContent>
          {pdfs.length > 0 && (
            <AttachmentGroup className="justify-end">
              {pdfs.map((pdf, i) => (
                <PdfChip key={pdf.uploadId ?? i} {...pdf} />
              ))}
            </AttachmentGroup>
          )}
          {text && (
            <Bubble align="end">
              <BubbleContent className="whitespace-pre-wrap">{text}</BubbleContent>
            </Bubble>
          )}
        </MessageContent>
      </Message>
    );
  }

  // Consecutive tool parts share one Trace; text parts render as Markdown.
  const blocks: ReactNode[] = [];
  let tools: ToolPart[] = [];
  const flushTools = () => {
    if (tools.length > 0) blocks.push(<ToolTrace key={tools[0]?.toolCallId} parts={tools} />);
    tools = [];
  };
  // Progress events stream as separate data parts; the n-th research run belongs to the
  // n-th research_company call in this message.
  const runs: ProgressPart[][] = [];
  const runIndex = new Map<string, number>();
  for (const part of message.parts) {
    if (!isProgressPart(part)) continue;
    const runId = (part.data as { runId?: string }).runId ?? "";
    if (!runIndex.has(runId)) runIndex.set(runId, runs.push([]) - 1);
    runs[runIndex.get(runId) ?? 0]?.push(part);
  }
  let researchCalls = 0;
  // Same for re-score batches and rescore_jobs calls.
  const batches: RescorePart[][] = [];
  const batchIndex = new Map<string, number>();
  for (const part of message.parts) {
    if (!isRescorePart(part)) continue;
    const runId = (part.data as { runId?: string }).runId ?? "";
    if (!batchIndex.has(runId)) batchIndex.set(runId, batches.push([]) - 1);
    batches[batchIndex.get(runId) ?? 0]?.push(part);
  }
  let rescoreCalls = 0;

  message.parts.forEach((part, index) => {
    const approvalId = isToolPart(part) ? proposedApprovalId(part) : undefined;
    const draft = isToolPart(part) ? savedDraft(part) : undefined;
    if (isProgressPart(part) || isRescorePart(part) || isHiddenMemoryPart(part)) return;
    if (isCompactionPart(part)) {
      flushTools();
      // biome-ignore lint/suspicious/noArrayIndexKey: message parts are append-only
      blocks.push(<CompactionLine key={`om-${index}`} part={part} />);
      return;
    }
    if (isToolPart(part) && part.type === "tool-research_company") {
      flushTools();
      const done = part.state === "output-available" || part.state === "output-error";
      blocks.push(
        <div key={part.toolCallId} className="flex flex-col gap-2">
          <ResearchProgress parts={runs[researchCalls] ?? []} running={!done && streaming} />
          {part.state === "output-available" && <ResearchResult part={part} />}
        </div>,
      );
      researchCalls += 1;
    } else if (isToolPart(part) && part.type === "tool-rescore_jobs") {
      flushTools();
      const done = part.state === "output-available" || part.state === "output-error";
      blocks.push(
        <div key={part.toolCallId} className="flex flex-col gap-2">
          <RescoreProgress parts={batches[rescoreCalls] ?? []} running={!done && streaming} />
          {part.state === "output-available" && <RescoreResult part={part} />}
        </div>,
      );
      rescoreCalls += 1;
    } else if (approvalId) {
      // A pending approval is a prompt, not a trace row.
      flushTools();
      blocks.push(<ApprovalCard key={approvalId} approvalId={approvalId} threadId={threadId} />);
    } else if (draft && isToolPart(part)) {
      // A saved draft is shown as its assessment card, not a trace row.
      flushTools();
      blocks.push(
        <AssessmentCard
          key={part.toolCallId}
          {...draft}
          onResearch={onResearch ?? noop}
          researchDisabled={!onResearch}
        />,
      );
    } else if (isToolPart(part)) {
      tools.push(part);
    } else if (part.type === "text" && part.text) {
      flushTools();
      blocks.push(
        <Streamdown
          // biome-ignore lint/suspicious/noArrayIndexKey: text parts have no id; order is stable
          key={index}
          isAnimating={streaming}
          // No images or raw HTML: a prompt-injected reply must not make the browser fetch URLs.
          disallowedElements={["img"]}
          skipHtml
        >
          {part.text}
        </Streamdown>,
      );
    }
  });
  flushTools();

  return (
    <Message align="start" data-role="assistant">
      <MessageContent className="gap-3">{blocks}</MessageContent>
    </Message>
  );
}

const noop = () => {};

/** The `{ error }` reason our API routes send, or the raw message. */
function routeErrorText(error: Error): string {
  const text = error.message?.trim() ?? "";
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === "object" && "error" in body && typeof body.error === "string") {
      return body.error;
    }
  } catch {}
  return text;
}

/** Server errors arrive already sanitized and short; client-side parse errors can be huge. */
function clientErrorText(error: Error): string {
  const text = routeErrorText(error);
  if (!text || text.length > 300 || text.startsWith("Type validation failed")) {
    return "Something went wrong talking to the agent. Please try again.";
  }
  return text;
}
