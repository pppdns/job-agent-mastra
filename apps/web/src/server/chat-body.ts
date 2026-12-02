import { LOCAL_USER_ID, pdfAttachmentBlock } from "@copilot/shared";
import type { ChatRequest } from "@/lib/chat-schema";

/** What the web server stored for an attached PDF: it reaches the agent as text only. */
export type StoredPdf = {
  id: string;
  fileName: string;
  pages: number;
  text: string;
  truncated: boolean;
};

/**
 * The only body shape the web server sends to the agent's /chat route. The message is rebuilt
 * from text parts: the typed text and, for an attached PDF, its extracted text in a block.
 */
export function toAgentChatBody({ threadId, message }: ChatRequest, pdf?: StoredPdf) {
  const typed = message.parts.flatMap((p) => (p.type === "text" && p.text.trim() ? [p.text] : []));
  const parts = typed.map((text) => ({ type: "text" as const, text }));
  if (pdf) {
    const { fileName: name, ...rest } = pdf;
    parts.push({ type: "text", text: pdfAttachmentBlock({ ...rest, name }) });
  }
  return {
    // With memory, Mastra loads earlier messages from storage: send only the new one.
    messages: [{ id: message.id, role: message.role, parts }],
    memory: { thread: threadId, resource: LOCAL_USER_ID },
  };
}
