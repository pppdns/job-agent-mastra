import { chatRequestSchema } from "@/lib/chat-schema";
import { agentFetch } from "@/server/agent";
import { storePdf } from "@/server/attachments";
import { type StoredPdf, toAgentChatBody } from "@/server/chat-body";
import { streamHeaders } from "@/server/stream";
import { setThreadArchived } from "@/server/threads";

// Validates the browser's request, builds the agent body server-side, and streams
// the agent's AI SDK UI message stream back.
export async function POST(request: Request) {
  const parsed = chatRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Invalid chat request." }, { status: 400 });
  }

  // An attached PDF is stored here and reaches the agent as its extracted text only.
  const { threadId, message } = parsed.data;
  const file = message.parts.find((p) => p.type === "file");
  let pdf: StoredPdf | undefined;
  if (file) {
    const stored = await storePdf(file, threadId);
    if (!stored.ok) return Response.json({ error: stored.error }, { status: 422 });
    pdf = stored.pdf;
  }

  // Writing to an archived chat brings it back. Best effort: never block the reply.
  await setThreadArchived(threadId, false).catch((error) =>
    console.error("unarchiving chat failed", error),
  );

  const upstream = await agentFetch("/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(toAgentChatBody(parsed.data, pdf)),
    // Closing the browser stream doesn't stop the durable run; the Stop button does.
    signal: request.signal,
  });

  if (upstream.status === 409) {
    return Response.json({ error: "A reply is still running in this chat." }, { status: 409 });
  }
  if (!upstream.ok || !upstream.body) {
    console.error(`agent /chat failed with ${upstream.status}`);
    return Response.json({ error: "The agent server is unavailable." }, { status: 502 });
  }

  return new Response(upstream.body, { status: upstream.status, headers: streamHeaders(upstream) });
}
