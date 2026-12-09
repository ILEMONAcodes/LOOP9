import { io, type Socket } from "socket.io-client";
import { apiFetch } from "@/lib/api/server";
import { ApiError } from "@/lib/api/errors";
import { readTokens } from "@/lib/session";
import type { RealtimeEvent } from "@/lib/realtime";

/**
 * Server-Sent Events relay (limits.md #13). The browser never talks to the backend: this
 * handler opens the backend's Socket.IO namespaces with the session's access token and
 * forwards slim change signals. Clients refetch through the existing routes on a signal.
 *
 * A stream is closed after STREAM_TTL_MS so the next EventSource reconnect runs with a fresh
 * (possibly rotated) access token and a revoked session is noticed.
 */

const SOCKET_ORIGIN = (process.env.API_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const STREAM_TTL_MS = 10 * 60 * 1000;
const HEARTBEAT_MS = 25 * 1000;

export async function GET(request: Request) {
  try {
    // Validates the session and refreshes/stores tokens before the stream starts.
    await apiFetch("/auth/me");
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 502;
    return new Response(null, { status: status === 401 ? 401 : 502 });
  }
  const { at } = await readTokens();
  if (!at) return new Response(null, { status: 401 });

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const write = (chunk: string) => {
        if (!closed) controller.enqueue(encoder.encode(chunk));
      };
      const send = (event: RealtimeEvent) => write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);

      const sockets: Socket[] = ["/chat", "/presence"].map((ns) =>
        io(`${SOCKET_ORIGIN}${ns}`, {
          auth: { token: at },
          transports: ["websocket"],
          reconnection: false,
          timeout: 10_000,
        }),
      );
      const [chat, presence] = sockets;

      chat.on("message:new", (m: { room_id?: string }) => send({ type: "chat", roomId: m?.room_id ?? null }));
      chat.on("message:read", (m: { roomId?: string }) => send({ type: "chat", roomId: m?.roomId ?? null }));
      chat.on("message:deleted", (m: { roomId?: string }) => send({ type: "chat", roomId: m?.roomId ?? null }));
      chat.on("member:added", (m: { roomId?: string }) => send({ type: "chat", roomId: m?.roomId ?? null }));
      chat.on("member:removed", (m: { roomId?: string }) => send({ type: "chat", roomId: m?.roomId ?? null }));
      presence.on("presence:update", () => send({ type: "presence" }));

      let ready = 0;
      for (const s of sockets) {
        s.on("connect", () => {
          if (++ready === sockets.length) send({ type: "ready" });
        });
        // A refused handshake or a dropped backend connection ends the stream; the client
        // falls back to polling and EventSource retries after the `retry` delay.
        s.on("connect_error", () => cleanup());
        s.on("disconnect", () => cleanup());
      }

      const heartbeat = setInterval(() => write(": ping\n\n"), HEARTBEAT_MS);
      const ttl = setTimeout(() => cleanup(), STREAM_TTL_MS);

      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        clearTimeout(ttl);
        request.signal.removeEventListener("abort", cleanup);
        for (const s of sockets) {
          s.removeAllListeners();
          s.disconnect();
        }
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      };
      request.signal.addEventListener("abort", cleanup);

      write("retry: 5000\n\n");
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
