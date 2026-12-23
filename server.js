'use strict';

const crypto = require('crypto');
const http = require('http');
const path = require('path');
const express = require('express');
const QRCode = require('qrcode');
const { WebSocketServer, WebSocket } = require('ws');

function createApp(overrides = {}) {
  const env = { ...process.env, ...overrides };

  const PORT = env.PORT !== undefined && env.PORT !== '' ? Number(env.PORT) : 3000;
  const HOST = env.HOST || '0.0.0.0';
  const IS_PROD = env.NODE_ENV === 'production';
  const ENFORCE_HTTPS = env.ENFORCE_HTTPS
    ? env.ENFORCE_HTTPS === 'true'
    : IS_PROD;
  const TRUST_PROXY = parseTrustProxy(env.TRUST_PROXY, IS_PROD ? 1 : false);

  const CODE_TTL_MS = Math.max(1000, Number(env.CODE_TTL_MS) || (Number(env.CODE_TTL_MINUTES) || 10) * 60 * 1000);
  const MAX_WRONG_ATTEMPTS = Math.max(1, Number(env.MAX_WRONG_ATTEMPTS) || 5);
  const LOCKOUT_MS = Math.max(1000, Number(env.LOCKOUT_MS) || (Number(env.LOCKOUT_MINUTES) || 5) * 60 * 1000);
  const ATTEMPT_WINDOW_MS = Math.max(LOCKOUT_MS, (Number(env.ATTEMPT_WINDOW_MINUTES) || 15) * 60 * 1000);
  const RECONNECT_GRACE_MS = Math.max(
    500,
    Number(env.RECONNECT_GRACE_MS) || (Number(env.RECONNECT_GRACE_SECONDS) || 45) * 1000
  );
  const HEARTBEAT_INTERVAL_MS = Math.max(1000, Number(env.HEARTBEAT_INTERVAL_MS) || 25000);
  const SWEEP_INTERVAL_MS = Math.max(500, Number(env.SWEEP_INTERVAL_MS) || 30000);
  const MAX_ROOMS = Math.max(1, Number(env.MAX_ROOMS) || 1000);
  const MAX_ROOMS_PER_IP = Math.max(1, Number(env.MAX_ROOMS_PER_IP) || 20);
  const MAX_SIGNAL_BYTES = 64 * 1024;
  const MSG_RATE_LIMIT = 120; // messages per 10 seconds per socket
  const MSG_RATE_WINDOW_MS = 10000;

  const app = express();
  app.disable('x-powered-by');
  if (TRUST_PROXY !== false) {
    app.set('trust proxy', TRUST_PROXY);
  }

  // Security headers and HTTPS enforcement in production
  app.use((req, res, next) => {
    const isHealth = req.path === '/health' || req.path === '/healthz';
    const isLocal = isLocalHostname(req.hostname);

    if (ENFORCE_HTTPS && !isHealth && !isLocal && !isHttpsRequest(req)) {
      const host = req.headers.host;
      if (host) {
        return res.redirect(301, `https://${host}${req.originalUrl}`);
      }
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'display-capture=(self), fullscreen=(self)');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' blob: data:",
        "media-src 'self' blob:",
        "connect-src 'self' ws: wss:",
        "font-src 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ')
    );

    if (IS_PROD && !isLocal && isHttpsRequest(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    next();
  });

  // In-memory state (no database required)
  const rooms = new Map(); // code -> Room
  const failedAttempts = new Map(); // ip -> { count, firstAttemptAt, lockedUntil }
  const socketRateState = new WeakMap(); // ws -> { count, windowStart }

  const healthHandler = (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      uptime: Math.floor(process.uptime()),
      activeRooms: rooms.size,
    });
  };
  app.get('/health', healthHandler);
  app.get('/healthz', healthHandler);

  app.get('/api/config', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const iceConfig = buildIceServers(env);
    res.json({
      iceServers: iceConfig.iceServers,
      hasTurn: iceConfig.hasTurn,
      codeTtlSeconds: Math.round(CODE_TTL_MS / 1000),
      maxWrongAttempts: MAX_WRONG_ATTEMPTS,
      reconnectGraceSeconds: Math.round(RECONNECT_GRACE_MS / 1000),
    });
  });

  // Authenticated QR SVG endpoint: requires the room's receiverToken to prevent code enumeration.
  // The QR payload itself encodes ONLY the public join link (never the secret token).
  app.get('/api/qr', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const code = normalizeCode(req.query.code);
    const token = typeof req.query.t === 'string' ? req.query.t : '';
    if (!code || !token) {
      return res.status(404).json({ error: 'QR code not available' });
    }

    const room = rooms.get(code);
    if (!room || (!room.receiver && !room.receiverGraceTimer)) {
      return res.status(404).json({ error: 'QR code not available' });
    }
    if (!safeTokenEqual(room.receiverToken, token)) {
      return res.status(404).json({ error: 'QR code not available' });
    }
    if (!room.sharer && !room.sharerGraceTimer && room.expiresAt && Date.now() >= room.expiresAt) {
      destroyRoom(code, 'expired');
      return res.status(410).json({ error: 'Code expired' });
    }

    const host = sanitizeHostHeader(req.headers.host);
    if (!host) {
      return res.status(400).json({ error: 'Invalid host header' });
    }
    const proto = isHttpsRequest(req) ? 'https' : 'http';
    const joinUrl = `${proto}://${host}/?mode=share&code=${code}`;

    try {
      const svg = await QRCode.toString(joinUrl, {
        type: 'svg',
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 260,
        color: {
          dark: '#111317',
          light: '#ffffff',
        },
      });
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.send(svg);
    } catch {
      res.status(500).json({ error: 'Could not generate QR code' });
    }
  });

  const publicDir = path.join(__dirname, 'public');
  app.use(
    express.static(publicDir, {
      extensions: ['html'],
      maxAge: 0,
      etag: true,
      setHeaders: (res, filePath) => {
        if (/\.(html|js|css)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );

  // Fallback to SPA entry for clean routes
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path === '/ws') {
      return next();
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_SIGNAL_BYTES,
  });

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    // Protect against cross-site WebSocket hijacking when Origin header is present
    const origin = req.headers.origin;
    if (origin && !isAllowedOrigin(origin, req.headers.host)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  function sendJson(ws, payload) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send errors on closing sockets
    }
  }

  function generateCode() {
    for (let i = 0; i < 100; i += 1) {
      const code = crypto.randomInt(0, 1000000).toString().padStart(6, '0');
      if (!rooms.has(code)) return code;
    }
    throw new Error('Could not allocate unique room code');
  }

  function generateToken() {
    return crypto.randomBytes(24).toString('hex');
  }

  function countRoomsForIp(ip) {
    let count = 0;
    for (const room of rooms.values()) {
      if (room.creatorIp === ip) count += 1;
    }
    return count;
  }

  function clearRoomTimers(room) {
    if (room.expiryTimer) {
      clearTimeout(room.expiryTimer);
      room.expiryTimer = null;
    }
    if (room.receiverGraceTimer) {
      clearTimeout(room.receiverGraceTimer);
      room.receiverGraceTimer = null;
    }
    if (room.sharerGraceTimer) {
      clearTimeout(room.sharerGraceTimer);
      room.sharerGraceTimer = null;
    }
  }

  function destroyRoom(code, reason) {
    const room = rooms.get(code);
    if (!room) return;
    clearRoomTimers(room);
    rooms.delete(code);

    if (reason === 'expired') {
      if (room.receiver) {
        sendJson(room.receiver, { type: 'code-expired', code });
        room.receiver.meta = null;
      }
      if (room.sharer) {
        sendJson(room.sharer, { type: 'peer-disconnected', role: 'receiver', reason: 'expired' });
        room.sharer.meta = null;
      }
    }
  }

  function scheduleExpiry(room) {
    if (room.expiryTimer) {
      clearTimeout(room.expiryTimer);
      room.expiryTimer = null;
    }
    room.expiresAt = Date.now() + CODE_TTL_MS;
    room.expiryTimer = setTimeout(() => {
      // Only expire unused codes (no active sharer and no sharer reconnecting)
      if (!room.sharer && !room.sharerGraceTimer) {
        destroyRoom(room.code, 'expired');
      }
    }, CODE_TTL_MS);
    if (room.expiryTimer.unref) room.expiryTimer.unref();
  }

  function cancelExpiry(room) {
    if (room.expiryTimer) {
      clearTimeout(room.expiryTimer);
      room.expiryTimer = null;
    }
    room.expiresAt = null;
  }

  function checkRateLimit(ip) {
    const now = Date.now();
    const record = failedAttempts.get(ip);
    if (!record) return { blocked: false, remaining: MAX_WRONG_ATTEMPTS, retryAfterSeconds: 0 };

    if (record.lockedUntil && record.lockedUntil > now) {
      return {
        blocked: true,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((record.lockedUntil - now) / 1000)),
      };
    }

    if (record.lockedUntil && record.lockedUntil <= now) {
      failedAttempts.delete(ip);
      return { blocked: false, remaining: MAX_WRONG_ATTEMPTS, retryAfterSeconds: 0 };
    }

    if (now - record.firstAttemptAt > ATTEMPT_WINDOW_MS) {
      failedAttempts.delete(ip);
      return { blocked: false, remaining: MAX_WRONG_ATTEMPTS, retryAfterSeconds: 0 };
    }

    return {
      blocked: false,
      remaining: Math.max(0, MAX_WRONG_ATTEMPTS - record.count),
      retryAfterSeconds: 0,
    };
  }

  function recordFailedAttempt(ip) {
    const now = Date.now();
    let record = failedAttempts.get(ip);
    if (!record || now - record.firstAttemptAt > ATTEMPT_WINDOW_MS || (record.lockedUntil && record.lockedUntil <= now)) {
      record = { count: 0, firstAttemptAt: now, lockedUntil: 0 };
      failedAttempts.set(ip, record);
    }

    record.count += 1;
    if (record.count >= MAX_WRONG_ATTEMPTS) {
      record.lockedUntil = now + LOCKOUT_MS;
      return {
        locked: true,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(LOCKOUT_MS / 1000)),
      };
    }

    return {
      locked: false,
      remaining: Math.max(0, MAX_WRONG_ATTEMPTS - record.count),
      retryAfterSeconds: 0,
    };
  }

  function detachSocketFromRoom(ws, { intentional }) {
    const meta = ws.meta;
    if (!meta) return;
    ws.meta = null;

    const room = rooms.get(meta.code);
    if (!room) return;

    if (meta.role === 'receiver' && room.receiver === ws) {
      room.receiver = null;
      if (intentional) {
        if (room.sharer) {
          sendJson(room.sharer, { type: 'peer-disconnected', role: 'receiver', reason: 'left' });
          room.sharer.meta = null;
        }
        destroyRoom(room.code, 'left');
      } else {
        // Hold room briefly so receiver can reconnect after a blip
        if (room.sharer) {
          sendJson(room.sharer, {
            type: 'peer-reconnecting',
            role: 'receiver',
            graceSeconds: Math.round(RECONNECT_GRACE_MS / 1000),
          });
        }
        room.receiverGraceTimer = setTimeout(() => {
          room.receiverGraceTimer = null;
          if (!room.receiver) {
            if (room.sharer) {
              sendJson(room.sharer, { type: 'peer-disconnected', role: 'receiver', reason: 'timeout' });
              room.sharer.meta = null;
            }
            destroyRoom(room.code, 'timeout');
          }
        }, RECONNECT_GRACE_MS);
        if (room.receiverGraceTimer.unref) room.receiverGraceTimer.unref();
      }
    } else if (meta.role === 'sharer' && room.sharer === ws) {
      room.sharer = null;
      if (intentional) {
        room.sharerToken = null;
        if (room.sharerGraceTimer) {
          clearTimeout(room.sharerGraceTimer);
          room.sharerGraceTimer = null;
        }
        if (room.receiver) {
          scheduleExpiry(room);
          sendJson(room.receiver, {
            type: 'peer-disconnected',
            role: 'sharer',
            reason: 'left',
            expiresAt: room.expiresAt,
          });
        } else if (!room.receiverGraceTimer) {
          destroyRoom(room.code, 'empty');
        }
      } else {
        if (room.receiver) {
          sendJson(room.receiver, {
            type: 'peer-reconnecting',
            role: 'sharer',
            graceSeconds: Math.round(RECONNECT_GRACE_MS / 1000),
          });
        }
        room.sharerGraceTimer = setTimeout(() => {
          room.sharerGraceTimer = null;
          if (!room.sharer) {
            room.sharerToken = null;
            if (room.receiver) {
              scheduleExpiry(room);
              sendJson(room.receiver, {
                type: 'peer-disconnected',
                role: 'sharer',
                reason: 'timeout',
                expiresAt: room.expiresAt,
              });
            } else if (!room.receiverGraceTimer) {
              destroyRoom(room.code, 'empty');
            }
          }
        }, RECONNECT_GRACE_MS);
        if (room.sharerGraceTimer.unref) room.sharerGraceTimer.unref();
      }
    }
  }

  function isSocketRateAllowed(ws) {
    const now = Date.now();
    let state = socketRateState.get(ws);
    if (!state || now - state.windowStart > MSG_RATE_WINDOW_MS) {
      state = { count: 0, windowStart: now };
      socketRateState.set(ws, state);
    }
    state.count += 1;
    return state.count <= MSG_RATE_LIMIT;
  }

  wss.on('connection', (ws, req) => {
    const ip = getClientIp(req, TRUST_PROXY);
    ws.isAlive = true;
    ws.meta = null;
    ws.clientIp = ip;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (raw, isBinary) => {
      if (isBinary) {
        sendJson(ws, { type: 'error', message: 'Binary signaling messages are not supported.' });
        return;
      }

      if (!isSocketRateAllowed(ws)) {
        sendJson(ws, { type: 'error', message: 'Too many requests. Please slow down.' });
        return;
      }

      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid signaling message.' });
        return;
      }

      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
        sendJson(ws, { type: 'error', message: 'Malformed signaling message.' });
        return;
      }

      handleMessage(ws, msg);
    });

    ws.on('close', () => {
      detachSocketFromRoom(ws, { intentional: false });
    });

    ws.on('error', () => {
      detachSocketFromRoom(ws, { intentional: false });
    });
  });

  function handleMessage(ws, msg) {
    switch (msg.type) {
      case 'create-room': {
        detachSocketFromRoom(ws, { intentional: true });

        if (rooms.size >= MAX_ROOMS) {
          sendJson(ws, {
            type: 'error',
            message: 'The server is busy right now. Please try again shortly.',
          });
          return;
        }
        if (countRoomsForIp(ws.clientIp) >= MAX_ROOMS_PER_IP) {
          sendJson(ws, {
            type: 'error',
            message: 'Too many active receiver screens from this network. Close an old one and try again.',
          });
          return;
        }

        let code;
        try {
          code = generateCode();
        } catch {
          sendJson(ws, { type: 'error', message: 'Could not generate a room code. Please try again.' });
          return;
        }

        const receiverToken = generateToken();
        const room = {
          code,
          creatorIp: ws.clientIp,
          receiver: ws,
          receiverToken,
          sharer: null,
          sharerToken: null,
          createdAt: Date.now(),
          expiresAt: null,
          expiryTimer: null,
          receiverGraceTimer: null,
          sharerGraceTimer: null,
        };
        rooms.set(code, room);
        scheduleExpiry(room);

        ws.meta = { code, role: 'receiver' };
        sendJson(ws, {
          type: 'room-created',
          code,
          receiverToken,
          expiresAt: room.expiresAt,
        });
        return;
      }

      case 'resume-room': {
        const code = normalizeCode(msg.code);
        const token = typeof msg.token === 'string' ? msg.token : '';
        const role = msg.role;
        if (!code || !token || (role !== 'receiver' && role !== 'sharer')) {
          sendJson(ws, { type: 'resume-failed', reason: 'invalid' });
          return;
        }

        const room = rooms.get(code);
        if (!room) {
          sendJson(ws, { type: 'resume-failed', reason: 'not-found' });
          return;
        }

        if (role === 'receiver') {
          if (!safeTokenEqual(room.receiverToken, token)) {
            sendJson(ws, { type: 'resume-failed', reason: 'unauthorized' });
            return;
          }
          if (room.receiver && room.receiver !== ws) {
            const old = room.receiver;
            old.meta = null;
            old.close(4001, 'Replaced by resumed session');
          }
          if (room.receiverGraceTimer) {
            clearTimeout(room.receiverGraceTimer);
            room.receiverGraceTimer = null;
          }
          room.receiver = ws;
          ws.meta = { code, role: 'receiver' };
          const hasSharer = Boolean(room.sharer || room.sharerGraceTimer);
          sendJson(ws, {
            type: 'room-resumed',
            code,
            role: 'receiver',
            expiresAt: room.expiresAt,
            hasPeer: Boolean(room.sharer),
            peerReconnecting: Boolean(!room.sharer && room.sharerGraceTimer),
          });
          if (room.sharer) {
            sendJson(room.sharer, { type: 'peer-resumed', role: 'receiver' });
          } else if (!hasSharer && !room.expiryTimer) {
            scheduleExpiry(room);
          }
          return;
        }

        // role === 'sharer'
        if (!room.sharerToken || !safeTokenEqual(room.sharerToken, token)) {
          sendJson(ws, { type: 'resume-failed', reason: 'unauthorized' });
          return;
        }
        if (room.sharer && room.sharer !== ws) {
          const old = room.sharer;
          old.meta = null;
          old.close(4001, 'Replaced by resumed session');
        }
        if (room.sharerGraceTimer) {
          clearTimeout(room.sharerGraceTimer);
          room.sharerGraceTimer = null;
        }
        room.sharer = ws;
        ws.meta = { code, role: 'sharer' };
        cancelExpiry(room);
        sendJson(ws, {
          type: 'room-resumed',
          code,
          role: 'sharer',
          hasPeer: Boolean(room.receiver),
          peerReconnecting: Boolean(!room.receiver && room.receiverGraceTimer),
        });
        if (room.receiver) {
          sendJson(room.receiver, { type: 'peer-resumed', role: 'sharer' });
        }
        return;
      }

      case 'join-room': {
        const rate = checkRateLimit(ws.clientIp);
        if (rate.blocked) {
          sendJson(ws, {
            type: 'join-error',
            reason: 'rate-limited',
            retryAfterSeconds: rate.retryAfterSeconds,
            message: `Too many wrong codes. Try again in ${formatWait(rate.retryAfterSeconds)}.`,
          });
          return;
        }

        const code = normalizeCode(msg.code);
        if (!code) {
          sendJson(ws, {
            type: 'join-error',
            reason: 'invalid-format',
            message: 'Enter the 6-digit code shown on the receiving screen.',
          });
          return;
        }

        const room = rooms.get(code);
        if (!room || (!room.receiver && !room.receiverGraceTimer)) {
          const result = recordFailedAttempt(ws.clientIp);
          if (result.locked) {
            sendJson(ws, {
              type: 'join-error',
              reason: 'rate-limited',
              retryAfterSeconds: result.retryAfterSeconds,
              message: `Too many wrong codes. Try again in ${formatWait(result.retryAfterSeconds)}.`,
            });
          } else {
            sendJson(ws, {
              type: 'join-error',
              reason: 'wrong-code',
              remainingAttempts: result.remaining,
              message:
                result.remaining === 1
                  ? 'Code not found or expired. 1 attempt left before a short pause.'
                  : `Code not found or expired. Check the screen and try again (${result.remaining} attempts left).`,
            });
          }
          return;
        }

        // Check lazy expiration for unused rooms
        if (!room.sharer && !room.sharerGraceTimer && room.expiresAt && Date.now() >= room.expiresAt) {
          destroyRoom(code, 'expired');
          sendJson(ws, {
            type: 'join-error',
            reason: 'expired',
            message: 'That code has expired. Ask the receiving screen for a new code.',
          });
          return;
        }

        // Enforce strictly one sharer per code
        if (room.sharer || room.sharerGraceTimer) {
          sendJson(ws, {
            type: 'join-error',
            reason: 'code-in-use',
            message: 'Someone is already sharing to this screen. Disconnect them first or use a new code.',
          });
          return;
        }

        detachSocketFromRoom(ws, { intentional: true });
        failedAttempts.delete(ws.clientIp);

        const sharerToken = generateToken();
        room.sharer = ws;
        room.sharerToken = sharerToken;
        cancelExpiry(room);
        ws.meta = { code, role: 'sharer' };

        sendJson(ws, {
          type: 'room-joined',
          code,
          sharerToken,
          peerReconnecting: Boolean(!room.receiver && room.receiverGraceTimer),
        });
        if (room.receiver) {
          sendJson(room.receiver, { type: 'sharer-joined', code });
        }
        return;
      }

      case 'kick-sharer': {
        const meta = ws.meta;
        if (!meta || meta.role !== 'receiver') return;
        const room = rooms.get(meta.code);
        if (!room || room.receiver !== ws) return;

        if (room.sharerGraceTimer) {
          clearTimeout(room.sharerGraceTimer);
          room.sharerGraceTimer = null;
        }
        if (room.sharer) {
          const oldSharer = room.sharer;
          room.sharer = null;
          oldSharer.meta = null;
          sendJson(oldSharer, {
            type: 'peer-disconnected',
            role: 'receiver',
            reason: 'kicked',
          });
        }
        room.sharerToken = null;
        scheduleExpiry(room);
        sendJson(ws, { type: 'sharer-cleared', expiresAt: room.expiresAt });
        return;
      }

      case 'leave': {
        detachSocketFromRoom(ws, { intentional: true });
        return;
      }

      case 'signal': {
        const peer = getPairedPeer(ws);
        if (!peer) {
          sendJson(ws, { type: 'error', message: 'The other device is not connected.' });
          return;
        }
        const { signal } = msg;
        if (!isValidSignal(signal)) {
          sendJson(ws, { type: 'error', message: 'Invalid WebRTC signaling payload.' });
          return;
        }
        sendJson(peer, {
          type: 'signal',
          from: ws.meta.role,
          signal,
        });
        return;
      }

      case 'stream-meta': {
        const peer = getPairedPeer(ws);
        if (!peer) return;
        const meta = sanitizeStreamMeta(msg.meta);
        if (!meta) return;
        sendJson(peer, {
          type: 'stream-meta',
          from: ws.meta.role,
          meta,
        });
        return;
      }

      case 'request-offer': {
        const peer = getPairedPeer(ws);
        if (!peer || ws.meta.role !== 'receiver') return;
        sendJson(peer, {
          type: 'request-offer',
          iceRestart: Boolean(msg.iceRestart),
        });
        return;
      }

      case 'ping': {
        sendJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      default:
        sendJson(ws, { type: 'error', message: 'Unknown signaling action.' });
    }
  }

  function getPairedPeer(ws) {
    if (!ws.meta) return null;
    const room = rooms.get(ws.meta.code);
    if (!room) return null;
    if (ws.meta.role === 'receiver' && room.receiver === ws) return room.sharer;
    if (ws.meta.role === 'sharer' && room.sharer === ws) return room.receiver;
    return null;
  }

  // Heartbeat to keep connections alive through proxies and clear dead sockets
  const heartbeatTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }
  }, HEARTBEAT_INTERVAL_MS);
  if (heartbeatTimer.unref) heartbeatTimer.unref();

  // Sweep stale rate-limit records and any overdue unused rooms
  const sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [ip, record] of failedAttempts.entries()) {
      const expiredLock = record.lockedUntil && record.lockedUntil <= now;
      const expiredWindow = !record.lockedUntil && now - record.firstAttemptAt > ATTEMPT_WINDOW_MS;
      if (expiredLock || expiredWindow) {
        failedAttempts.delete(ip);
      }
    }
    for (const [code, room] of rooms.entries()) {
      if (!room.sharer && !room.sharerGraceTimer && room.expiresAt && now >= room.expiresAt) {
        destroyRoom(code, 'expired');
      }
    }
  }, SWEEP_INTERVAL_MS);
  if (sweepTimer.unref) sweepTimer.unref();

  server.on('close', () => {
    clearInterval(heartbeatTimer);
    clearInterval(sweepTimer);
    for (const room of rooms.values()) {
      clearRoomTimers(room);
    }
    rooms.clear();
    failedAttempts.clear();
    wss.close();
  });

  function start() {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(PORT, HOST, () => {
        server.removeListener('error', reject);
        resolve(server.address());
      });
    });
  }

  return { app, server, wss, start, rooms, failedAttempts };
}

