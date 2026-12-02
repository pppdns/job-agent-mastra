import { getUploadFile } from "@copilot/db";
import { z } from "zod";
import { appDb } from "@/server/db";

const uploadIdSchema = z.uuid();

// Serves a PDF attached in the chat (behind the login proxy like every /api route). Shown by the
// browser's PDF viewer in a sandbox, never sniffed as another type.
export async function GET(_request: Request, ctx: RouteContext<"/api/uploads/[uploadId]">) {
  const { uploadId } = await ctx.params;
  if (!uploadIdSchema.safeParse(uploadId).success) return new Response(null, { status: 404 });
  const file = await getUploadFile(await appDb(), uploadId);
  if (!file) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(file.data), {
    headers: {
      "content-type": file.mediaType,
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox",
      "cache-control": "private, max-age=31536000, immutable",
    },
  });
}
