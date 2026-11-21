import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(
  new URL('../../src/services/admin.service.ts', import.meta.url),
  'utf8'
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023 },
});

function fixture({ deny = false } = {}) {
  const history = { page: [{ id: 'message' }], nextCursor: 'cursor' };
  const calls = [];
  const dependencies = {
    '@services': {
      messageService: {
        async getConversationMessages(userId, params) {
          calls.push(['history', userId, params]);
          if (deny) throw new Error('CONVERSATION:USER_NOT_MEMBER');
          return history;
        },
      },
    },
    '@repositories': {
      ConversationRepository: {
        async findOne(query) {
          calls.push(['metadata', query]);
          return {
            type: 'GROUP',
            members: [
              {
                userId: 'former-member',
                user: { username: 'Alicia', loginKeyHash: 'private' },
                softDeletedAt: new Date(),
              },
            ],
          };
        },
      },
    },
  };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    (name) => dependencies[name] ?? {},
    module,
    module.exports
  );
  return { service: module.exports.adminService, calls, history };
}

const query = { userId: 'viewer', conversationId: 'conversation', limit: 20 };

test('the initial admin page returns the type and historical participant names after authorization', async () => {
  const { service, calls, history } = fixture();
  assert.deepEqual(await service.listConversationMessages(query), {
    ...history,
    conversation: { type: 'GROUP', members: [{ userId: 'former-member', username: 'Alicia' }] },
  });
  assert.deepEqual(calls[0], ['history', 'viewer', query]);
  assert.deepEqual(calls[1][1].where, { id: 'conversation' });
});

test('pagination and rejected access do not query participant metadata', async () => {
  const later = fixture();
  assert.deepEqual(
    await later.service.listConversationMessages({ ...query, cursor: 'cursor' }),
    later.history
  );
  assert.equal(later.calls.length, 1);

  const denied = fixture({ deny: true });
  await assert.rejects(denied.service.listConversationMessages(query), /USER_NOT_MEMBER/);
  assert.equal(denied.calls.length, 1);
});
