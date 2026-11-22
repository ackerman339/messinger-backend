import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { pipeline } from 'node:stream/promises';
import { Readable, Writable } from 'node:stream';
import { z } from 'zod';
import ts from 'typescript';

function fixture() {
  const source = readFileSync(
    new URL('../../src/services/status.service.ts', import.meta.url),
    'utf8'
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023 },
  });
  const module = { exports: {} };
  const rows = new Map();
  const visible = new Set();
  const clauses = [];
  const views = new Map();
  const mediaRequests = [];
  let uploadClaims = 0;
  let statusFilter;

  const statusRepo = {
    async findOneBy({ id }) {
      return rows.get(id);
    },
    async insert(row) {
      rows.set(row.id, row);
    },
    async existsBy({ id, authorId }) {
      return rows.get(id)?.authorId === authorId;
    },
    async update({ id, authorId }, values) {
      if (rows.get(id)?.authorId !== authorId) return { affected: 0 };
      Object.assign(rows.get(id), values);
      return { affected: 1 };
    },
    createQueryBuilder: () => ({
      innerJoinAndSelect() {
        return this;
      },
      where(sql) {
        clauses.push(sql);
        return this;
      },
      andWhere(sql, params) {
        clauses.push(sql);
        if (params?.statusId) statusFilter = params.statusId;
        return this;
      },
      async getOne() {
        return visible.has(statusFilter) ? rows.get(statusFilter) : null;
      },
    }),
  };
  const statusViews = {
    createQueryBuilder: () => {
      let view;
      return {
        insert() {
          return this;
        },
        values(value) {
          view = value;
          return this;
        },
        orIgnore() {
          return this;
        },
        execute() {
          views.set(view.viewerId, { ...view, viewer: { username: 'Ana' }, viewedAt: new Date() });
        },
      };
    },
    async find() {
      return [...views.values()];
    },
  };
  const manager = {
    getRepository: (entity) => (entity === 'Status' ? statusRepo : statusViews),
    query: async () => {},
  };
  const dependencies = {
    '@config/database': {
      AppDataSource: { ...manager, transaction: async (operation) => operation(manager) },
    },
    '@entities': { Status: 'Status', StatusView: 'StatusView' },
    '@exceptions': { ConflictException: Error, NotFoundException: Error },
    typeorm: { MoreThan: (value) => value },
    './message.service': {
      messageService: { cipherMessage: () => ({ cipheredContent: 'encrypted' }) },
    },
    './storage.service': {
      storageService: {
        async claimStatusUpload() {
          uploadClaims++;
          return { storageKey: 'private/object', contentType: 'image/jpeg' };
        },
        async statusMediaUrl(key, expiration) {
          mediaRequests.push({ key, expiration });
          return 'short-lived-url';
        },
        async getObjectStream(key, signal, range) {
          mediaRequests.push({ key, signal, range });
          return { stream: Readable.from(['ab']), contentLength: 2, contentRange: 'bytes 0-1/4' };
        },
      },
    },
  };
  new Function('require', 'module', 'exports', outputText)(
    (name) => dependencies[name],
    module,
    module.exports
  );
  return {
    service: module.exports.statusService,
    rows,
    visible,
    clauses,
    views,
    mediaRequests,
    uploadClaims: () => uploadClaims,
  };
}

test('publishing retries reuse a single state with a 24-hour lifetime', async () => {
  const ctx = fixture();
  const start = Date.now();
  await ctx.service.publish('author', 'status', 'text', 'upload');
  await ctx.service.publish('author', 'status', 'text', 'upload');
  assert.equal(ctx.rows.size, 1);
  assert.equal(ctx.uploadClaims(), 1);
  const posted = ctx.rows.get('status');
  assert.ok(posted.expiresAt.getTime() >= start + 24 * 60 * 60 * 1000);
  assert.ok(posted.expiresAt.getTime() <= Date.now() + 24 * 60 * 60 * 1000);
  await assert.rejects(ctx.service.publish('other', 'status', 'text'), /ID_IN_USE/);
});

