import { pipeline } from 'node:stream/promises';
import { Request, Response } from 'express';
import { UploadDto, DownloadDto, ForwardAttachmentsDto } from '@dtos';
import { BadRequestException } from '@exceptions';
import { storageService } from '@services/storage.service';
import { MessageAttachmentRepository } from '@repositories';

export async function processUpload(_req: Request, res: Response) {
  const dto = res.locals.validatedDto as UploadDto;
  const userId = res.locals.userId!;

  const { presignedUrls, pendingUploads } = await storageService.prepareUploads(userId, {
    files: dto.files,
  });

  res.status(201).json({
    message: 'Upload URL created',
    result: {
      presignedUrls,
      pendingUploads,
    },
  });
}

export async function prepareForwardedAttachments(_req: Request, res: Response) {
  const { attachmentIds } = res.locals.validatedDto as ForwardAttachmentsDto;
  const uploads = await storageService.prepareForwardedAttachments(
    res.locals.userId!,
    attachmentIds
  );
  res.json({
    result: uploads.map(({ id, fileName, contentType, storageKey, size }) => ({
      id,
      fileName,
      contentType,
      storageKey,
      size: Number(size),
    })),
  });
}

export async function downloadAttachment(_req: Request, res: Response) {
  const dto = res.locals.validatedDto as DownloadDto;

  const attachment = await MessageAttachmentRepository.findOne({ where: { id: dto.attachmentId } });

  if (!attachment) {
    return res.status(404).json({
      message: 'Attachment not found',
    });
  }

  if (dto.format === 'audio-bytes') {
    if (!attachment.contentType.startsWith('audio/')) {
      throw new BadRequestException('AUDIO_ATTACHMENT_REQUIRED');
    }

    const controller = new AbortController();
    const abortOnClose = () => {
      if (!res.writableFinished) controller.abort();
    };
    res.once('close', abortOnClose);
    try {
      const { stream, contentLength } = await storageService.getObjectStream(
        attachment.storageKey,
        controller.signal
      );
      res.type('application/octet-stream');
      res.setHeader('Cache-Control', 'private, no-store');
      if (contentLength !== undefined) res.setHeader('Content-Length', contentLength);
      await pipeline(stream, res, { signal: controller.signal });
    } catch (error) {
      if (!controller.signal.aborted && !res.destroyed) throw error;
    } finally {
      res.off('close', abortOnClose);
    }
    return;
  }

  const url = await storageService.createDownloadUrl({
    storageKey: attachment.storageKey,
    fileName: attachment.fileName,
    contentType: attachment.contentType,
  });

  return res.status(200).json({
    result: {
      url,
    },
  });
}
