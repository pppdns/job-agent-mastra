"use client";

import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChevronRightIcon,
  MoreHorizontalIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type FormEvent, useRef, useState, useTransition } from "react";
import { deleteChat, renameChat, setChatArchived } from "@/app/actions";
import { RunMarkerBadge, useRunMarkers } from "@/components/thread-run-markers";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { saveFailed } from "@/lib/app-update";
import { MAX_TITLE_CHARS } from "@/lib/chat-schema";

/** `recent`: last activity within the last two days (`isRecentChat`, decided on the server). */
export type ThreadListItem = { id: string; title: string; archived: boolean; recent: boolean };

const displayTitle = (title: string) => title.trim() || "New chat";

export function ThreadList({ threads }: { threads: ThreadListItem[] }) {
  const pathname = usePathname();
  const router = useRouter();
  const { setOpenMobile } = useSidebar();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ThreadListItem | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [showOlder, setShowOlder] = useState(false);
  const [pending, startTransition] = useTransition();
  const openThreadId = pathname.startsWith("/c/") ? pathname.slice(3) : null;
  const markerOf = useRunMarkers(
    threads.map((thread) => thread.id),
    openThreadId,
  );

  if (threads.length === 0) {
    return <p className="px-2 text-sm text-muted-foreground">No chats yet.</p>;
  }

  function confirmDelete() {
    const thread = deleting;
    if (!thread) return;
    startTransition(async () => {
      await deleteChat(thread.id);
      setDeleting(null);
      if (pathname === `/c/${thread.id}`) router.push("/");
    });
  }

  const active = threads.filter((thread) => !thread.archived);
  const archived = threads.filter((thread) => thread.archived);
  // Older chats stay hidden unless asked for, except the open one. A run marker doesn't keep a
  // chat listed: a running or just-finished reply saves messages, which already makes it recent,
  // and an unseen-reply dot on an old chat (e.g. one only ever opened on another device) is noise.
  const older = active.filter((thread) => !thread.recent && thread.id !== openThreadId);
  const shown = showOlder ? active : active.filter((thread) => !older.includes(thread));

  function renderItems(items: ThreadListItem[], label: string) {
    return (
      <SidebarMenu aria-label={label}>
        {items.map((thread) => {
          const href = `/c/${thread.id}`;
          const marker = markerOf(thread.id);
          return (
            <SidebarMenuItem key={thread.id}>
              {editingId === thread.id ? (
                <RenameForm
                  thread={thread}
                  onDone={() => setEditingId(null)}
                  onSubmit={(title) =>
                    startTransition(async () => {
                      try {
                        await renameChat(thread.id, title);
                      } catch (error) {
                        // The old title stays; a deploy also raises the update banner.
                        saveFailed(error);
                      }
                      setEditingId(null);
                    })
                  }
                />
              ) : (
                <>
                  <SidebarMenuButton
                    asChild
                    isActive={pathname === href}
                    // Room for the marker next to the always-visible mobile actions button.
                    className={
                      marker
                        ? "group-has-data-[sidebar=menu-action]/menu-item:pr-14 md:group-has-data-[sidebar=menu-action]/menu-item:pr-8"
                        : undefined
                    }
                  >
                    <Link href={href} onClick={() => setOpenMobile(false)}>
                      <span>{displayTitle(thread.title)}</span>
                    </Link>
                  </SidebarMenuButton>
                  {marker && <RunMarkerBadge marker={marker} />}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <SidebarMenuAction showOnHover aria-label={`Chat actions`}>
                        <MoreHorizontalIcon />
                      </SidebarMenuAction>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      side="right"
                      align="start"
                      // Returning focus to the trigger would blur (and close) the rename input.
                      onCloseAutoFocus={(event) => event.preventDefault()}
                    >
                      <DropdownMenuItem onSelect={() => setEditingId(thread.id)}>
                        <PencilIcon />
                        Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          startTransition(() => setChatArchived(thread.id, !thread.archived))
                        }
                      >
                        {thread.archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
                        {thread.archived ? "Unarchive" : "Archive"}
                      </DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(thread)}>
                        <Trash2Icon />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              )}
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    );
  }

  return (
    <>
      {shown.length > 0 ? (
        renderItems(shown, "Chats")
      ) : (
        <p className="px-2 text-sm text-muted-foreground">No chats in the last 2 days.</p>
      )}
      {older.length > 0 && (
        <button
          type="button"
          aria-expanded={showOlder}
          onClick={() => setShowOlder((open) => !open)}
          className="mt-1 px-2 py-1 text-left text-xs text-sidebar-foreground/60 hover:text-sidebar-foreground"
        >
          {showOlder ? "Hide older chats" : `Show older chats (${older.length})`}
        </button>
      )}
      {archived.length > 0 && (
        <div className="mt-4">
          <button
            type="button"
            aria-expanded={showArchived}
            onClick={() => setShowArchived((open) => !open)}
            className="flex w-full items-center gap-1 px-2 py-1 text-xs font-medium text-sidebar-foreground/70 hover:text-sidebar-foreground"
          >
            <ChevronRightIcon
              className={`size-3 transition-transform ${showArchived ? "rotate-90" : ""}`}
            />
            Archived ({archived.length})
          </button>
          {showArchived && renderItems(archived, "Archived chats")}
        </div>
      )}

      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this chat?</AlertDialogTitle>
            <AlertDialogDescription>
              “{displayTitle(deleting?.title ?? "")}” and its messages will be permanently deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                confirmDelete();
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function RenameForm({
  thread,
  onSubmit,
  onDone,
}: {
  thread: ThreadListItem;
  onSubmit: (title: string) => void;
  onDone: () => void;
}) {
  const [title, setTitle] = useState(displayTitle(thread.title));
  // Enter and the following blur must not submit twice.
  const submitted = useRef(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (submitted.current) return;
    submitted.current = true;
    const next = title.trim();
    if (!next || next === thread.title) return onDone();
    onSubmit(next);
  }

  return (
    <form onSubmit={submit}>
      <Input
        autoFocus
        aria-label="Chat title"
        value={title}
        maxLength={MAX_TITLE_CHARS}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={submit}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          submitted.current = true;
          onDone();
        }}
        className="h-8"
      />
    </form>
  );
}
