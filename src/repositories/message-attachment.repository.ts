import { AppDataSource } from '@config/database';
import { ConversationMember, MessageAttachment } from '@entities';
import { EntityManager } from 'typeorm';

export type AttachmentInput = Pick<
  MessageAttachment,
  'messageId' | 'storageKey' | 'fileName' | 'contentType' | 'size'
>;

export const MessageAttachmentRepository = AppDataSource.getRepository(MessageAttachment).extend({
  async createAttachments(attachments: AttachmentInput[], manager?: EntityManager) {
    const repository = manager ? manager.getRepository(MessageAttachment) : this;

    if (attachments.length === 0) {
      return;
    }

    await repository.insert(attachments);
  },

  async findForwardable(userId: string, ids: string[]) {
    return this.createQueryBuilder('attachment')
      .innerJoin('attachment.message', 'message')
      .innerJoin(
        ConversationMember,
        'member',
        'member.conversation_id = message.conversation_id AND member.user_id = :userId',
        { userId }
      )
      .where('attachment.id IN (:...ids)', { ids })
      .andWhere('member.soft_deleted_at IS NULL')
      .andWhere(
        '(member.empty_messages_at IS NULL OR message.created_at > member.empty_messages_at)'
      )
      .getMany();
  },

  async findByMessageId(messageId: string, manager?: EntityManager) {
    const repository = manager ? manager.getRepository(MessageAttachment) : this;

    return repository.find({ where: { messageId } });
  },
});
