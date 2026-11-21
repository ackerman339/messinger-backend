import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);

function load(path, dependencies) {
  const source = readFileSync(new URL(`../../src/${path}.ts`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS },
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    (name) => dependencies[name] ?? require(name),
    module,
    module.exports
  );
  return module.exports;
}

const exceptions = {
  BadRequestException: class extends Error {},
  NotFoundException: class extends Error {},
};
const roles = { UserRole: { USER: 'USER' }, UserStatus: { ACTIVE: 'active' } };

test('contact creation normalizes codes and requires one source', () => {
  const { CreateContactSchema } = load('dtos/contact.dto', {
    '@constants/common': { USER_CODE_LENGTH: 10 },
  });
  const conversationId = 'cf73d61c-de62-4db2-9deb-74289d7f893c';
  assert.deepEqual(CreateContactSchema.parse({ userCode: ' abc123 ', name: ' Amiga ' }), {
    userCode: 'ABC123',
    name: 'Amiga',
  });
  assert.equal(CreateContactSchema.safeParse({ conversationId }).success, true);
  assert.equal(CreateContactSchema.safeParse({ conversationId, userCode: 'ABC' }).success, false);
  assert.equal(CreateContactSchema.safeParse({}).success, false);
});

const storedAvatarUrl =
  'https://test-account.r2.cloudflarestorage.com/shared/avatars/a8f69cbb-a93b-4ab5-a3da-bc9d2a0a399c.jpg';
const signedAvatarUrl = `${storedAvatarUrl}?X-Amz-Signature=test`;

function contactFixture() {
  const users = [
    { id: 'alice', userCode: 'ABC', username: 'Alicia', avatarUrl: null },
    { id: 'bob', userCode: 'DEF', username: 'Roberto', avatarUrl: storedAvatarUrl },
  ];
  const contacts = [];
  const repo = {
    async add(ownerId, contactUserId, name) {
      if (
        contacts.some((item) => item.ownerId === ownerId && item.contactUserId === contactUserId)
      ) {
        return false;
      }
      contacts.push({
        id: String(contacts.length),
        ownerId,
        contactUserId,
        contactUser: users.find((user) => user.id === contactUserId),
        name,
      });
      return true;
    },
    forOwner(ownerId) {
      let rows = contacts.filter((item) => item.ownerId === ownerId);
      return {
        orderBy() {
          return this;
        },
        addOrderBy() {
          return this;
        },
        andWhere(_where, fields) {
          rows = rows.filter((item) =>
            Object.entries(fields).every(
              ([key, value]) => item[key === 'contactId' ? 'id' : key] === value
            )
          );
          return this;
        },
        async getMany() {
          return rows;
        },
        async getOne() {
          return rows[0];
        },
      };
    },
    async update({ id, ownerId }, { name }) {
      const row = contacts.find((item) => item.id === id && item.ownerId === ownerId);
      if (!row) return { affected: 0 };
      row.name = name;
      return { affected: 1 };
    },
    async delete({ id, ownerId }) {
      const index = contacts.findIndex((item) => item.id === id && item.ownerId === ownerId);
      if (index < 0) return { affected: 0 };
      contacts.splice(index, 1);
      return { affected: 1 };
    },
  };

  return load('services/contact.service', {
    '@appTypes': { ...roles, ConversationType: { PRIVATE: 'PRIVATE' } },
    '@exceptions': exceptions,
    './storage.service': {
      storageService: {
        avatarReadUrl: async (url) => (url === storedAvatarUrl ? signedAvatarUrl : url),
      },
    },
    '@repositories': {
      ContactRepository: repo,
      UserRepository: {
        findOne: async ({ where }) =>
          users.find((item) =>
            where.userCode ? item.userCode === where.userCode : item.id === where.id
          ),
      },
      ConversationRepository: {
        findOne: async () => ({
          members: [{ userId: 'alice' }, { userId: 'bob' }],
        }),
      },
    },
  }).contactService;
}

