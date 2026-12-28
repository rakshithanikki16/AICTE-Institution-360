'use strict';

const { WebSocketServer } = require('ws');
const jwt = require('jsonwebtoken');
const config = require('./config');
const db = require('./db');
const cases = require('./services/cases');
const { COOKIE_NAME } = require('./middleware/auth');

/**
 * WebSocket chat for case rooms.
 *
 * Access rules enforced on the socket handshake (not only in the browser):
 *   - a valid JWT cookie is required
 *   - EXECUTIVE_OFFICER and ADMIN are rejected (close code 4403)
 *   - the user must already be a participant of the requested case
 *
 * Messages are append-only: there is no edit or delete path.
 */

const sockets = new Map(); // caseId -> Set<WebSocket>

function parseCookie(header) {
  if (!header) return null;
  const match = header.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return match ? decodeURIComponent(match.slice(COOKIE_NAME.length + 1)) : null;
}

function broadcast(caseId, payload) {
  const set = sockets.get(caseId);
  if (!set) return;
  const data = JSON.stringify(payload);
  for (const ws of set) {
    if (ws.readyState === ws.OPEN) ws.send(data);
  }
}

function attach(server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    let user = null;
    try {
      const token = parseCookie(req.headers.cookie);
      if (token) {
        const payload = jwt.verify(token, config.jwtSecret);
        const u = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub);
        if (u && u.status === 'ACTIVE') user = u;
      }
    } catch { /* anonymous */ }

    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    // HARD RULE: executives and admins never get case chat.
    if (!cases.canAccessCases(user)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const caseId = url.searchParams.get('caseId');
    if (!caseId || !cases.isParticipant(caseId, user.id)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.user = user;
      ws.caseId = caseId;
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    const { caseId, user } = ws;
    if (!sockets.has(caseId)) sockets.set(caseId, new Set());
    sockets.get(caseId).add(ws);

    ws.send(JSON.stringify({ type: 'presence', caseId, user: user.name }));

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type !== 'message' || typeof msg.body !== 'string') return;
      const body = msg.body.trim().slice(0, 4000);
      if (!body) return;

      // Re-check the hard rule on every write.
      if (!cases.canAccessCases(ws.user) || !cases.isParticipant(caseId, ws.user.id)) {
        ws.close(4403, 'Not permitted');
        return;
      }

      const out = cases.addMessage(ws.user, caseId, body);
      if (out.forbidden) return;

      broadcast(caseId, {
        type: 'message',
        message: {
          id: out.id,
          kind: 'USER',
          body,
          created_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
          user_id: ws.user.id,
          sender_name: ws.user.name,
        },
      });
    });

    ws.on('close', () => {
      const set = sockets.get(caseId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) sockets.delete(caseId);
      }
    });
  });

  return wss;
}

module.exports = { attach, broadcast };
