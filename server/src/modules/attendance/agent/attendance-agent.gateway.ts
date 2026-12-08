import type { IncomingMessage } from 'node:http';
import { Logger } from '@nestjs/common';
import {
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { RawData, WebSocket } from 'ws';
import { sameKey } from '../../../core/guards/device-key.guard.js';
import { AttendanceAgentService } from './attendance-agent.service.js';

export const AGENT_WS_PATH = '/ws/attendance-agent';
export const AGENT_KEY_HEADER = 'x-agent-key';
export const AGENT_ID_HEADER = 'x-agent-id';
const AGENT_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
/**
 * Largest frame accepted from the agent. Control frames are under 2 KB; a
 * punch-batch is capped at 500 employee-days (~40 KB in practice), and the
 * node chunks uploads to stay well below this.
 */
export const AGENT_MAX_PAYLOAD_BYTES = 256 * 1024;
const HEARTBEAT_MS = 30_000;
const logger = new Logger('AttendanceAgentGateway');

/**
 * Runs during the WebSocket handshake, before any message is accepted:
 *  - Browsers always send an Origin header and the agent never does, so any
 *    Origin is refused (blocks cross-site WebSocket hijacking from a web page).
 *  - Only the Windows node, which holds ATTENDANCE_AGENT_KEY, may connect.
 *    With no key configured nobody can.
 *  - The node also names itself in `x-agent-id`. The key is what proves it;
 *    the id is not secret, but when ATTENDANCE_AGENT_ID is set only that
 *    node is let in, so a second PC holding the key can't take over the
 *    connection by mistake. The name shown in HRMS is the one checked here.
 *  - In production the connection must be TLS (wss://), either terminated
 *    here or by the reverse proxy (x-forwarded-proto: https), so the key and
 *    the punch data never cross the internet in clear text.
 */
export function verifyAgentKey(info: { req: IncomingMessage; origin?: string; secure?: boolean }): boolean {
  const remote = info.req.socket?.remoteAddress;
  if (info.origin || info.req.headers.origin) {
    logger.warn(`Rejected attendance agent connection from ${remote}: browser Origin header present.`);
    return false;
  }
  if (requireTls() && !isSecure(info)) {
    logger.warn(`Rejected attendance agent connection from ${remote}: not wss:// (TLS required).`);
    return false;
  }
  const expected = process.env.ATTENDANCE_AGENT_KEY?.trim();
  if (!expected) {
    logger.warn('ATTENDANCE_AGENT_KEY is not set: refusing attendance agent connections.');
    return false;
  }
  const header = info.req.headers[AGENT_KEY_HEADER];
  const provided = typeof header === 'string' ? header.trim() : '';
  if (!provided || !sameKey(provided, expected)) {
    logger.warn(`Rejected attendance agent connection from ${remote}: bad key.`);
    return false;
  }
  const agentId = handshakeAgentId(info.req);
  if (agentId === null) {
    logger.warn(`Rejected attendance agent connection from ${remote}: malformed ${AGENT_ID_HEADER}.`);
    return false;
  }
  const expectedId = process.env.ATTENDANCE_AGENT_ID?.trim();
  if (expectedId && agentId !== expectedId) {
    logger.warn(`Rejected attendance agent "${agentId ?? '(none)'}" from ${remote}: only "${expectedId}" is allowed.`);
    return false;
  }
  return true;
}

/** The agent id from the handshake: a string, `undefined` if absent, `null` if malformed. */
export function handshakeAgentId(req: IncomingMessage): string | undefined | null {
  const raw = req.headers[AGENT_ID_HEADER];
  if (raw === undefined) return undefined;
  const id = typeof raw === 'string' ? raw.trim() : '';
  return AGENT_ID_RE.test(id) ? id : null;
}

/** TLS is required in production unless explicitly turned off. */
function requireTls(): boolean {
  const flag = process.env.ATTENDANCE_AGENT_REQUIRE_TLS?.trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return process.env.NODE_ENV === 'production';
}

function isSecure(info: { req: IncomingMessage; secure?: boolean }): boolean {
  if (info.secure) return true;
  const proto = info.req.headers['x-forwarded-proto'];
  const first = (Array.isArray(proto) ? proto[0] : proto)?.split(',')[0]?.trim().toLowerCase();
  return first === 'https' || first === 'wss';
}

/**
 * The Windows node keeps this connection open so HR's "sync now" can reach it
 * behind the office NAT. Messages are handled here rather than with
 * @SubscribeMessage so the app's HTTP-only global guards never run on them;
 * the agent is authenticated once, at the handshake.
 */
@WebSocketGateway({
  path: AGENT_WS_PATH,
  verifyClient: verifyAgentKey,
  maxPayload: AGENT_MAX_PAYLOAD_BYTES,
  perMessageDeflate: false,
})
export class AttendanceAgentGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly heartbeats = new WeakMap<WebSocket, NodeJS.Timeout>();

  constructor(private readonly agentService: AttendanceAgentService) {}

  handleConnection(client: WebSocket, request?: IncomingMessage): void {
    const forwarded = request?.headers['x-forwarded-for'];
    const remote =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ??
      request?.socket.remoteAddress;
    this.agentService.attach(client, remote, (request && handshakeAgentId(request)) || undefined);

    let alive = true;
    client.on('pong', () => {
      alive = true;
      this.agentService.touch(client);
    });
    const timer = setInterval(() => {
      if (!alive) {
        logger.warn('Attendance agent missed a heartbeat; dropping the connection.');
        client.terminate();
        return;
      }
      alive = false;
      client.ping();
    }, HEARTBEAT_MS);
    this.heartbeats.set(client, timer);

    client.on('message', (raw: RawData) => {
      let frame: { event?: unknown; data?: unknown };
      try {
        const buf = Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as ArrayBuffer);
        frame = JSON.parse(buf.toString('utf8'));
      } catch {
        return;
      }
      if (frame && typeof frame === 'object' && typeof frame.event === 'string') {
        this.agentService.handleMessage(client, frame.event, frame.data);
      }
    });
  }

  handleDisconnect(client: WebSocket): void {
    const timer = this.heartbeats.get(client);
    if (timer) clearInterval(timer);
    this.agentService.detach(client);
  }
}
