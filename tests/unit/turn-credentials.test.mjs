import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/services/turn.service.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS },
});

function credentials(tlsPort) {
  const env = {
    TURN_HOST: 'turn.example.test',
    TURN_PORT: 3478,
    TURN_TLS_PORT: tlsPort,
    TURN_SECRET: 'test-secret',
    TURN_TTL: 3600,
  };
  const dependencies = { '@config/environment': { env }, 'node:crypto': { createHmac } };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    (name) => dependencies[name],
    module,
    module.exports
  );
  return module.exports.turnService.generateCredentials('participant');
}

test('advertises UDP and TCP TURN by default and leaves STUN unauthenticated', () => {
  const { iceServers, ttl } = credentials();

  assert.equal(ttl, 3600);
  assert.deepEqual(iceServers[0], { urls: 'stun:turn.example.test:3478' });
  assert.deepEqual(
    iceServers.slice(1).map(({ urls }) => urls),
    ['turn:turn.example.test:3478?transport=udp', 'turn:turn.example.test:3478?transport=tcp']
  );
});

test('advertises TLS on the configured port with the same temporary TURN credentials', () => {
  const { iceServers, ttl } = credentials(5349);
  const [, udp, tcp, tls] = iceServers;
  const [expiresAt, userId] = udp.username.split(':');
  const now = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha1', 'test-secret').update(udp.username).digest('base64');

  assert.equal(userId, 'participant');
  assert.ok(Number(expiresAt) > now && Number(expiresAt) <= now + ttl);
  assert.equal(udp.credential, signature);
  assert.equal(tcp.username, udp.username);
  assert.equal(tcp.credential, signature);
  assert.deepEqual(tls, {
    urls: 'turns:turn.example.test:5349?transport=tcp',
    username: udp.username,
    credential: signature,
  });
});
