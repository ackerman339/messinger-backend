import { AppDataSource } from '@config/database';
import { Contact } from '@entities';

export const ContactRepository = AppDataSource.getRepository(Contact).extend({
  forOwner(ownerId: string) {
    return this.createQueryBuilder('contact')
      .innerJoin('contact.contactUser', 'contactUser')
      .addSelect(['contactUser.id', 'contactUser.username', 'contactUser.avatarUrl'])
      .where('contact.ownerId = :ownerId', { ownerId });
  },

  async add(ownerId: string, contactUserId: string, name: string | null) {
    const result = await this.createQueryBuilder()
      .insert()
      .into(Contact)
      .values({ ownerId, contactUserId, name })
      .orIgnore()
      .returning('id')
      .execute();

    return result.raw.length > 0;
  },
});
