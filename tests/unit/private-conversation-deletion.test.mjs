import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const code = ts.transpileModule(
  readFileSync(new URL('../../src/services/conversation.service.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS } }
).outputText;

function fixture(type = 'PRIVATE') {
  const members = new Map(
    ['alice', 'bob'].map((id) => [id, { softDeletedAt: null, cleared: false }])
  );
  const lockKeys = [];
  let tail = Promise.resolve();
  let deletes = 0;
  const Conversation = {};
  const deps = {
    '@appTypes': { ConversationType: { PRIVATE: 'PRIVATE' } },
    '@entities': { Conversation },
    '@exceptions': { ForbiddenException: Error },
    '@config/database': {
      AppDataSource: {
        async transaction(work) {
          let unlock;
          try {
            return await work({
              findOne: async () => (deletes ? null : { id: 'chat', privateKey: 'pair', type }),
              existsBy: async () => deletes === 0,
              async query(_sql, [key]) {
                lockKeys.push(key);
                const wait = tail;
                tail = new Promise((resolve) => {
                  unlock = resolve;
                });
                await wait;
              },
            });
          } finally {
            unlock?.();
          }
        },
      },
    },
    '@repositories': {
      ConversationRepository: {
        deleteConversation: async () => {
          deletes++;
        },
      },
      ConversationMemberRepository: {
        findMember: async (_id, userId) => members.get(userId),
        markConversationAsDeleted: async (_id, userId) => {
          members.get(userId).softDeletedAt = new Date();
        },
        emptyMessages: async (_id, userId) => {
          members.get(userId).cleared = true;
        },
        getRemainingConversations: async () =>
          [...members.values()].filter((member) => !member.softDeletedAt).length,
      },
    },
  };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)((name) => deps[name], module, module.exports);
  return { service: module.exports.conversationService, members, lockKeys, deletes: () => deletes };
}

test('private deletion hides and clears the conversation only for the requesting participant', async () => {
  const { service, members, deletes } = fixture();
  await service.deletePrivateConversation('alice', 'chat');
  assert.ok(members.get('alice').softDeletedAt);
  assert.equal(members.get('alice').cleared, true);
  assert.deepEqual(members.get('bob'), { softDeletedAt: null, cleared: false });
  await service.deletePrivateConversation('alice', 'chat');
  assert.equal(deletes(), 0);
});

test('concurrent deletions share the message lock and purge the conversation just once', async () => {
  const { service, lockKeys, deletes } = fixture();
  await Promise.all([
    service.deletePrivateConversation('alice', 'chat'),
    service.deletePrivateConversation('bob', 'chat'),
  ]);
  assert.deepEqual(lockKeys, ['private:pair', 'private:pair']);
  assert.equal(deletes(), 1);
  await service.deletePrivateConversation('bob', 'chat');
  assert.equal(deletes(), 1);
});

test('the private endpoint rejects unrelated users and groups', async () => {
  await assert.rejects(
    fixture().service.deletePrivateConversation('charlie', 'chat'),
    /USER_NOT_MEMBER/
  );
  await assert.rejects(
    fixture('GROUP').service.deletePrivateConversation('alice', 'chat'),
    /INVALID_TYPE/
  );
});
