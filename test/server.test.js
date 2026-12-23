'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { WebSocket } = require('ws');
const { createApp } = require('../server');

let instance;
let baseUrl;
let wsUrl;

function openWs(headers = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { headers });
    const queue = [];
    const waiters = [];

    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString('utf8'));
      if (waiters.length > 0) {
        const w = waiters.shift();
        clearTimeout(w.timer);
        w.resolve(parsed);
      } else {
        queue.push(parsed);
      }
    });

    ws.nextMessage = (timeoutMs = 2000) => {
      if (queue.length > 0) return Promise.resolve(queue.shift());
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((item) => item.resolve === res);
          if (idx >= 0) waiters.splice(idx, 1);
          rej(new Error(`Timed out waiting for WebSocket message after ${timeoutMs}ms`));
        }, timeoutMs);
        waiters.push({ resolve: res, reject: rej, timer });
      });
    };

    ws.sendJson = (obj) => ws.send(JSON.stringify(obj));

    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function closeWs(ws) {
  return new Promise((resolve) => {
    if (!ws || ws.readyState === WebSocket.CLOSED) return resolve();
    ws.once('close', () => resolve());
    ws.close();
  });
}

beforeEach(async () => {
  instance = createApp({
    PORT: 0,
    NODE_ENV: 'test',
    CODE_TTL_MS: 60000,
    MAX_WRONG_ATTEMPTS: 3,
    LOCKOUT_MS: 30000,
    RECONNECT_GRACE_MS: 2000,
    HEARTBEAT_INTERVAL_MS: 60000,
    SWEEP_INTERVAL_MS: 60000,
  });
  const addr = await instance.start();
  baseUrl = `http://127.0.0.1:${addr.port}`;
  wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
});

afterEach(async () => {
  if (instance && instance.server.listening) {
    await new Promise((resolve) => instance.server.close(resolve));
  }
});

test('health, healthz, static index, CSP headers, and default STUN config work', async () => {
  for (const path of ['/health', '/healthz']) {
    const health = await fetch(`${baseUrl}${path}`);
    assert.equal(health.status, 200);
    const healthJson = await health.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.activeRooms, 0);
  }

  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /ScreenBeam/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);

  const cfgRes = await fetch(`${baseUrl}/api/config`);
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.headers.get('cache-control'), 'no-store');
  const cfg = await cfgRes.json();
  assert.equal(cfg.hasTurn, false);
  assert.ok(Array.isArray(cfg.iceServers) && cfg.iceServers.length >= 1);
  assert.match(JSON.stringify(cfg.iceServers[0].urls), /stun:/);
});