function normalizeCode(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const cleaned = String(value).replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned)) return null;
  return cleaned;
}

function safeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isValidSignal(signal) {
  if (!signal || typeof signal !== 'object') return false;
  if (signal.type === 'offer' || signal.type === 'answer') {
    return typeof signal.sdp === 'string' && signal.sdp.length > 0 && signal.sdp.length <= 50000;
  }
  if (signal.candidate && typeof signal.candidate === 'object') {
    if (typeof signal.candidate.candidate !== 'string' || signal.candidate.candidate.length > 2048) {
      return false;
    }
    if (
      signal.candidate.sdpMid !== undefined &&
      signal.candidate.sdpMid !== null &&
      (typeof signal.candidate.sdpMid !== 'string' || signal.candidate.sdpMid.length > 128)
    ) {
      return false;
    }
    if (
      signal.candidate.sdpMLineIndex !== undefined &&
      signal.candidate.sdpMLineIndex !== null &&
      (typeof signal.candidate.sdpMLineIndex !== 'number' || !Number.isInteger(signal.candidate.sdpMLineIndex) || signal.candidate.sdpMLineIndex < 0 || signal.candidate.sdpMLineIndex > 64)
    ) {
      return false;
    }
    return true;
  }
  if (signal.candidate === null) {
    return true;
  }
  return false;
}

