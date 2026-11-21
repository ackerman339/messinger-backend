import { raw, Router, type ErrorRequestHandler, type RequestHandler } from 'express';
import { z } from 'zod';
import { UserRole } from '@appTypes';
import { BadRequestException } from '@exceptions';
import { authenticate, authorize, validateDTO } from '@middlewares';
import { userService } from '@services';

const UpdateUsernameSchema = z.object({ username: z.string().trim().min(1).max(100) });
const avatarLimit = 2 * 1024 * 1024;
const avatarTypes = ['image/jpeg', 'image/png', 'image/webp'];
const parseAvatar = raw({ type: avatarTypes, limit: avatarLimit });

const handleUploadError: ErrorRequestHandler = (error, _req, res, next) => {
  if (error.status === 413) {
    res.status(413).json({ error: { message: 'AVATAR_TOO_LARGE' } });
    return;
  }
  next(error);
};

export const profileRouter = Router();

profileRouter.patch(
  '/me',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(UpdateUsernameSchema),
  async (_req, res) => {
    const { username } = res.locals.validatedDto as z.infer<typeof UpdateUsernameSchema>;
    res.json({ result: await userService.updateUsername(res.locals.userId!, username) });
  }
);

const uploadAvatar: RequestHandler = async (req, res) => {
  const data = req.body as unknown;
  req.body = undefined;

  if (!Buffer.isBuffer(data) || !data.length || !req.is(avatarTypes)) {
    throw new BadRequestException('INVALID_AVATAR');
  }

  res.json({ result: await userService.updateAvatar(res.locals.userId!, data) });
};

profileRouter.put(
  '/me/avatar',
  authenticate,
  authorize(UserRole.USER),
  parseAvatar,
  uploadAvatar,
  handleUploadError
);

profileRouter.delete('/me/avatar', authenticate, authorize(UserRole.USER), async (_req, res) => {
  res.json({ result: await userService.removeAvatar(res.locals.userId!) });
});
