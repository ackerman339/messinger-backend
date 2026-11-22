import { AppDataSource } from '@config/database';
import { Status, StatusView } from '@entities';
import { ConflictException, NotFoundException } from '@exceptions';
import { In, IsNull, LessThanOrEqual, MoreThan } from 'typeorm';
import { messageService } from './message.service';
import { storageService } from './storage.service';

const STATUS_LIFETIME_MS = 24 * 60 * 60 * 1000;

function visibleStatuses(viewerId: string) {
  return AppDataSource.getRepository(Status)
    .createQueryBuilder('status')
    .innerJoinAndSelect('status.author', 'author')
    .where('status.expires_at > CURRENT_TIMESTAMP')
    .andWhere(
      `(status.author_id = :viewerId OR (
      EXISTS (SELECT 1 FROM contacts WHERE owner_id = :viewerId AND contact_user_id = status.author_id)
      AND EXISTS (SELECT 1 FROM contacts WHERE owner_id = status.author_id AND contact_user_id = :viewerId)
    ))`,
      { viewerId }
    );
}

class StatusService {
  async list(viewerId: string) {
    const { entities, raw } = await visibleStatuses(viewerId)
      .addSelect(
        `EXISTS (
        SELECT 1 FROM status_views WHERE status_id = status.id AND viewer_id = :viewerId
      )`,
        'seen'
      )
      .addSelect(
        `CASE WHEN status.author_id = :viewerId THEN
        (SELECT COUNT(*) FROM status_views WHERE status_id = status.id)
      ELSE 0 END`,
        'views'
      )
      .orderBy('status.created_at', 'DESC')
      .addOrderBy('status.id', 'DESC')
      .getRawAndEntities<{ seen: boolean; views: string }>();

    return Promise.all(
      entities.map(async (status, index) => ({
        id: status.id,
        authorId: status.authorId,
        username: status.author.username,
        avatarUrl: await storageService.avatarReadUrl(status.author.avatarUrl),
        text: messageService.decipherMessage(status.cipheredContent, status.iv, status.authTag),
        contentType: status.contentType,
        createdAt: status.createdAt,
        expiresAt: status.expiresAt,
        seen: status.authorId === viewerId || raw[index].seen,
        viewCount: status.authorId === viewerId ? Number(raw[index].views) : null,
      }))
    );
  }

  async publish(authorId: string, id: string, text: string, uploadId?: string) {
    return AppDataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `status:${id}`,
      ]);
      const repository = manager.getRepository(Status);
      const existing = await repository.findOneBy({ id });
      if (existing) {
        if (existing.authorId !== authorId) throw new ConflictException('STATUS:ID_IN_USE');
        return { id };
      }
      const upload = uploadId
        ? await storageService.claimStatusUpload(uploadId, authorId, manager)
        : null;
      await repository.insert({
        id,
        authorId,
        ...messageService.cipherMessage(text),
        storageKey: upload?.storageKey ?? null,
        contentType: upload?.contentType ?? null,
        expiresAt: new Date(Date.now() + STATUS_LIFETIME_MS),
      });
      return { id };
    });
  }

  private async requireVisible(viewerId: string, statusId: string) {
    const status = await visibleStatuses(viewerId)
      .andWhere('status.id = :statusId', { statusId })
      .getOne();
    if (!status) throw new NotFoundException('STATUS:NOT_FOUND');
    return status;
  }

  private async requireMedia(viewerId: string, statusId: string) {
    const status = await this.requireVisible(viewerId, statusId);
    if (!status.storageKey || !status.contentType)
      throw new NotFoundException('STATUS:MEDIA_NOT_FOUND');
    return {
      storageKey: status.storageKey,
      contentType: status.contentType,
      expiresAt: status.expiresAt,
    };
  }

  async media(viewerId: string, statusId: string) {
    const { storageKey, expiresAt } = await this.requireMedia(viewerId, statusId);
    return {
      url: await storageService.statusMediaUrl(storageKey, expiresAt),
      contentPath: `/statuses/${statusId}/media/content`,
    };
  }

  async streamMedia(viewerId: string, statusId: string, signal: AbortSignal, range?: string) {
    const { storageKey, contentType } = await this.requireMedia(viewerId, statusId);
    const object = await storageService.getObjectStream(storageKey, signal, range);
    return { ...object, contentType };
  }

  async view(viewerId: string, statusId: string) {
    const status = await this.requireVisible(viewerId, statusId);
    if (status.authorId === viewerId) return;
    await AppDataSource.getRepository(StatusView)
      .createQueryBuilder()
      .insert()
      .values({ statusId, viewerId })
      .orIgnore()
      .execute();
  }

  async viewers(authorId: string, statusId: string) {
    const exists = await AppDataSource.getRepository(Status).existsBy({
      id: statusId,
      authorId,
      expiresAt: MoreThan(new Date()),
    });
    if (!exists) throw new NotFoundException('STATUS:NOT_FOUND');
    const views = await AppDataSource.getRepository(StatusView).find({
      where: { statusId },
      relations: { viewer: true },
      order: { viewedAt: 'DESC', viewerId: 'ASC' },
    });
    return views.map(({ viewerId, viewer, viewedAt }) => ({
      userId: viewerId,
      username: viewer.username,
      viewedAt,
    }));
  }

  async remove(authorId: string, statusId: string) {
    const result = await AppDataSource.getRepository(Status).update(
      { id: statusId, authorId },
      {
        expiresAt: new Date(),
      }
    );
    if (!result.affected) throw new NotFoundException('STATUS:NOT_FOUND');
  }

  async purge() {
    await AppDataSource.transaction(async (manager) => {
      const repository = manager.getRepository(Status);
      const expired = await repository.find({
        where: [{ expiresAt: LessThanOrEqual(new Date()) }, { authorId: IsNull() }],
        select: { id: true, storageKey: true },
        take: 500,
        order: { expiresAt: 'ASC', id: 'ASC' },
        lock: { mode: 'pessimistic_write', onLocked: 'skip_locked' },
      });
      if (!expired.length) return;
      const keys = expired.flatMap(({ storageKey }) => (storageKey ? [storageKey] : []));
      await storageService.deleteFiles(keys);
      await repository.delete({ id: In(expired.map(({ id }) => id)) });
    });
  }
}

export const statusService = new StatusService();
