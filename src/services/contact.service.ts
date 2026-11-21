import { IsNull } from 'typeorm';
import { ConversationType, UserRole, UserStatus } from '@appTypes';
import { BadRequestException, NotFoundException } from '@exceptions';
import { ContactRepository, ConversationRepository, UserRepository } from '@repositories';
import type { CreateContactDto } from '@dtos/contact.dto';
import type { Contact } from '@entities';
import { storageService } from './storage.service';

async function toContactResult(contact: Contact) {
  return {
    id: contact.id,
    userId: contact.contactUserId,
    name: contact.name,
    username: contact.contactUser.username,
    avatarUrl: await storageService.avatarReadUrl(contact.contactUser.avatarUrl),
  };
}

async function findPrivateParticipant(ownerId: string, conversationId: string) {
  const conversation = await ConversationRepository.findOne({
    where: { id: conversationId, type: ConversationType.PRIVATE },
    relations: { members: true },
  });

  if (!conversation?.members.some((member) => member.userId === ownerId && !member.softDeletedAt)) {
    throw new NotFoundException('PRIVATE_CONVERSATION_NOT_FOUND');
  }

  return conversation.members.find((member) => member.userId !== ownerId)?.userId;
}

export const contactService = {
  async list(ownerId: string) {
    const contacts = await ContactRepository.forOwner(ownerId)
      .orderBy('COALESCE(contact.name, contactUser.username)', 'ASC')
      .addOrderBy('contact.id', 'ASC')
      .getMany();
    return Promise.all(contacts.map(toContactResult));
  },

  async get(ownerId: string, contactId: string) {
    const contact = await ContactRepository.forOwner(ownerId)
      .andWhere('contact.id = :contactId', { contactId })
      .getOne();
    if (!contact) throw new NotFoundException('CONTACT_NOT_FOUND');
    return toContactResult(contact);
  },

  async create(ownerId: string, { userCode, conversationId, name }: CreateContactDto) {
    const participantId = conversationId && (await findPrivateParticipant(ownerId, conversationId));
    if (!userCode && !participantId) throw new NotFoundException('USER_NOT_FOUND');

    const target = await UserRepository.findOne({
      where: {
        ...(userCode ? { userCode } : { id: participantId }),
        role: UserRole.USER,
        status: UserStatus.ACTIVE,
        deletedAt: IsNull(),
      },
      select: { id: true },
    });

    if (!target) throw new NotFoundException('USER_NOT_FOUND');
    if (target.id === ownerId) throw new BadRequestException('CANNOT_ADD_SELF');

    const created = await ContactRepository.add(ownerId, target.id, name ?? null);
    const contact = await ContactRepository.forOwner(ownerId)
      .andWhere('contact.contactUserId = :contactUserId', { contactUserId: target.id })
      .getOne();
    if (!contact) throw new NotFoundException('CONTACT_NOT_FOUND');

    return { created, contact: await toContactResult(contact) };
  },

  async update(ownerId: string, contactId: string, name: string | null) {
    const result = await ContactRepository.update({ id: contactId, ownerId }, { name });
    if (!result.affected) throw new NotFoundException('CONTACT_NOT_FOUND');
    return contactService.get(ownerId, contactId);
  },

  async delete(ownerId: string, contactId: string) {
    const result = await ContactRepository.delete({ id: contactId, ownerId });
    if (!result.affected) throw new NotFoundException('CONTACT_NOT_FOUND');
  },
};
