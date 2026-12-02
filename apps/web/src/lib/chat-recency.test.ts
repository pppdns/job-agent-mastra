import { describe, expect, it } from "vitest";
import { isRecentChat, RECENT_CHAT_MS } from "./chat-recency";

describe("isRecentChat", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");

  it("keeps chats active within the last two days", () => {
    expect(isRecentChat(new Date(now - 60_000), now)).toBe(true);
    expect(isRecentChat(new Date(now - RECENT_CHAT_MS + 1), now)).toBe(true);
  });

  it("hides chats last active two days ago or earlier", () => {
    expect(isRecentChat(new Date(now - RECENT_CHAT_MS), now)).toBe(false);
    expect(isRecentChat(new Date("2026-11-01T00:00:00Z"), now)).toBe(false);
  });
});
