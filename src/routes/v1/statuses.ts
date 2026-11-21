import { Router } from 'express';
import { z } from 'zod';
import { UserRole } from '@appTypes';
import { authenticate, authorize, validateDTO } from '@middlewares';
import { statusService } from '@services/status.service';

const statusId = z.object({ id: z.uuid() });
const publication = z
  .object({
    id: z.uuid(),
    text: z.string().trim().max(700).default(''),
    uploadId: z.uuid().optional(),
  })
  .refine(({ text, uploadId }) => !!text || !!uploadId);

export const statusRouter = Router();
statusRouter.use(authenticate, authorize(UserRole.USER));

statusRouter.get('/', async (_req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ result: await statusService.list(res.locals.userId!) });
});

statusRouter.post('/', validateDTO(publication), async (_req, res) => {
  const { id, text, uploadId } = res.locals.validatedDto as z.infer<typeof publication>;
  res
    .status(201)
    .json({ result: await statusService.publish(res.locals.userId!, id, text, uploadId) });
});

statusRouter.get('/:id/media', validateDTO(statusId), async (_req, res) => {
  const { id } = res.locals.validatedDto as z.infer<typeof statusId>;
  res.set('Cache-Control', 'private, no-store');
  res.json({ result: await statusService.media(res.locals.userId!, id) });
});

statusRouter.get('/:id/viewers', validateDTO(statusId), async (_req, res) => {
  const { id } = res.locals.validatedDto as z.infer<typeof statusId>;
  res.set('Cache-Control', 'private, no-store');
  res.json({ result: await statusService.viewers(res.locals.userId!, id) });
});

statusRouter.post('/:id/view', validateDTO(statusId), async (_req, res) => {
  const { id } = res.locals.validatedDto as z.infer<typeof statusId>;
  await statusService.view(res.locals.userId!, id);
  res.sendStatus(204);
});

statusRouter.delete('/:id', validateDTO(statusId), async (_req, res) => {
  const { id } = res.locals.validatedDto as z.infer<typeof statusId>;
  await statusService.remove(res.locals.userId!, id);
  res.sendStatus(204);
});
