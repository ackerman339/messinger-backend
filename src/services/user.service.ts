import { IsNull, QueryFailedError } from 'typeorm';
import { AppDataSource } from '@config/database';
import { User } from '@entities';
import { ConflictException, NotFoundException } from '@exceptions';
import { UserRepository } from '@repositories';
import { storageService } from './storage.service';

class UserService {
  async getMe(userId: string) {
    const user = await UserRepository.findOne({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        userCode: true,
        avatarUrl: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        role: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return { ...user, avatarUrl: await storageService.avatarReadUrl(user.avatarUrl) };
  }

  async updateUsername(userId: string, username: string) {
    try {
      const result = await UserRepository.update({ id: userId, deletedAt: IsNull() }, { username });
      if (!result.affected) throw new NotFoundException('User not found');
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '23505'
      ) {
        throw new ConflictException('USERNAME_TAKEN');
      }
      throw error;
    }
    return this.getMe(userId);
  }

  async updateAvatar(userId: string, data: Buffer) {
    return this.setAvatar(userId, await storageService.storeAvatar(data));
  }

  async removeAvatar(userId: string) {
    return this.setAvatar(userId, null);
  }

  private async setAvatar(userId: string, avatarUrl: string | null) {
    let previousAvatarUrl: string | null;

    try {
      previousAvatarUrl = await AppDataSource.transaction(async (manager) => {
        const users = manager.getRepository(User);
        const user = await users.findOne({
          where: { id: userId },
          select: { id: true, avatarUrl: true },
          lock: { mode: 'pessimistic_write' },
        });
        if (!user) throw new NotFoundException('User not found');

        if (user.avatarUrl === avatarUrl) return null;

        await users.update({ id: userId }, { avatarUrl });
        if (avatarUrl === null) {
          await storageService.removeAvatar(user.avatarUrl, { required: true });
          return null;
        }

        return user.avatarUrl;
      });
    } catch (error) {
      if (avatarUrl) await storageService.removeAvatar(avatarUrl);
      throw error;
    }

    if (previousAvatarUrl) await storageService.removeAvatar(previousAvatarUrl);
    return this.getMe(userId);
  }

  async updateLastSeenAt(userId: string) {
    const now = new Date();
    await UserRepository.update({ id: userId }, { lastSeenAt: now });

    return now;
  }

  async findUserByCode(userCode: string) {
    return UserRepository.findOne({
      where: { userCode },
      select: { username: true, id: true },
    });
  }
}

export const userService = new UserService();