function sanitizeHostHeader(hostHeader) {
  if (typeof hostHeader !== 'string') return null;
  const trimmed = hostHeader.trim();
  if (!trimmed || trimmed.length > 255) return null;
  // Allow hostnames, IPv4, bracketed IPv6, and optional :port — reject path/query/scheme injection
  if (!/^(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(:\d{1,5})?$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function sanitizeStreamMeta(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const allowedKinds = new Set(['idle', 'screen', 'video', 'photo', 'photo-transfer', 'video-transfer']);
  const kind = allowedKinds.has(raw.kind) ? raw.kind : 'idle';
  const hasAudio = Boolean(raw.hasAudio);
  const label = typeof raw.label === 'string' ? raw.label.slice(0, 120) : '';
  const streamId = typeof raw.streamId === 'string' ? raw.streamId.slice(0, 120) : '';
  return { kind, hasAudio, label, streamId };
}

function parseTrustProxy(value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return 1;
  if (value === 'false') return false;
  const num = Number(value);
  if (Number.isInteger(num) && num >= 0) return num;
  return value;
}

function isLocalHostname(hostname) {
  if (!hostname) return false;
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

function isHttpsRequest(req) {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function isAllowedOrigin(origin, hostHeader) {
  if (!hostHeader) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host.toLowerCase() === hostHeader.toLowerCase();
  } catch {
    return false;
  }
}

function getClientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) {
        if (typeof trustProxy === 'number' && trustProxy > 0) {
          const idx = Math.max(0, parts.length - trustProxy);
          return parts[idx];
        }
        return parts[0];
      }
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

function formatWait(seconds) {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const mins = Math.ceil(seconds / 60);
  return `${mins} minute${mins === 1 ? '' : 's'}`;
}

function parseUrlList(value) {
  if (!value || typeof value !== 'string') return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function buildIceServers(env) {
  const stunUrls = parseUrlList(env.STUN_URLS);
  const iceServers = [
    {
      urls: stunUrls.length > 0 ? stunUrls : ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'],
    },
  ];

  const turnUrls = parseUrlList(env.TURN_URLS || env.TURN_URL);
  let hasTurn = false;

  if (turnUrls.length > 0) {
    const turnSecret = env.TURN_SECRET;
    const turnUsername = env.TURN_USERNAME;
    const turnCredential = env.TURN_CREDENTIAL;

    if (turnSecret) {
      const ttl = Math.max(60, Number(env.TURN_TTL_SECONDS) || 3600);
      const expiry = Math.floor(Date.now() / 1000) + ttl;
      const username = `${expiry}:screenbeam`;
      const credential = crypto.createHmac('sha1', turnSecret).update(username).digest('base64');
      iceServers.push({ urls: turnUrls, username, credential });
      hasTurn = true;
    } else if (turnUsername && turnCredential) {
      iceServers.push({ urls: turnUrls, username: turnUsername, credential: turnCredential });
      hasTurn = true;
    } else {
      iceServers.push({ urls: turnUrls });
      hasTurn = false;
    }
  }

  return { iceServers, hasTurn };
}

if (require.main === module) {
  const instance = createApp();
  const port = Number(process.env.PORT) || 3000;
  instance
    .start()
    .then(() => {
      const mode = process.env.NODE_ENV === 'production' ? 'production' : 'development';
      console.log(`ScreenBeam server listening on port ${port} (${mode})`);
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });

  const shutdown = () => {
    instance.server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { createApp, buildIceServers, normalizeCode, isAllowedOrigin };