test('receiver and sharer pair with 6-digit code and relay signaling and stream meta', async () => {
  const receiver = await openWs();
  const sharer = await openWs();

  receiver.sendJson({ type: 'create-room' });
  const created = await receiver.nextMessage();
  assert.equal(created.type, 'room-created');
  assert.match(created.code, /^\d{6}$/);
  assert.ok(created.receiverToken);

  // Join with space-formatted code
  const spaced = `${created.code.slice(0, 3)} ${created.code.slice(3)}`;
  sharer.sendJson({ type: 'join-room', code: spaced });

  const joined = await sharer.nextMessage();
  const sharerJoined = await receiver.nextMessage();
  assert.equal(joined.type, 'room-joined');
  assert.equal(joined.code, created.code);
  assert.equal(sharerJoined.type, 'sharer-joined');

  // Relay WebRTC offer
  sharer.sendJson({ type: 'signal', signal: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' } });
  const offerMsg = await receiver.nextMessage();
  assert.equal(offerMsg.type, 'signal');
  assert.equal(offerMsg.from, 'sharer');
  assert.equal(offerMsg.signal.type, 'offer');

  // Relay WebRTC answer
  receiver.sendJson({ type: 'signal', signal: { type: 'answer', sdp: 'v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\n' } });
  const answerMsg = await sharer.nextMessage();
  assert.equal(answerMsg.type, 'signal');
  assert.equal(answerMsg.from, 'receiver');
  assert.equal(answerMsg.signal.type, 'answer');

  // Relay stream metadata
  sharer.sendJson({ type: 'stream-meta', meta: { kind: 'screen', hasAudio: false, label: 'Screen' } });
  const metaMsg = await receiver.nextMessage();
  assert.equal(metaMsg.type, 'stream-meta');
  assert.equal(metaMsg.meta.kind, 'screen');
  assert.equal(metaMsg.meta.hasAudio, false);

  await closeWs(sharer);
  await closeWs(receiver);
});

test('allows only one sharer per code', async () => {
  const receiver = await openWs();
  const sharer1 = await openWs();
  const sharer2 = await openWs();

  receiver.sendJson({ type: 'create-room' });
  const { code } = await receiver.nextMessage();

  sharer1.sendJson({ type: 'join-room', code });
  const joined1 = await sharer1.nextMessage();
  assert.equal(joined1.type, 'room-joined');
  await receiver.nextMessage(); // sharer-joined

  sharer2.sendJson({ type: 'join-room', code });
  const err2 = await sharer2.nextMessage();
  assert.equal(err2.type, 'join-error');
  assert.equal(err2.reason, 'code-in-use');

  // When sharer1 intentionally leaves, sharer2 can join
  sharer1.sendJson({ type: 'leave' });
  const disconnected = await receiver.nextMessage();
  assert.equal(disconnected.type, 'peer-disconnected');

  sharer2.sendJson({ type: 'join-room', code });
  const joined2 = await sharer2.nextMessage();
  assert.equal(joined2.type, 'room-joined');

  await closeWs(sharer1);
  await closeWs(sharer2);
  await closeWs(receiver);
});

test('rate-limits repeated wrong code attempts', async () => {
  const attacker = await openWs();

  for (let i = 1; i <= 2; i += 1) {
    attacker.sendJson({ type: 'join-room', code: '000000' });
    const msg = await attacker.nextMessage();
    assert.equal(msg.type, 'join-error');
    assert.equal(msg.reason, 'wrong-code');
    assert.equal(msg.remainingAttempts, 3 - i);
  }

  attacker.sendJson({ type: 'join-room', code: '000001' });
  const lockedMsg = await attacker.nextMessage();
  assert.equal(lockedMsg.type, 'join-error');
  assert.equal(lockedMsg.reason, 'rate-limited');
  assert.ok(lockedMsg.retryAfterSeconds > 0);

  // Even a valid code from the same locked IP is blocked during lockout
  const receiver = await openWs();
  receiver.sendJson({ type: 'create-room' });
  const { code } = await receiver.nextMessage();

  attacker.sendJson({ type: 'join-room', code });
  const stillLocked = await attacker.nextMessage();
  assert.equal(stillLocked.type, 'join-error');
  assert.equal(stillLocked.reason, 'rate-limited');

  await closeWs(attacker);
  await closeWs(receiver);
});

test('unused codes expire after TTL', async () => {
  await new Promise((resolve) => instance.server.close(resolve));

  instance = createApp({
    PORT: 0,
    NODE_ENV: 'test',
    CODE_TTL_MS: 1200,
    SWEEP_INTERVAL_MS: 60000,
  });
  const addr = await instance.start();
  wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

  const receiver = await openWs();
  receiver.sendJson({ type: 'create-room' });
  const created = await receiver.nextMessage();
  assert.equal(created.type, 'room-created');

  const expired = await receiver.nextMessage(2500);
  assert.equal(expired.type, 'code-expired');
  assert.equal(expired.code, created.code);

  await closeWs(receiver);
});

test('receiver can resume room after brief WebSocket drop', async () => {
  const receiver1 = await openWs();
  const sharer = await openWs();

  receiver1.sendJson({ type: 'create-room' });
  const { code, receiverToken } = await receiver1.nextMessage();

  sharer.sendJson({ type: 'join-room', code });
  await sharer.nextMessage();
  await receiver1.nextMessage();

  // Abruptly close receiver socket without sending leave
  await closeWs(receiver1);
  const reconnecting = await sharer.nextMessage();
  assert.equal(reconnecting.type, 'peer-reconnecting');
  assert.equal(reconnecting.role, 'receiver');

  // Reconnect with token
  const receiver2 = await openWs();
  receiver2.sendJson({ type: 'resume-room', role: 'receiver', code, token: receiverToken });
  const resumed = await receiver2.nextMessage();
  const peerResumed = await sharer.nextMessage();
  assert.equal(resumed.type, 'room-resumed');
  assert.equal(resumed.hasPeer, true);
  assert.equal(peerResumed.type, 'peer-resumed');

  await closeWs(receiver2);
  await closeWs(sharer);
});

test('rejects cross-origin WebSocket upgrades', async () => {
  await assert.rejects(
    () => openWs({ Origin: 'https://evil.example.com' }),
    /403/
  );
});

function rawGet(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('supports TURN static credentials and HMAC secret and HTTPS redirect in production', async () => {
  await new Promise((resolve) => instance.server.close(resolve));

  instance = createApp({
    PORT: 0,
    NODE_ENV: 'production',
    STUN_URLS: 'stun:stun.example.com:3478',
    TURN_URLS: 'turn:turn.example.com:3478,turns:turn.example.com:5349',
    TURN_USERNAME: 'alice',
    TURN_CREDENTIAL: 'secret-pass',
  });
  let addr = await instance.start();
  let prodBase = `http://127.0.0.1:${addr.port}`;

  const cfgRes = await fetch(`${prodBase}/api/config`);
  const cfg = await cfgRes.json();
  assert.equal(cfg.hasTurn, true);
  assert.equal(cfg.iceServers.length, 2);
  assert.equal(cfg.iceServers[1].username, 'alice');
  assert.equal(cfg.iceServers[1].credential, 'secret-pass');

  // HTTPS redirect for non-local host via x-forwarded-proto (use http.request so Host header is preserved)
  const redir = await rawGet(addr.port, '/?mode=receive', {
    Host: 'screenbeam.example.com',
    'X-Forwarded-Proto': 'http',
  });
  assert.equal(redir.status, 301);
  assert.equal(redir.headers.location, 'https://screenbeam.example.com/?mode=receive');

  // HTTPS request gets HSTS header
  const secureOk = await rawGet(addr.port, '/', {
    Host: 'screenbeam.example.com',
    'X-Forwarded-Proto': 'https',
  });
  assert.equal(secureOk.status, 200);
  assert.match(secureOk.headers['strict-transport-security'], /max-age=31536000/);

  // Health checks stay 200 even on plain HTTP
  for (const healthPath of ['/health', '/healthz']) {
    const healthOk = await rawGet(addr.port, healthPath, {
      Host: 'screenbeam.example.com',
      'X-Forwarded-Proto': 'http',
    });
    assert.equal(healthOk.status, 200);
  }

  // Test localhost works without redirect even in production mode
  const localOk = await fetch(`${prodBase}/`);
  assert.equal(localOk.status, 200);

  // Test TURN_SECRET HMAC generation
  await new Promise((resolve) => instance.server.close(resolve));
  instance = createApp({
    PORT: 0,
    NODE_ENV: 'production',
    TURN_URLS: 'turn:turn.example.com:3478',
    TURN_SECRET: 'shared-coturn-secret',
  });
  addr = await instance.start();
  prodBase = `http://127.0.0.1:${addr.port}`;
  const hmacCfg = await (await fetch(`${prodBase}/api/config`)).json();
  assert.equal(hmacCfg.hasTurn, true);
  assert.match(hmacCfg.iceServers[1].username, /^\d+:screenbeam$/);
  assert.ok(hmacCfg.iceServers[1].credential.length > 10);

  // Test TURN_URLS without credentials/secret does not falsely claim authenticated TURN
  await new Promise((resolve) => instance.server.close(resolve));
  instance = createApp({
    PORT: 0,
    NODE_ENV: 'production',
    TURN_URLS: 'turn:turn.example.com:3478',
  });
  addr = await instance.start();
  prodBase = `http://127.0.0.1:${addr.port}`;
  const anonTurnCfg = await (await fetch(`${prodBase}/api/config`)).json();
  assert.equal(anonTurnCfg.hasTurn, false);
});

test('QR code endpoint requires receiverToken, hides token from SVG, and invalidates on expiry', async () => {
  const receiver = await openWs();
  receiver.sendJson({ type: 'create-room' });
  const { code, receiverToken } = await receiver.nextMessage();

  // Valid token returns SVG with no-store and join URL without secret token
  const okRes = await fetch(`${baseUrl}/api/qr?code=${code}&t=${receiverToken}`);
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('cache-control'), 'no-store');
  assert.match(okRes.headers.get('content-type'), /image\/svg\+xml/);
  const svg = await okRes.text();
  assert.match(svg, /^<svg[\s\S]*<\/svg>\s*$/);
  assert.ok(!svg.includes(receiverToken), 'QR SVG must not leak receiverToken');

  // Missing or wrong token returns 404 (prevents room enumeration)
  assert.equal((await fetch(`${baseUrl}/api/qr?code=${code}`)).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/qr?code=${code}&t=wrongtoken`)).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/qr?code=000000&t=${receiverToken}`)).status, 404);

  // Malicious Host header rejected
  const badHost = await rawGet(instance.server.address().port, `/api/qr?code=${code}&t=${receiverToken}`, {
    Host: 'evil.com/phish?x=1',
  });
  assert.equal(badHost.status, 400);

  // Leaving invalidates QR code immediately
  receiver.sendJson({ type: 'leave' });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal((await fetch(`${baseUrl}/api/qr?code=${code}&t=${receiverToken}`)).status, 404);

  await closeWs(receiver);
});