test('contacts are one-way, idempotent, and scoped to their owner for every operation', async () => {
  const service = contactFixture();
  const { contact, created } = await service.create('alice', { userCode: 'DEF' });
  assert.equal(created, true);
  assert.equal(contact.username, 'Roberto');
  assert.equal(contact.avatarUrl, signedAvatarUrl);
  assert.equal((await service.list('alice'))[0].avatarUrl, signedAvatarUrl);

  const duplicate = await service.create('alice', { conversationId: 'private', name: 'Overwrite' });
  assert.deepEqual(duplicate, { created: false, contact });
  assert.deepEqual(await service.list('bob'), []);
  await assert.rejects(service.get('bob', contact.id), /CONTACT_NOT_FOUND/);
  await assert.rejects(service.update('bob', contact.id, 'Intruder'), /CONTACT_NOT_FOUND/);
  await assert.rejects(service.delete('bob', contact.id), /CONTACT_NOT_FOUND/);
  await assert.rejects(
    service.create('other', { conversationId: 'private' }),
    /PRIVATE_CONVERSATION_NOT_FOUND/
  );
  await assert.rejects(service.create('alice', { userCode: 'ABC' }), /CANNOT_ADD_SELF/);

  assert.equal((await service.update('alice', contact.id, 'Amigo')).name, 'Amigo');
  assert.equal((await service.update('alice', contact.id, null)).name, null);
  await service.delete('alice', contact.id);
  assert.deepEqual(await service.list('alice'), []);
});

test('avatars use the existing R2 bucket and only avatar objects receive avatar access', async () => {
  const commands = [];
  const { S3Client } = require('@aws-sdk/client-s3');
  const r2Endpoint = 'https://test-account.r2.cloudflarestorage.com';
  const r2Client = new S3Client({
    endpoint: r2Endpoint,
    region: 'auto',
    credentials: { accessKeyId: 'fixture', secretAccessKey: 'fixture' },
  });
  r2Client.send = async (command) => commands.push(command);

  const { storageService } = load('services/storage.service', {
    '@config/r2-client': { r2Client, r2Endpoint },
    '@config/environment': { env: { R2_BUCKET_NAME: 'shared' } },
    '@exceptions': exceptions,
    '@config/logger': { logger: { warn() {} } },
    '@repositories': {},
  });

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
  const url = new URL(await storageService.storeAvatar(jpeg));
  assert.equal(url.origin, r2Endpoint);
  assert.equal(url.search, '');
  assert.match(url.pathname, /^\/shared\/avatars\/[0-9a-f-]+\.jpg$/);

  const key = url.pathname.slice('/shared/'.length);
  assert.deepEqual(commands[0].input, {
    Bucket: 'shared',
    Key: key,
    Body: jpeg,
    ContentLength: jpeg.length,
    ContentType: 'image/jpeg',
    CacheControl: 'private, max-age=3600',
  });

  const signed = new URL(await storageService.avatarReadUrl(url.href));
  assert.ok(signed.hostname.endsWith('.r2.cloudflarestorage.com'));
  assert.ok(signed.pathname.endsWith(`/${key}`));
  assert.equal(signed.searchParams.get('X-Amz-Expires'), '604800');
  assert.ok(signed.searchParams.has('X-Amz-Signature'));

  const media = `${r2Endpoint}/shared/users/alice/attachments/private.jpg`;
  assert.equal(await storageService.avatarReadUrl(media), media);
  await storageService.removeAvatar(media);
  await storageService.removeAvatar('https://external.example.com/avatars/legacy.jpg');
  await assert.rejects(storageService.storeAvatar(Buffer.from('<svg/>')), /INVALID_AVATAR/);
  assert.equal(commands.length, 1);

  await storageService.removeAvatar(url.href);
  assert.deepEqual(commands[1].input, { Bucket: 'shared', Key: key });
});

