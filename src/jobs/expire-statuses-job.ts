import cron from 'node-cron';
import { logger } from '@config/logger';
import { statusService } from '@services/status.service';
import { storageService } from '@services/storage.service';

export const expireStatusesJob = cron.createTask('*/10 * * * *', async () => {
  const results = await Promise.allSettled([
    statusService.purge(),
    storageService.purgeExpiredUploads(),
  ]);
  for (const result of results) {
    if (result.status === 'rejected')
      logger.error('[status-cleanup] Failed to purge expired media', result.reason);
  }
});
