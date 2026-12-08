import { mapNote, notificationSource, type InboxFeed, type InboxNote } from "@localboard/shared/inbox-model";
import type { NotificationObservation } from "@localboard/shared/notification-activity";

export function groupActivity(
  { source, thread, title, url }: Pick<NotificationObservation, "source" | "thread" | "title" | "url">,
  notes: readonly InboxNote[],
): NotificationObservation[] {
  return notes.map((note) => ({
    source,
    id: note.id,
    thread,
    occurredAt: note.time,
    title,
    actor: note.actor?.name ?? "",
    message: note.message,
    preview: note.preview,
    url: note.link || url,
    kind: note.kind,
  }));
}

export function feedActivity(
  items: InboxFeed["items"],
  groups: readonly { groupId?: string; headNotification?: unknown }[],
  notesByGroup: (id: string) => readonly unknown[],
): NotificationObservation[] {
  const byGroup = new Map(items.map((item) => [item.id, item]));
  return groups.flatMap((group) => {
    const item = group.groupId && byGroup.get(group.groupId);
    const head = mapNote(group.headNotification);
    if (!head || !item) return [];
    const notes = notesByGroup(item.id).flatMap((raw) => {
      const note = mapNote(raw);
      return note && note.id !== head.id ? [note] : [];
    });
    return groupActivity({
      source: notificationSource(item),
      thread: item.id,
      title: item.title,
      url: item.url,
    }, [...notes.reverse(), head]);
  });
}
