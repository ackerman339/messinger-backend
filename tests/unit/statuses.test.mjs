import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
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
        async statusMediaUrl(key, type, expiration) {
          mediaRequests.push({ key, type, expiration });
          return 'short-lived-url';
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
  assert.deepEqual(await ctx.service.media('friend', 'status'), { url: 'short-lived-url' });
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