test('status media and views require an unexpired publication visible to the requester', async () => {
  const ctx = fixture();
  await ctx.service.publish('author', 'status', 'caption', 'upload');
  await assert.rejects(ctx.service.media('outsider', 'status'), /STATUS:NOT_FOUND/);
  await assert.rejects(ctx.service.view('outsider', 'status'), /STATUS:NOT_FOUND/);
  assert.equal(ctx.mediaRequests.length, 0);
  assert.ok(ctx.clauses.includes('status.expires_at > CURRENT_TIMESTAMP'));
  assert.ok(
    ctx.clauses.some(
      (sql) =>
        sql.includes('owner_id = :viewerId AND contact_user_id = status.author_id') &&
        sql.includes('owner_id = status.author_id AND contact_user_id = :viewerId')
    )
  );

  ctx.visible.add('status');
  assert.deepEqual(await ctx.service.media('friend', 'status'), {
    url: 'short-lived-url',
    contentPath: '/statuses/status/media/content',
  });
  await ctx.service.view('author', 'status');
  await ctx.service.view('friend', 'status');
  await ctx.service.view('friend', 'status');
  assert.equal(ctx.views.size, 1);
  assert.equal(ctx.mediaRequests[0].expiration, ctx.rows.get('status').expiresAt);
  await assert.rejects(ctx.service.viewers('friend', 'status'), /STATUS:NOT_FOUND/);
  assert.equal((await ctx.service.viewers('author', 'status'))[0].username, 'Ana');
  await assert.rejects(ctx.service.remove('friend', 'status'), /STATUS:NOT_FOUND/);
  await ctx.service.remove('author', 'status');
  assert.ok(ctx.rows.get('status').expiresAt.getTime() <= Date.now());
});

test('status playback streams authorized bytes with their MIME type and supports seeking', async () => {
  const ctx = fixture();
  await ctx.service.publish('author', 'status', '', 'upload');
  const signal = new AbortController().signal;
  await assert.rejects(
    ctx.service.streamMedia('outsider', 'status', signal, 'bytes=0-1'),
    /STATUS:NOT_FOUND/
  );
  assert.equal(ctx.mediaRequests.length, 0);
  ctx.visible.add('status');
  const source = readFileSync(new URL('../../src/routes/v1/statuses.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023 },
  });
  const routes = new Map();
  const router = {
    use() {},
    post() {},
    delete() {},
    get(path, ...handlers) {
      routes.set(path, handlers.at(-1));
    },
  };
  const deps = {
    express: { Router: () => router },
    zod: { z },
    'node:stream/promises': { pipeline },
    '@appTypes': { UserRole: { USER: 'USER' } },
    '@middlewares': { authenticate() {}, authorize() {}, validateDTO() {} },
    '@services/status.service': { statusService: ctx.service },
  };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    (name) => deps[name],
    module,
    module.exports
  );

  const chunks = [];
  const headers = {};
  let status;
  const response = Object.assign(
    new Writable({
      write(chunk, _enc, callback) {
        chunks.push(chunk);
        callback();
      },
    }),
    {
      locals: { userId: 'friend', validatedDto: { id: 'status' } },
      status(code) {
        status = code;
        return this;
      },
      set(key, value) {
        if (typeof key === 'string') headers[key] = value;
        else Object.assign(headers, key);
        return this;
      },
    }
  );
  const handle = routes.get('/:id/media/content');
  await handle({ method: 'GET', get: () => 'bytes=0-1' }, response);
  assert.equal(ctx.mediaRequests[0].range, 'bytes=0-1');
  assert.equal(status, 206);
  assert.equal(headers['Content-Type'], 'image/jpeg');
  assert.equal(headers['Content-Range'], 'bytes 0-1/4');
  assert.equal(headers['Content-Length'], '2');
  assert.equal(headers['Cache-Control'], 'private, no-store');
  assert.equal(Buffer.concat(chunks).toString(), 'ab');
});