test('rejects malformed or oversized ICE candidate signals', async () => {
  const receiver = await openWs();
  const sharer = await openWs();

  receiver.sendJson({ type: 'create-room' });
  const { code } = await receiver.nextMessage();
  sharer.sendJson({ type: 'join-room', code });
  await sharer.nextMessage();
  await receiver.nextMessage();

  // Oversized candidate string
  sharer.sendJson({
    type: 'signal',
    signal: { candidate: { candidate: 'a'.repeat(3000), sdpMid: '0', sdpMLineIndex: 0 } },
  });
  const err1 = await sharer.nextMessage();
  assert.equal(err1.type, 'error');

  // Invalid sdpMLineIndex
  sharer.sendJson({
    type: 'signal',
    signal: { candidate: { candidate: 'candidate:1 1 udp 2122260223 127.0.0.1 9999 typ host', sdpMid: '0', sdpMLineIndex: 99 } },
  });
  const err2 = await sharer.nextMessage();
  assert.equal(err2.type, 'error');

  // Valid candidate passes through
  sharer.sendJson({
    type: 'signal',
    signal: { candidate: { candidate: 'candidate:1 1 udp 2122260223 127.0.0.1 9999 typ host', sdpMid: '0', sdpMLineIndex: 0 } },
  });
  const relayed = await receiver.nextMessage();
  assert.equal(relayed.type, 'signal');
  assert.equal(relayed.from, 'sharer');

  await closeWs(sharer);
  await closeWs(receiver);
});

test('unexpected receiver disconnect enters grace window and notifies sharer', async () => {
  const receiver = await openWs();
  const sharer = await openWs();

  receiver.sendJson({ type: 'create-room' });
  const { code } = await receiver.nextMessage();
  sharer.sendJson({ type: 'join-room', code });
  await sharer.nextMessage();
  await receiver.nextMessage();

  // Abrupt close without leave
  await closeWs(receiver);
  const reconnecting = await sharer.nextMessage();
  assert.equal(reconnecting.type, 'peer-reconnecting');
  assert.equal(reconnecting.role, 'receiver');

  // Wait past RECONNECT_GRACE_MS (2000ms in test config)
  const disconnected = await sharer.nextMessage(3500);
  assert.equal(disconnected.type, 'peer-disconnected');
  assert.equal(disconnected.reason, 'timeout');

  await closeWs(sharer);
});
