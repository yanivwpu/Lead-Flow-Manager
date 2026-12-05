import { buildFollowUpItems, type FollowUpInboxItem } from "@shared/followUpTasks";

/** Run the existing qualification and deduplication before sending list data. */
export function projectFollowUpList(rows: readonly FollowUpInboxItem[]) {
  return buildFollowUpItems(rows).map(task => ({
    ...task,
    avatar: task.avatar.length <= 2048 && !task.avatar.startsWith("data:") ? task.avatar : "",
  }));
}
