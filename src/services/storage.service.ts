import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { EntityManager } from 'typeorm';
import { addHours } from 'date-fns';
import {
  CopyObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectsCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';

import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { r2Client, r2Endpoint } from '@config/r2-client';
import { env } from '@config/environment';
import { BadRequestException, NotFoundException } from '@exceptions';
import { logger } from '@config/logger';
import { UploadDto, MessageAttachmentDto } from '@dtos';
import {
  type AttachmentInput,
  PendingUploadRepository,
  MessageAttachmentRepository,
} from '@repositories';

type ProcessAttachmentsParams = {
  userId: string;
  messageId: string;
  attachments: MessageAttachmentDto[];
  manager?: EntityManager;
};

function avatarFormat(data: Buffer) {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
    return { extension: 'jpg', contentType: 'image/jpeg' };
  }
  if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { extension: 'png', contentType: 'image/png' };
  }
  if (
    data.subarray(0, 4).equals(Buffer.from('RIFF')) &&
    data.subarray(8, 12).equals(Buffer.from('WEBP'))
  ) {
    return { extension: 'webp', contentType: 'image/webp' };
  }
  throw new BadRequestException('INVALID_AVATAR');
}

const bucketUrl = `${r2Endpoint}/${env.R2_BUCKET_NAME}/`;
const avatarUrlTtlSeconds = 7 * 24 * 60 * 60;

function avatarStorageKey(avatarUrl: string | null) {
  if (!avatarUrl?.startsWith(bucketUrl)) return null;

  const key = avatarUrl.slice(bucketUrl.length);
  return /^avatars\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(key) ? key : null;
}

class StorageService {
  async storeAvatar(data: Buffer) {
    const { extension, contentType } = avatarFormat(data);
    const key = `avatars/${randomUUID()}.${extension}`;
    await r2Client.send(
      new PutObjectCommand({
        Bucket: env.R2_BUCKET_NAME,
        Key: key,
        Body: data,
        ContentLength: data.length,
        ContentType: contentType,
        CacheControl: 'private, max-age=3600',
      })
    );
    return `${bucketUrl}${key}`;
  }

  async avatarReadUrl(avatarUrl: string | null) {
    const key = avatarStorageKey(avatarUrl);
    if (!key) return avatarUrl;

    return getSignedUrl(r2Client, new GetObjectCommand({ Bucket: env.R2_BUCKET_NAME, Key: key }), {
      expiresIn: avatarUrlTtlSeconds,
    });
  }

  async removeAvatar(avatarUrl: string | null, { required = false } = {}) {
    const key = avatarStorageKey(avatarUrl);
    if (!key) return;

    try {
      await r2Client.send(new DeleteObjectCommand({ Bucket: env.R2_BUCKET_NAME, Key: key }));
    } catch (error) {
      if (required) throw error;
      logger.warn('Could not delete avatar from R2', { key, error });
    }
  }

  private async createPresignedUrl({ key, contentType }: { key: string; contentType: string }) {
    const command = new PutObjectCommand({
      Bucket: env.R2_BUCKET_NAME,
      Key: key,
      ContentType: contentType,
    });

    const url = await getSignedUrl(r2Client, command, {
      expiresIn: 60 * 10,
    });

    return {
      url,
      key,
    };
  }

  private async objectExists(key: string) {
    try {
      await r2Client.send(
        new HeadObjectCommand({
          Bucket: env.R2_BUCKET_NAME,
          Key: key,
        })
      );

      return true;
    } catch (error: unknown) {
      const statusCode = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata
        ?.httpStatusCode;
      const errorName = (error as { name?: string })?.name;

      if (statusCode === 404 || errorName === 'NotFound') {
        return false;
      }

      throw error;
    }
  }

  private stageUploads(userId: string, files: UploadDto['files']) {
    const expiresAt = addHours(new Date(), 24);
    const uploads = files.map((file) => {
      const storageKey = `users/${userId}/attachments/` + `${crypto.randomUUID()}.bin`;

      return {
        fileName: file.fileName,
        contentType: file.contentType,
        size: file.size,
        userId,
        storageKey,
        expiresAt,
      };
    });

    return PendingUploadRepository.createUploads(uploads);
  }

  async prepareUploads(userId: string, { files }: UploadDto) {
    const presignedUrls = [];
    const pendingUploads = await this.stageUploads(userId, files);

    for (const upload of pendingUploads) {
      const { url, key } = await this.createPresignedUrl({
        key: upload.storageKey,
        contentType: upload.contentType,
      });

      presignedUrls.push({ url, key });
    }

    return { presignedUrls, pendingUploads };
  }

  async prepareForwardedAttachments(userId: string, ids: string[]) {
    const attachments = await MessageAttachmentRepository.findForwardable(userId, ids);
    const byId = new Map(attachments.map((attachment) => [attachment.id, attachment]));
    const sources = ids.map((id) => {
      const source = byId.get(id);
      if (!source) throw new NotFoundException('ATTACHMENT:NOT_FOUND');
      return source;
    });
    const uploads = await this.stageUploads(
      userId,
      sources.map((source) => ({
        fileName: source.fileName,
        size: Number(source.size),
        contentType: source.contentType,
      }))
    );
    const copies = await Promise.allSettled(
      uploads.map((upload, index) =>
        r2Client.send(
          new CopyObjectCommand({
            Bucket: env.R2_BUCKET_NAME,
            Key: upload.storageKey,
            CopySource: [env.R2_BUCKET_NAME, ...sources[index].storageKey.split('/')]
              .map(encodeURIComponent)
              .join('/'),
          })
        )
      )
    );
    if (copies.some(({ status }) => status === 'rejected')) {
      try {
        await this.deleteFiles(uploads.map(({ storageKey }) => storageKey));
        await Promise.all(uploads.map(({ id }) => PendingUploadRepository.deleteById(id)));
      } catch (error) {
        logger.warn('Could not clean up failed forwarded attachments', { error });
      }
      throw new BadRequestException('ATTACHMENT:FORWARD_UNAVAILABLE');
    }
    return uploads;
  }