test('both sign-in endpoints return the signed avatar URL', async () => {
  const { signin, mobileSignin } = load('controllers/auth.controller', {
    '@services': {
      authService: {
        signin: async () => ({
          user: { avatarUrl: storedAvatarUrl },
          accessToken: 'a',
          refreshToken: 'r',
        }),
      },
      storageService: {
        avatarReadUrl: async (url) => {
          assert.equal(url, storedAvatarUrl);
          return signedAvatarUrl;
        },
      },
    },
    '@utils': { getClientInfo: () => ({}), setAuthCookies() {} },
  });

  for (const signIn of [signin, mobileSignin]) {
    let result;
    await signIn(
      {},
      {
        locals: {},
        setHeader() {},
        status(code) {
          assert.equal(code, 201);
          return this;
        },
        json(data) {
          result = data.result;
        },
      }
    );
    assert.equal(result.avatarUrl, signedAvatarUrl);
  }
});

test('avatar replacement stores the Cloudflare URL and removes objects after the database outcome', async () => {
  const events = [];
  let url = 'https://profiles.example.com/old.jpg';
  let shouldFail = false;
  const replacement = storedAvatarUrl;
  let uploadedAvatar = replacement;
  const { userService } = load('services/user.service', {
    '@config/database': {
      AppDataSource: {
        async transaction(work) {
          const result = await work({
            getRepository: () => ({
              findOne: async () => ({ avatarUrl: url }),
              update: async (_where, update) => {
                if (shouldFail) throw Error('database unavailable');
                url = update.avatarUrl;
              },
            }),
          });
          events.push('committed');
          return result;
        },
      },
    },
    '@entities': { User: {} },
    '@exceptions': exceptions,
    '@repositories': { UserRepository: { findOne: async () => ({ avatarUrl: url }) } },
    './storage.service': {
      storageService: {
        storeAvatar: async () => uploadedAvatar,
        avatarReadUrl: async () => signedAvatarUrl,
        removeAvatar: async (value) => events.push(value),
      },
    },
  });

  assert.deepEqual(await userService.updateAvatar('alice', Buffer.alloc(1)), {
    avatarUrl: signedAvatarUrl,
  });
  assert.equal(url, replacement);
  assert.deepEqual(events, ['committed', 'https://profiles.example.com/old.jpg']);
  uploadedAvatar = storedAvatarUrl.replace(/[^/]+$/, 'new-avatar.jpg');
  shouldFail = true;
  events.length = 0;
  await assert.rejects(userService.updateAvatar('alice', Buffer.alloc(1)), /database unavailable/);
  assert.equal(url, replacement);
  assert.deepEqual(events, [uploadedAvatar]);
});

test('removing a profile avatar deletes the stored object and can be retried if R2 fails', async () => {
  let avatarUrl = storedAvatarUrl;
  let r2Unavailable = true;
  const removals = [];

  const { userService } = load('services/user.service', {
    '@config/database': {
      AppDataSource: {
        async transaction(work) {
          let pendingUrl = avatarUrl;
          const result = await work({
            getRepository: () => ({
              findOne: async () => ({ avatarUrl }),
              update: async (_where, profile) => {
                pendingUrl = profile.avatarUrl;
              },
            }),
          });
          avatarUrl = pendingUrl;
          return result;
        },
      },
    },
    '@entities': { User: {} },
    '@exceptions': exceptions,
    '@repositories': { UserRepository: { findOne: async () => ({ avatarUrl }) } },
    './storage.service': {
      storageService: {
        avatarReadUrl: async (url) => (url ? signedAvatarUrl : null),
        removeAvatar: async (url, { required }) => {
          assert.equal(required, true);
          if (r2Unavailable) throw Error('R2 unavailable');
          removals.push(url);
        },
      },
    },
  });

  await assert.rejects(userService.removeAvatar('alice'), /R2 unavailable/);
  assert.equal(avatarUrl, storedAvatarUrl);
  r2Unavailable = false;
  assert.deepEqual(await userService.removeAvatar('alice'), { avatarUrl: null });
  assert.equal(avatarUrl, null);
  assert.deepEqual(await userService.removeAvatar('alice'), { avatarUrl: null });
  assert.deepEqual(removals, [storedAvatarUrl]);
});
