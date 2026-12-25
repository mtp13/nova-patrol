const ROOM_CODE_RE = /^[A-Z2-9]{4}$/;
const MAX_MESSAGE_BYTES = 16384;

export class GameRoom {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async fetch(request) {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }

    const existing = this.ctx.getWebSockets();
    const taken = new Set(
      existing.map((ws) => ws.deserializeAttachment()?.role).filter(Boolean),
    );

    let role = null;
    if (!taken.has("p1")) role = "p1";
    else if (!taken.has("p2")) role = "p2";

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    if (!role) {
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({ t: "error", code: "room_full" }));
      server.close(4000, "Room full");
      return new Response(null, { status: 101, webSocket: client });
    }

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ role });
    server.send(JSON.stringify({ t: "role", role }));

    const peer = existing.find(
      (ws) => ws.deserializeAttachment()?.role !== role,
    );
    if (peer) {
      this.safeSend(peer, JSON.stringify({ t: "peer_joined", role }));
      this.safeSend(
        server,
        JSON.stringify({
          t: "peer_joined",
          role: peer.deserializeAttachment()?.role,
        }),
      );
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > MAX_MESSAGE_BYTES) {
      return;
    }
    for (const other of this.ctx.getWebSockets()) {
      if (other !== ws) this.safeSend(other, message);
    }
  }

  webSocketClose(ws) {
    const role = ws.deserializeAttachment()?.role ?? "peer";
    for (const other of this.ctx.getWebSockets()) {
      if (other !== ws) {
        this.safeSend(other, JSON.stringify({ t: "peer_left", role }));
      }
    }
  }

  webSocketError(ws) {
    this.webSocketClose(ws);
  }

  safeSend(ws, data) {
    try {
      ws.send(data);
    } catch {
      try {
        ws.close(1011, "Send failed");
      } catch {
        return;
      }
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/room\/([A-Za-z0-9]+)$/);
    if (!match) {
      return new Response("Nova Patrol relay", { status: 200 });
    }
    const code = match[1].toUpperCase();
    if (!ROOM_CODE_RE.test(code)) {
      return new Response("Invalid room code", { status: 400 });
    }
    const id = env.ROOMS.idFromName(code);
    const stub = env.ROOMS.get(id);
    return stub.fetch(request);
  },
};
