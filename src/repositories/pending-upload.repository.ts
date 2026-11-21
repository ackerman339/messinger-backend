import { EntityManager, LessThan } from 'typeorm';
import { AppDataSource } from '@config/database';
import { PendingUpload } from '@entities';

export const PendingUploadRepository = AppDataSource.getRepository(PendingUpload).extend({
  async createUploads(uploads: Partial<PendingUpload>[], manager?: EntityManager) {
    const repository = manager ? manager.getRepository(PendingUpload) : this;

    const newUploads = uploads.map((upload) => {
      const created = repository.create(upload);
      return repository.save(created);
    });

    return Promise.all(newUploads);
  },

  async findByIdAndUser(id: string, userId: string, manager?: EntityManager) {
    const repository = manager ? manager.getRepository(PendingUpload) : this;

    return repository.findOne({
      where: {
        id,
        userId,
      },
      ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
  },

  async deleteById(id: string, manager?: EntityManager) {
    const repository = manager ? manager.getRepository(PendingUpload) : this;

    await repository.delete({
      id,
    });
  },

  async withExpiredUploads(process: (keys: string[]) => Promise<void>) {
    await AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(PendingUpload);
      const expired = await repo.find({
        where: { expiresAt: LessThan(new Date()) },
        order: { expiresAt: 'ASC', id: 'ASC' },
        take: 500,
        lock: { mode: 'pessimistic_write', onLocked: 'skip_locked' },
      });
      if (!expired.length) return;
      await process(expired.map(({ storageKey }) => storageKey));
      await repo.delete(expired.map(({ id }) => id));
    });
  },
});
