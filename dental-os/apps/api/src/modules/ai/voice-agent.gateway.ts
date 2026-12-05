import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { env } from '../../config/env';
import { VoiceAgentService } from './voice-agent.service';

export const VOICE_SOCKET_PATH = '/api/v1/ai/voice';
/** ~1 s of 16 kHz PCM is 32 KB; anything much larger isn't microphone audio. */
const MAX_FRAME_BYTES = 64 * 1024;
const IDLE_MS = 60_000;

/**
 * The browser side of a voice call: a WebSocket on the API's own HTTP server at
 * /api/v1/ai/voice?ticket=… . The ticket is one-time and short-lived (POST /ai/voice/ticket, signed
 * in staff only), so no access token travels in a URL. Binary frames carry audio both ways
 * (16 kHz PCM in, 24 kHz PCM out); text frames carry small JSON control messages.
 */
@Injectable()
export class VoiceAgentGateway implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(VoiceAgentGateway.name);
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false });

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly voice: VoiceAgentService,
  ) {}

  onApplicationBootstrap() {
    const server = this.adapterHost.httpAdapter?.getHttpServer() as Server | undefined;
    server?.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== VOICE_SOCKET_PATH) return; // not ours (another upgrade handler may take it)
      void this.accept(req, socket, head, url.searchParams.get('ticket') ?? '');
    });
  }

  onApplicationShutdown() {
    for (const client of this.wss.clients) client.close(1001, 'Server shutting down');
    this.wss.close();
  }

  private reject(socket: Duplex, status: number, message: string) {
    socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  }

  private async accept(req: IncomingMessage, socket: Duplex, head: Buffer, ticketId: string) {
    // Browsers always send Origin on WebSockets: only the portal's own origins may open a call.
    const origins = env().CORS_ORIGINS.split(',').map((o) => o.trim());
    if (!req.headers.origin || !origins.includes(req.headers.origin)) return this.reject(socket, 403, 'Forbidden');
    if (!this.voice.enabled) return this.reject(socket, 503, 'Service Unavailable');
    const ticket = await this.voice.redeemTicket(ticketId).catch(() => null);
    if (!ticket) return this.reject(socket, 401, 'Unauthorized');

    this.wss.handleUpgrade(req, socket, head, (ws) => void this.run(ws, ticket));
  }

  private async run(ws: WebSocket, ticket: Awaited<ReturnType<VoiceAgentService['redeemTicket']>> & object) {
    let call: Awaited<ReturnType<VoiceAgentService['startCall']>> = null;
    let ended = false;
    let idle: NodeJS.Timeout | undefined;
    const touch = () => {
      clearTimeout(idle);
      idle = setTimeout(() => call?.hangUp(), IDLE_MS);
    };

    // Attach listeners first; audio arriving before the AI session is ready is dropped.
    ws.on('message', (data: RawData, isBinary: boolean) => {
      touch();
      if (isBinary) {
        const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
        if (buf.length % 2 === 0) call?.audio(buf);
        return;
      }
      try {
        const msg = JSON.parse(data.toString()) as { type?: string; text?: unknown };
        if (msg.type === 'text' && typeof msg.text === 'string') call?.text(msg.text);
        else if (msg.type === 'hangup') call?.hangUp();
      } catch {
        /* ignore malformed control messages */
      }
    });
    ws.on('close', () => {
      ended = true;
      clearTimeout(idle);
      call?.hangUp();
    });
    ws.on('error', (err) => this.logger.warn(`Voice socket error: ${err.message}`));

    call = await this.voice.startCall(ticket, {
      sendAudio: (pcm) => {
        if (ws.readyState === ws.OPEN) ws.send(pcm, { binary: true });
      },
      sendEvent: (e) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(e));
      },
      close: () => {
        clearTimeout(idle);
        if (ws.readyState === ws.OPEN) ws.close(1000, 'Call ended');
      },
    });
    if (call && ended) call.hangUp(); // the browser left while the AI session was opening
    else touch();
  }
}
