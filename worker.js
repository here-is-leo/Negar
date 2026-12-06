// ═══════════════════════════════════════════════════════════
// Negar Relay Worker — Cloudflare Workers + Durable Objects
// پیام‌ها رمزنگاری‌شده‌اند؛ این سرور هیچ محتوایی را نمی‌فهمد.
// ═══════════════════════════════════════════════════════════

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // اتصال WebSocket به اتاق
    if (url.pathname.startsWith('/ws/')) {
      const roomId = url.pathname.slice(4);
      // شناسه اتاق = 40 کاراکتر هگز
      if (!/^[a-f0-9]{40}$/i.test(roomId)) {
        return new Response('Invalid room id', { status: 400 });
      }
      const id = env.ROOMS.idFromName(roomId);
      const room = env.ROOMS.get(id);
      return room.fetch(request);
    }

    if (url.pathname === '/health') {
      return new Response('ok', {
        headers: { 'Access-Control-Allow-Origin': '*' }
      });
    }

    return new Response('Negar Relay', { status: 200 });
  }
};

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.rate = new Map(); // ws -> { count, resetAt }
  }

  async fetch(request) {
    const upgrade = request.headers.get('Upgrade');
    if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
      return new Response('Expected Upgrade: websocket', { status: 426 });
    }

    const [client, server] = Object.values(new WebSocketPair());

    // ✅ Hibernation API: DO در حالت بیکاری «خواب» می‌رود و Duration مصرف نمی‌کند
    this.ctx.acceptWebSocket(server);

    // پاسخ خودکار به keepalive بدون بیدارکردن DO
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('ping', 'pong')
    );

    return new Response(null, { status: 101, webSocket: client });
  }

  // این متد خودکار توسط Cloudflare وقتی پیامی می‌رسد فراخوانی می‌شود
  async webSocketMessage(ws, message) {
    try {
      // محدودیت نرخ: ۱۰۰ پیام در ثانیه برای هر سوکت
      const now = Date.now();
      let r = this.rate.get(ws);
      if (!r || now > r.resetAt) {
        r = { count: 0, resetAt: now + 1000 };
        this.rate.set(ws, r);
      }
      r.count++;
      if (r.count > 100) {
        try { ws.close(1008, 'Rate limit'); } catch (e) {}
        return;
      }

      // محدودیت اندازه پیام (حداکثر ۱ مگابایت)
      if (typeof message !== 'string' || message.length > 1024 * 1024) {
        try { ws.close(1009, 'Too large'); } catch (e) {}
        return;
      }

      // Relay به سایر سوکت‌های همان اتاق — بدون هیچ پردازش محتوا
      for (const socket of this.ctx.getWebSockets()) {
        if (socket === ws) continue;
        try { socket.send(message); } catch (e) {}
      }
    } catch (e) {
      // سرور نباید هرگز کرش کند
    }
  }

  async webSocketClose(ws, code, reason) {
    this.rate.delete(ws);
    try { ws.close(code, reason); } catch (e) {}
  }

  async webSocketError(ws, error) {
    this.rate.delete(ws);
    try { ws.close(1011, 'Internal'); } catch (e) {}
  }
}