  async claimStatusUpload(id: string, userId: string, manager: EntityManager) {
    const upload = await PendingUploadRepository.findByIdAndUser(id, userId, manager);
    if (!upload || upload.expiresAt <= new Date()) {
      throw new BadRequestException('ATTACHMENT:INVALID_UPLOAD');
    }
    if (!/^(image\/(jpeg|png|webp|gif)|video\/(mp4|webm|quicktime))$/.test(upload.contentType)) {
      throw new BadRequestException('STATUS:UNSUPPORTED_MEDIA');
    }
    if (!(await this.objectExists(upload.storageKey))) {
      throw new BadRequestException('ATTACHMENT:UPLOAD_NOT_FOUND');
    }
    await PendingUploadRepository.deleteById(id, manager);
    return upload;
  }

  statusMediaUrl(storageKey: string, expiresAt: Date) {
    const remaining = Math.floor((expiresAt.getTime() - Date.now()) / 1000);
    if (remaining <= 0) throw new NotFoundException('STATUS:NOT_FOUND');
    return getSignedUrl(
      r2Client,
      new GetObjectCommand({
        Bucket: env.R2_BUCKET_NAME,
        Key: storageKey,
      }),
      { expiresIn: Math.min(300, remaining) }
    );
  }

  async processMessageAttachments({
    attachments,
    messageId,
    userId,
    manager,
  }: ProcessAttachmentsParams) {
    if (attachments.length === 0) {
      return;
    }

    const pendingUploadIds: string[] = [];
    const messageAttachments: AttachmentInput[] = [];

    for (const attachment of attachments) {
      const pendingUpload = await PendingUploadRepository.findByIdAndUser(
        attachment.id,
        userId,
        manager
      );

      if (!pendingUpload) {
        throw new BadRequestException('ATTACHMENT:INVALID_UPLOAD');
      }

      if (pendingUpload.expiresAt < new Date()) {
        throw new BadRequestException('ATTACHMENT:UPLOAD_EXPIRED');
      }

      const exists = await this.objectExists(pendingUpload.storageKey);

      if (!exists) {
        throw new BadRequestException('ATTACHMENT:UPLOAD_NOT_FOUND');
      }

      pendingUploadIds.push(pendingUpload.id);

      messageAttachments.push({
        storageKey: pendingUpload.storageKey,
        fileName: pendingUpload.fileName,
        contentType: pendingUpload.contentType,
        size: pendingUpload.size,
        messageId,
      });
    }

    await MessageAttachmentRepository.createAttachments(messageAttachments, manager);

    for (const uploadId of pendingUploadIds) {
      await PendingUploadRepository.deleteById(uploadId, manager);
    }
  }

  async getObjectStream(storageKey: string, abortSignal: AbortSignal, range?: string) {
    const { Body, ContentLength, ContentRange } = await r2Client.send(
      new GetObjectCommand({
        Bucket: env.R2_BUCKET_NAME,
        Key: storageKey,
        ...(range ? { Range: range } : {}),
      }),
      { abortSignal }
    );
    if (!(Body instanceof Readable)) {
      throw new Error('R2 did not return an object stream');
    }
    return { stream: Body, contentLength: ContentLength, contentRange: ContentRange };
  }

  async createDownloadUrl({
    storageKey,
    fileName,
    contentType,
  }: {
    storageKey: string;
    fileName: string;
    contentType: string;
  }) {
    const responseContentType =
      contentType === 'audio/m4a' || contentType === 'audio/x-m4a' ? 'audio/mp4' : contentType;
    const command = new GetObjectCommand({
      Bucket: env.R2_BUCKET_NAME,
      Key: storageKey,
      ResponseContentType: responseContentType,
      ResponseContentDisposition: `attachment; filename="${fileName}"`,
    });

    return getSignedUrl(r2Client, command, {
      expiresIn: 2 * 24 * 60 * 60, // 2 days
    });
  }

  async purgeExpiredUploads() {
    await PendingUploadRepository.withExpiredUploads((keys) => this.deleteFiles(keys));
  }

  async deleteFiles(storageKeys: string[]) {
    const MAX_KEYS_PER_BATCH = 1000;

    if (storageKeys.length === 0) return;

    for (let i = 0; i < storageKeys.length; i += MAX_KEYS_PER_BATCH) {
      const batch = storageKeys.slice(i, i + MAX_KEYS_PER_BATCH);

      const result = await r2Client.send(
        new DeleteObjectsCommand({
          Bucket: env.R2_BUCKET_NAME,
          Delete: {
            Objects: batch.map((key) => ({ Key: key })),
            Quiet: false,
          },
        })
      );
      if (result.Errors?.length) throw new Error('R2 could not delete every object in the batch');
    }
  }
}

export const storageService = new StorageService();
