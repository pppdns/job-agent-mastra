/** Chats whose last activity is older than this are hidden from the sidebar until "Show older". */
export const RECENT_CHAT_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * Mastra bumps a thread's `updatedAt` on every saved message (and on rename or archive), so it
 * stands for the chat's last activity.
 */
export const isRecentChat = (updatedAt: Date, now: number) =>
  now - updatedAt.getTime() < RECENT_CHAT_MS;
