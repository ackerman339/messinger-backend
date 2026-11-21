import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
const require = createRequire(import.meta.url);
function load(file, dependencies) {
  const source = fs.readFileSync(new URL(`../../src/services/${file}.ts`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(
    (name) =>
      name.startsWith('node:') || name === 'date-fns' ? require(name) : dependencies[name],
    module,
    module.exports
  );
  return module.exports;
}
const ConversationType = { PRIVATE: 'PRIVATE', GROUP: 'GROUP' };
const { serializeConversationMembers } = load('conversation-members', {
  '@appTypes': { ConversationType },
  './storage.service': {
    storageService: { avatarReadUrl: async (url) => (url ? `${url}?signature=test` : null) },
  },
});

function fixture(history, conversation = { id: 'conversation', type: 'PRIVATE', members: [] }) {
  const dependencies = {
    '@config/database': {},
    '@appTypes': { ConversationType },
    './conversation-members': { serializeConversationMembers },
    '@exceptions': {},
    '@events': {},
    '@repositories': {
      ConversationRepository: { getConversationList: async () => [conversation] },
    },
    '@services': {
      messageService: {
        getConversationMessages: async () => ({ page: history, nextCursor: 'older-history' }),
      },
    },
    '@utils': { paginate: ({ items }) => ({ page: items, nextCursor: null }) },
  };
  return load('conversation.service', dependencies).conversationService;
}
const message = {
  id: 'message',
  type: 'MESSAGE',
  content: 'Hola',
  createdAt: new Date('2026-11-12T12:00:00Z'),
};
const event = {
  id: 'event',
  type: 'CALL_ACCEPTED',
  metadata: { media: 'video' },
  createdAt: new Date('2026-11-14T12:00:00Z'),
};
test('bootstrap lastMessage is the latest call event and retains its metadata', async () => {
  const result = await fixture([event, message]).getConversationBootstrap('user', { limit: 20 });
  assert.equal(result.page[0].lastMessage, event);
  assert.equal(result.page[0].lastMessage.metadata.media, 'video');
  assert.deepEqual(result.page[0].messages, [event, message]);
  assert.equal(result.page[0].messagesCursor, 'older-history');
});
test('bootstrap lastMessage is the latest text message when it follows an event', async () => {
  const latest = { ...message, createdAt: new Date('2026-11-14T13:00:00Z') };
  const result = await fixture([latest, event]).getConversationBootstrap('user', { limit: 20 });
  assert.equal(result.page[0].lastMessage, latest);
});
test('an empty conversation has no lastMessage', async () => {
  const result = await fixture([]).getConversationBootstrap('user', { limit: 20 });
  assert.equal(result.page[0].lastMessage, undefined);
});

test('private conversation members carry signed avatars in the bootstrap and realtime payloads', async () => {
  const avatarUrl = 'https://account.r2.cloudflarestorage.com/shared/avatars/peer.jpg';
  const conversation = {
    id: 'conversation',
    type: 'PRIVATE',
    members: [
      { userId: 'user', user: { username: 'Alicia', avatarUrl: null } },
      { userId: 'peer', softDeletedAt: null, user: { username: 'Roberto', avatarUrl } },
    ],
  };
  const serialized = await fixture([], conversation).getConversationBootstrap('user', {
    limit: 20,
  });
  const { messageService } = load('message.service', {
    '@appTypes': { ConversationType },
    './conversation-members': { serializeConversationMembers },
  });
  const realtime = await messageService.serializeMessage(
    { ...message, senderId: 'peer' },
    conversation
  );
  const members = serialized.page[0].members;
  assert.deepEqual(realtime.conversation.members, members);
  assert.equal(members[0].avatarUrl, null);
  assert.equal(members[1].avatarUrl, `${avatarUrl}?signature=test`);

  const group = await fixture([], { ...conversation, type: 'GROUP' }).getConversationBootstrap(
    'user',
    { limit: 20 }
  );
  assert.ok(group.page[0].members.every((member) => !Object.hasOwn(member, 'avatarUrl')));
});
