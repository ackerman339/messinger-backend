import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Readable, Writable } from 'node:stream';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);

function load(path, dependencies) {
  const source = readFileSync(new URL(`../../src/${path}.ts`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023 },
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    (name) => dependencies[name] ?? require(name),
    module,
    module.exports
  );
  return module.exports;
}

const id = '10231292-b2f3-4777-8353-7297d83d4cd6';
const storageKey = 'users/example/attachments/recording.bin';
const bytes = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);

test('download validation accepts audio bytes as an optional representation', () => {
  const { DownloadSchema } = load('dtos/storage.dto', {});
  assert.deepEqual(DownloadSchema.parse({ attachmentId: id }), { attachmentId: id });
  assert.equal(
    DownloadSchema.parse({ attachmentId: id, format: 'audio-bytes' }).format,
    'audio-bytes'
  );
  assert.equal(DownloadSchema.safeParse({ attachmentId: id, format: 'bytes' }).success, false);
});

function fixture(format, contentType = 'audio/webm;codecs=opus') {
  const calls = [];
  const signing = [];
  const { storageService } = load('services/storage.service', {
    '@aws-sdk/s3-request-presigner': {
      getSignedUrl: async (_client, command) => {
        signing.push(command.input);
        return 'signed-url';
      },
    },
    '@config/r2-client': {
      r2Endpoint: 'https://example.r2.cloudflarestorage.com',
      r2Client: {
        send: async (command, options) => {
          calls.push({ input: command.input, signal: options.abortSignal });
          return { Body: Readable.from([bytes]), ContentLength: bytes.length };
        },
      },
    },
    '@config/environment': { env: { R2_BUCKET_NAME: 'messages' } },
    '@exceptions': {},
    '@config/logger': {},
    '@repositories': {},
  });
  const { downloadAttachment } = load('controllers/storage.controller', {
    '@exceptions': { BadRequestException: Error },
    '@repositories': {
      MessageAttachmentRepository: {
        findOne: async () => ({ storageKey, contentType, fileName: 'audio.webm' }),
      },
    },
    '@services/storage.service': {
      storageService,
    },
  });

  const chunks = [];
  const headers = new Map();
  let json;
  const res = Object.assign(
    new Writable({
      write(chunk, _encoding, done) {
        chunks.push(chunk);
        done();
      },
    }),
    {
      locals: { validatedDto: { attachmentId: id, format } },
      type: (value) => headers.set('Content-Type', value),
      setHeader: (name, value) => headers.set(name, value),
      status() {
        return this;
      },
      json: (value) => {
        json = value;
      },
    }
  );
  return {
    run: () => downloadAttachment({}, res),
    calls,
    headers,
    chunks,
    signing,
    json: () => json,
  };
}

test('the API streams audio bytes from the private R2 bucket', async () => {
  const request = fixture('audio-bytes');
  await request.run();
  assert.deepEqual(request.calls[0].input, { Bucket: 'messages', Key: storageKey });
  assert.ok(request.calls[0].signal instanceof AbortSignal);
  assert.equal(request.headers.get('Content-Type'), 'application/octet-stream');
  assert.equal(request.headers.get('Content-Length'), bytes.length);
  assert.deepEqual(Buffer.concat(request.chunks), bytes);
});

test('normal downloads still return a signed URL and other file types reject the audio representation', async () => {
  const normal = fixture(undefined);
  await normal.run();
  assert.deepEqual(normal.json(), { result: { url: 'signed-url' } });
  assert.equal(normal.signing[0].ResponseContentType, 'audio/webm;codecs=opus');
  assert.deepEqual(normal.calls, []);

  const other = fixture('audio-bytes', 'image/png');
  await assert.rejects(other.run(), /AUDIO_ATTACHMENT_REQUIRED/);
  assert.deepEqual(other.calls, []);
});

test('existing M4A voice notes receive a signed download URL with the supported MIME type', async () => {
  const request = fixture(undefined, 'audio/m4a');
  await request.run();
  assert.equal(request.signing[0].ResponseContentType, 'audio/mp4');
  assert.equal(request.signing[0].Key, storageKey);
});

test('forwarded attachments are available only from an accessible message and use a distinct storage key', async () => {
  const copies = [];
  const original = { id, storageKey, fileName: 'voice.m4a', contentType: 'audio/mp4', size: '4' };
  const { storageService } = load('services/storage.service', {
    '@config/r2-client': {
      r2Endpoint: 'https://example.r2.cloudflarestorage.com',
      r2Client: {
        send: async (command) => {
          copies.push(command.input);
        },
      },
    },
    '@config/environment': { env: { R2_BUCKET_NAME: 'messages' } },
    '@exceptions': { NotFoundException: Error },
    '@config/logger': {},
    '@repositories': {
      MessageAttachmentRepository: {
        findForwardable: async (userId) => (userId === 'member' ? [original] : []),
      },
      PendingUploadRepository: {
        createUploads: async (items) => items.map((item) => ({ ...item, id: 'new-upload' })),
      },
    },
  });
  await assert.rejects(
    storageService.prepareForwardedAttachments('outsider', [id]),
    /ATTACHMENT:NOT_FOUND/
  );
  assert.equal(copies.length, 0);
  const [upload] = await storageService.prepareForwardedAttachments('member', [id]);
  assert.equal(upload.id, 'new-upload');
  assert.equal(upload.size, 4);
  assert.notEqual(upload.storageKey, storageKey);
  assert.deepEqual(copies, [
    {
      Bucket: 'messages',
      Key: upload.storageKey,
      CopySource: `messages/${storageKey}`,
    },
  ]);
});
