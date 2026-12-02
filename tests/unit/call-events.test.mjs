import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { z } from 'zod';

function load(path, dependencies) {
  const source = fs.readFileSync(new URL(path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(
    (name) => {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    module,
    module.exports
  );
  return module.exports;
}

function fixture(changed = true, hasConversation = true) {
  const saved = [];
  const call = {
    id: 'call',
    conversationId: hasConversation ? 'conversation' : null,
    callerId: 'alice',
    calleeId: 'bob',
    media: 'audio',
    status: 'ended',
    acceptedAt: new Date(0),
    connectedAt: new Date(1000),
    endedAt: new Date(66500),
  };
  const result = { call, changed };
  let expired = false;
  const { CallService } = load('../../src/services/call.service.ts', {
    '@exceptions': { ForbiddenException: Error, NotFoundException: Error },
    '@appTypes': {
      ConversationType: { PRIVATE: 'PRIVATE' },
      CallStatus: { MISSED: 'missed' },
      ConversationEventType: {
        CALL_ACCEPTED: 'CALL_ACCEPTED',
        CALL_END: 'CALL_END',
      },
    },
    '@repositories': {
      CallRepository: {
        acceptIfRinging: async () => result,
        endIfAllowed: async () => result,
        rejectIfRinging: async () => result,
        timeoutIfExpired: async () => {
          if (!changed || expired) return null;
          expired = true;
          return call;
        },
        expireRinging: async () => {
          if (!changed || expired) return [];
          expired = true;
          return [call];
        },
        findOne: async () => call,
      },
      ConversationEventRepository: {
        createEvent: async (event) => {
          const persisted = { ...event, id: `event-${saved.length}` };
          saved.push(persisted);
          return persisted;
        },
      },
    },
    '@utils': {},
  });
  return { service: new CallService(), saved, call };
}

test('ICE candidates and acknowledgements are forwarded within the current negotiated call', async () => {
  const constants = load('../../src/constants/websocket.ts', {});
  const types = load('../../src/types/call.ts', {});
  const dtos = load('../../src/dtos/websocket/call.dto.ts', {
    zod: { z },
    '@constants': constants,
    '@appTypes': types,
  });
  const callId = '45f98662-d44e-4e45-9b32-cc1eb4fac697';
  const negotiationId = '2b319d89-6bc7-4461-b861-23e0c4d7e425';
  const staleNegotiation = 'b685cb0c-43ae-46a8-bc74-f8d67650fea2';
  const caller = { id: 'caller-socket', userId: 'caller' };
  const callee = { id: 'callee-socket', userId: 'callee' };
  const connections = new Map([
    [caller.userId, [caller]],
    [callee.userId, [callee]],
  ]);
  const routed = [];
  const delivered = [];
  const services = load('../../src/services/call-negotiation.service.ts', {
    'node:crypto': {},
    '@constants': constants,
    '@exceptions': { ForbiddenException: Error },
    '@repositories': {
      CallNegotiationRepository: {
        async processSignal(data) {
          routed.push(data);
          const sender = [caller, callee].find(
            (participant) =>
              participant.userId === data.userId && participant.id === data.connectionId
          );
          if (data.callId !== callId || data.negotiationId !== negotiationId || !sender)
            return null;
          const receiver = sender === caller ? callee : caller;
          return {
            call: { id: callId, callerId: caller.userId, calleeId: callee.userId },
            negotiation: { id: negotiationId },
            receiverId: receiver.userId,
            receiverConnectionId: receiver.id,
          };
        },
      },
    },
  });
  const forwarding = load('../../src/websocket/handlers/foward-call-signal.ts', {
    '@exceptions': { ForbiddenException: Error },
    '../managers/connection-manager': {
      connectionManager: { getUserConnections: (userId) => connections.get(userId) ?? [] },
    },
    '../handlers/call-disconnect': { callDisconnectHandler: async () => {} },
  });
  const { callIceCandidateHandler } = load('../../src/websocket/handlers/call-ice-candidate.ts', {
    '@constants': constants,
    '@dtos': dtos,
    '@services': services,
    './foward-call-signal': forwarding,
    '../authenticate-guard': { requireAuthentication: () => {} },
    '../send-message': {
      sendMessage: (connection, message) => delivered.push({ connection, message }),
    },
  });
  const { CALL_ICE_CANDIDATE, CALL_ICE_CANDIDATE_ACK } = constants.WS_CLIENT_EVENTS;
  const exchange = (connection, type, data) =>
    callIceCandidateHandler({ connection, message: { type, data } });
  const reference = { callId, negotiationId };
  const candidate = { ...reference, sequence: 1, candidate: null };
  const ack = { ...reference, sequence: 1 };
  const legacy = { ...reference, candidate: { candidate: 'legacy' } };

  await exchange(caller, CALL_ICE_CANDIDATE, candidate);
  await exchange(callee, CALL_ICE_CANDIDATE_ACK, ack);
  await exchange(callee, CALL_ICE_CANDIDATE, legacy);
  await assert.rejects(
    exchange(callee, CALL_ICE_CANDIDATE_ACK, { ...ack, negotiationId: staleNegotiation }),
    /CALL_ICE_CANDIDATE_NOT_ALLOWED/
  );
  await assert.rejects(
    exchange({ ...callee, id: 'displaced-socket' }, CALL_ICE_CANDIDATE_ACK, ack),
    /CALL_ICE_CANDIDATE_NOT_ALLOWED/
  );
  await assert.rejects(exchange(callee, CALL_ICE_CANDIDATE_ACK, { ...ack, sequence: 0 }));
  connections.delete(callee.userId);
  await exchange(caller, CALL_ICE_CANDIDATE, candidate);
  await assert.rejects(exchange(caller, CALL_ICE_CANDIDATE, legacy), /CALL_RECEIVER_NOT_CONNECTED/);
  assert.deepEqual(delivered, [
    { connection: callee, message: { type: CALL_ICE_CANDIDATE, data: candidate } },
    { connection: caller, message: { type: CALL_ICE_CANDIDATE_ACK, data: ack } },
    { connection: caller, message: { type: CALL_ICE_CANDIDATE, data: legacy } },
  ]);
  assert.ok(routed.every(({ action }) => action.kind === 'ice'));
});

test('accept does not create a conversation event', async () => {
  const { service, saved, call } = fixture();
  const result = await service.accept('bob', 'connection', 'call');
  assert.equal(result.call, call);
  assert.equal(result.conversationEvent, undefined);
  assert.equal(saved.length, 0);
});

test('CALL_END creates one CALL_ACCEPTED event with the connected duration', async () => {
  const { service, saved } = fixture();
  const result = await service.end('alice', 'call');
  assert.equal(result.conversationEvent, saved[0]);
  assert.equal(saved[0].type, 'CALL_ACCEPTED');
  assert.equal(saved[0].createdAt, result.call.endedAt);
  assert.equal(saved[0].metadata.durationSeconds, 65);
});

test('retries do not create another conversation event', async () => {
  const { service, saved } = fixture(false);
  await service.accept('bob', 'connection', 'call');
  await service.end('alice', 'call');
  assert.equal(saved.length, 0);
});

test('socket delivery sends the saved event only when the socket is open', () => {
  const { sendMessage } = load('../../src/websocket/send-message.ts', {
    ws: { WebSocket: { OPEN: 1 } },
  });
  const sent = [];
  const socket = { readyState: 3, send: (value) => sent.push(JSON.parse(value)) };
  const message = { type: 'CALL_END', data: { conversationEvent: { id: 'saved-event' } } };
  sendMessage({ socket }, message);
  assert.equal(sent.length, 0);
  socket.readyState = 1;
  sendMessage({ socket }, message);
  assert.deepEqual(sent, [message]);
});

test('legacy calls without conversationId keep working without creating an event', async () => {
  const { service, saved, call } = fixture(true, false);
  const accepted = await service.accept('bob', 'connection', 'call');
  const ended = await service.end('alice', 'call');
  assert.equal(accepted.call, call);
  assert.equal(ended.call, call);
  assert.equal(accepted.conversationEvent, undefined);
  assert.equal(ended.conversationEvent, undefined);
  assert.equal(saved.length, 0);
});

test('CALL_INIT retains the supplied conversationId after checking both participants', async () => {
  const checked = [];
  let persisted;
  const { CallService } = load('../../src/services/call.service.ts', {
    '@exceptions': { ForbiddenException: Error, NotFoundException: Error },
    '@appTypes': { CallMedia: { AUDIO: 'audio', VIDEO: 'video' } },
    '@repositories': {
      UserRepository: { findOne: async () => ({ id: 'bob' }) },
      ConversationMemberRepository: {
        exists: async (...args) => {
          checked.push(args);
          return true;
        },
      },
      CallRepository: {
        createIfParticipantsAvailable: async (data) => {
          persisted = data;
          return { call: { ...data, id: 'call' }, created: true };
        },
      },
    },
    '@utils': {},
  });
  await new CallService().init('alice', 'connection', {
    calleeId: 'bob',
    conversationId: 'conversation',
    media: 'audio',
    requestId: 'request',
  });
  assert.equal(persisted.conversationId, 'conversation');
  assert.deepEqual(checked, [
    ['conversation', 'alice'],
    ['conversation', 'bob'],
  ]);
});

test('ending an unanswered call creates CALL_END without duration', async () => {
  const { service, saved, call } = fixture();
  call.acceptedAt = null;
  call.connectedAt = null;
  await service.end('alice', 'call');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].type, 'CALL_END');
  assert.equal(saved[0].metadata.durationSeconds, 0);
});

test('reject creates a CALL_END event with rejected status', async () => {
  const { service, saved, call } = fixture();
  Object.assign(call, { status: 'rejected', acceptedAt: null, connectedAt: null });
  const result = await service.reject('bob', 'call');
  assert.equal(saved.length, 1);
  assert.equal(result.conversationEvent, saved[0]);
  assert.equal(saved[0].type, 'CALL_END');
  assert.equal(saved[0].actorId, 'bob');
  assert.equal(saved[0].metadata.status, 'rejected');
  assert.equal(saved[0].metadata.durationSeconds, 0);
});

test('reject retries do not create or resend another conversation event', async () => {
  const { service, saved } = fixture(false);
  const result = await service.reject('bob', 'call');
  assert.equal(saved.length, 0);
  assert.equal(result.conversationEvent, undefined);
});

test('CALL_REJECT delivers the saved rejection event to both participants', async () => {
  const { service, call, saved } = fixture();
  Object.assign(call, { status: 'rejected', acceptedAt: null, connectedAt: null });
  const sent = [];
  const { callRejectHandler } = load('../../src/websocket/handlers/call-reject.ts', {
    '@constants': { WS_SERVER_EVENTS: { CALL_REJECT: 'CALL_REJECT' } },
    '@dtos': { CallReferenceSchema: { parse: (data) => data } },
    '@services': { callService: service },
    '../authenticate-guard': { requireAuthentication() {} },
    '../managers/connection-manager': {
      connectionManager: {
        getUserConnections: (userId) => [{ id: userId, userId }],
      },
    },
    '../send-message': { sendMessage: (connection, message) => sent.push({ connection, message }) },
  });
  await callRejectHandler({
    connection: { id: 'bob', userId: 'bob' },
    message: { data: { callId: 'call' } },
  });
  assert.deepEqual(
    sent.map((item) => item.connection.userId),
    ['alice', 'bob']
  );
  for (const { message } of sent) {
    assert.equal(message.type, 'CALL_REJECT');
    assert.equal(message.data.conversationEvent, saved[0]);
    assert.equal(message.data.conversationEvent.metadata.status, 'rejected');
  }
});

test('client timeout creates one missed event and retries do not create another', async () => {
  const { service, call, saved } = fixture();
  Object.assign(call, { status: 'missed', acceptedAt: null, connectedAt: null });
  const result = await service.timeout('alice', 'connection', call.id);
  assert.equal(result.conversationEvent, saved[0]);
  assert.equal(saved[0].type, 'CALL_END');
  assert.equal(saved[0].metadata.status, 'missed');
  assert.equal(saved[0].metadata.media, 'audio');
  assert.equal(saved[0].metadata.durationSeconds, 0);
  assert.equal(saved[0].createdAt, call.endedAt);
  assert.equal(await service.timeout('alice', 'connection', call.id), null);
  assert.equal(saved.length, 1);
});

test('server expiration creates the missed event and returns it for notification', async () => {
  const { service, call, saved } = fixture();
  Object.assign(call, { status: 'missed', acceptedAt: null, connectedAt: null });
  const results = await service.expireRinging();
  assert.equal(results.length, 1);
  assert.equal(results[0].conversationEvent, saved[0]);
  assert.equal(saved[0].conversationId, call.conversationId);
  assert.equal(saved[0].metadata.status, 'missed');
  assert.deepEqual(await service.expireRinging(), []);
  assert.equal(await service.timeout('alice', 'connection', call.id), null);
  assert.equal(saved.length, 1);
});

test('missed call notification delivers the saved event to both participants', () => {
  const sent = [];
  const { notifyCallNoAnswer } = load('../../src/websocket/handlers/notify-call-no-answer.ts', {
    '@services': { pushNotificationService: { sendToUser: async () => {} } },
    '@appTypes': { CallStatus: { MISSED: 'missed' } },
    '@constants': { WS_SERVER_EVENTS: { CALL_END: 'CALL_END' } },
    '../managers/connection-manager': {
      connectionManager: {
        getUserConnections: (userId) => [{ userId }],
      },
    },
    '../send-message': { sendMessage: (connection, message) => sent.push({ connection, message }) },
  });
  const conversationEvent = { id: 'missed-event', metadata: { status: 'missed' } };
  notifyCallNoAnswer({
    callId: 'call',
    callerId: 'alice',
    calleeId: 'bob',
    callerName: 'Alice',
    endedAt: new Date(),
    conversationEvent,
  });
  assert.deepEqual(
    sent.map((item) => item.connection.userId),
    ['alice', 'bob']
  );
  for (const { message } of sent) {
    assert.equal(message.type, 'CALL_END');
    assert.equal(message.data.status, 'missed');
    assert.equal(message.data.conversationEvent, conversationEvent);
  }
});

test('a rejected call does not restore an event already deleted by its caller', async () => {
  const { service, call, saved } = fixture();
  Object.assign(call, {
    status: 'rejected',
    acceptedAt: null,
    connectedAt: null,
    callerHistoryDeletedAt: new Date(),
  });
  const sent = [];
  const { callRejectHandler } = load('../../src/websocket/handlers/call-reject.ts', {
    '@constants': { WS_SERVER_EVENTS: { CALL_REJECT: 'CALL_REJECT' } },
    '@dtos': { CallReferenceSchema: { parse: (data) => data } },
    '@services': { callService: service },
    '../authenticate-guard': { requireAuthentication() {} },
    '../managers/connection-manager': {
      connectionManager: { getUserConnections: (userId) => [{ id: userId, userId }] },
    },
    '../send-message': { sendMessage: (connection, message) => sent.push({ connection, message }) },
  });
  await callRejectHandler({
    connection: { id: 'bob', userId: 'bob' },
    message: { data: { callId: 'call' } },
  });
  assert.equal(
    sent.find((item) => item.connection.userId === 'alice').message.data.conversationEvent,
    undefined
  );
  assert.equal(
    sent.find((item) => item.connection.userId === 'bob').message.data.conversationEvent,
    saved[0]
  );
});

test('missed notifications do not restore deleted events or expose history deletion flags', () => {
  const sent = [];
  const { notifyCallNoAnswer } = load('../../src/websocket/handlers/notify-call-no-answer.ts', {
    '@services': { pushNotificationService: { sendToUser: async () => {} } },
    '@appTypes': { CallStatus: { MISSED: 'missed' } },
    '@constants': { WS_SERVER_EVENTS: { CALL_END: 'CALL_END' } },
    '../managers/connection-manager': {
      connectionManager: { getUserConnections: (userId) => [{ userId }] },
    },
    '../send-message': { sendMessage: (connection, message) => sent.push({ connection, message }) },
  });
  const conversationEvent = { id: 'event' };
  notifyCallNoAnswer({
    callId: 'call',
    callerId: 'alice',
    calleeId: 'bob',
    callerName: 'Alice',
    endedAt: new Date(),
    callerHistoryDeletedAt: new Date(),
    conversationEvent,
  });
  assert.equal(
    sent.find((item) => item.connection.userId === 'alice').message.data.conversationEvent,
    undefined
  );
  assert.equal(
    sent.find((item) => item.connection.userId === 'bob').message.data.conversationEvent,
    conversationEvent
  );
  for (const { message } of sent) assert.equal('callerHistoryDeletedAt' in message.data, false);
});

test('only a previous selected socket can resume a connected call before its deadline', async () => {
  const deadline = new Date(Date.now() + 60_000);
  const call = {
    id: 'call',
    callerId: 'caller',
    calleeId: 'callee',
    callerConnectionId: 'selected-caller',
    calleeConnectionId: 'selected-callee',
    status: 'connected',
    connectionExpiresAt: deadline,
  };
  const repository = {
    findOne: async ({ where }) =>
      where.some(
        ({ callerId, calleeId }) => callerId === call.callerId || calleeId === call.calleeId
      )
        ? { ...call }
        : null,
    save: async (value) => Object.assign(call, value),
  };
  const manager = {
    transaction: async (_isolation, run) => run(manager),
    getRepository: () => repository,
  };
  const { CallRepository } = load('../../src/repositories/call.repository.ts', {
    './conversation-event.repository': {},
    './call-negotiation.repository': {},
    typeorm: {},
    '@config/database': {
      AppDataSource: {
        getRepository: () => ({
          extend: (methods) => ({ ...methods, manager }),
        }),
      },
    },
    '@constants': {},
    '@appTypes': { CallStatus: { ACCEPTED: 'accepted', CONNECTED: 'connected' } },
    '@entities': {},
  });
  const available = new Set(['replacement']);
  const sync = (user, id, previousConnectionIds) =>
    CallRepository.findStateForParticipant(
      user,
      id,
      { callId: call.id, previousConnectionIds },
      (_user, socket) => available.has(socket)
    );

  assert.equal(await sync('unrelated', 'replacement', ['selected-caller']), null);
  await sync('caller', 'replacement', ['another-device']);
  assert.equal(call.callerConnectionId, 'selected-caller');

  const resumed = await sync('caller', 'replacement', ['selected-caller']);
  assert.equal(resumed.call.callerConnectionId, 'replacement');
  assert.equal(resumed.peerAvailable, false);
  assert.equal(resumed.call.connectionExpiresAt, deadline);

  available.add('replacement-callee');
  const bothConnected = await sync('callee', 'replacement-callee', ['selected-callee']);
  assert.equal(bothConnected.peerAvailable, true);
  assert.equal(bothConnected.call.connectionExpiresAt, null);

  call.connectionExpiresAt = new Date(0);
  available.add('late');
  await sync('caller', 'late', ['replacement']);
  assert.equal(call.callerConnectionId, 'replacement');
});
