import { ConversationType } from '@appTypes';
import type { Conversation } from '@entities';
import { storageService } from './storage.service';

export function serializeConversationMembers({
  type,
  members,
}: Pick<Conversation, 'type' | 'members'>) {
  return Promise.all(
    members.map(async ({ user, userId, unreadCount, role, softDeletedAt }) => ({
      userId,
      username: user?.username ?? null,
      lastSeenAt: user?.lastSeenAt ?? null,
      unreadCount,
      role,
      softDeletedAt,
      ...(type === ConversationType.PRIVATE && {
        avatarUrl: await storageService.avatarReadUrl(user?.avatarUrl ?? null),
      }),
    }))
  );
}
