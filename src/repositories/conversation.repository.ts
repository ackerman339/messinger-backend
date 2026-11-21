import { EntityManager } from 'typeorm';
import { AppDataSource } from '@config/database';
import { ListConversationsDto } from '@dtos';
import { Conversation } from '@entities';
import { ConversationType } from '@appTypes';

export const ConversationRepository = AppDataSource.getRepository(Conversation).extend({
  async saveConversation(conversation: Conversation, manager?: EntityManager) {
    const repository = manager ? manager.getRepository(Conversation) : this;
    return repository.save(conversation);
  },

  async findById(id: string, manager?: EntityManager) {
    const repository = manager ? manager.getRepository(Conversation) : this;
    return repository.findOne({ where: { id }, relations: { members: true } });
  },

  async findByPrivateKey(privateKey: string) {
    return this.findOne({
      where: {
        privateKey,
      },
      relations: {
        members: {
          user: true,
        },
      },
    });
  },

  async getConversationMembers(id: string) {
    const conversation = await this.findOne({ where: { id }, relations: { members: true } });

    if (!conversation) {
      return [];
    }

    return conversation.members;
  },

  async deleteConversation(conversationId: string, manager?: EntityManager) {
    const repository = manager ? manager.getRepository(Conversation) : this;

    await repository.delete({
      id: conversationId,
    });
  },

  async updateLastMessage(conversationId: string, messageId: string, manager?: EntityManager) {
    const repository = manager ? manager.getRepository(Conversation) : this;

    await repository.update(
      { id: conversationId },
      {
        lastMessageId: messageId,
      }
    );
  },

  async getConversationList(userId: string, dto: Pick<ListConversationsDto, 'cursor' | 'limit'>) {
    const { cursor, limit } = dto;
    const cursorDate = "date_trunc('milliseconds', conversation.updatedAt)";
    let cursorId: string | undefined;
    let updatedAt: Date | null | undefined;
    if (cursor?.includes('.')) {
      const [timestamp, id] = cursor.split('.');
      cursorId = id;
      updatedAt = new Date(Number(timestamp));
    } else if (cursor) {
      const conversation = await this.findOne({ where: { id: cursor } });
      cursorId = conversation?.id;
      updatedAt = conversation?.updatedAt;
    }

    const idsQuery = this.createQueryBuilder('conversation')
      .select(['conversation.id', 'conversation.updatedAt'])
      .innerJoin(
        'conversation.members',
        'currentMember',
        `
        currentMember.userId = :userId
        AND currentMember.softDeletedAt IS NULL
      `,
        { userId }
      )
      .orderBy(cursorDate, 'DESC', 'NULLS LAST')
      .addOrderBy('conversation.id', 'DESC')
      .limit(limit + 1);

    if (cursorId && updatedAt === null) {
      idsQuery.andWhere('conversation.updatedAt IS NULL').andWhere('conversation.id < :cursorId', {
        cursorId,
      });
    } else if (cursorId && updatedAt) {
      idsQuery.andWhere(
        `(${cursorDate} < :updatedAt
          OR (${cursorDate} = :updatedAt AND conversation.id < :cursorId)
          OR conversation.updatedAt IS NULL)`,
        { cursorId, updatedAt }
      );
    }

    const conversationIds = await idsQuery.getMany();

    if (conversationIds.length === 0) {
      return [];
    }

    const conversations = await this.createQueryBuilder('conversation')
      .select([
        'conversation.id',
        'conversation.name',
        'conversation.type',
        'conversation.createdAt',
        'conversation.updatedAt',
      ])
      .leftJoin(
        'conversation.members',
        'members',
        '(conversation.type = :privateType OR members.softDeletedAt IS NULL)',
        { privateType: ConversationType.PRIVATE }
      )
      .addSelect([
        'members.conversationId',
        'members.userId',
        'members.unreadCount',
        'members.role',
        'members.softDeletedAt',
      ])
      .leftJoin('members.user', 'user')
      .addSelect(['user.id', 'user.username', 'user.lastSeenAt', 'user.avatarUrl'])
      .whereInIds(conversationIds)
      .getMany();

    const rowsById = new Map(conversations.map((row) => [row.id, row]));
    return conversationIds.flatMap(({ id }) => {
      const row = rowsById.get(id);
      return row ? [row] : [];
    });
  },
});
