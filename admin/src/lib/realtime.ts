import { useCallback, useEffect, useRef, useState } from "react";

/** Change signals relayed by /api/events (see app/api/events/route.ts). */
export type RealtimeEvent =
  | { type: "ready" }
  | { type: "chat"; roomId: string | null }
  | { type: "presence" };

export type RealtimeListener = (event: RealtimeEvent) => void;

/** Retry delay after the stream was refused (e.g. backend down); normal drops reconnect via SSE `retry`. */
const REOPEN_AFTER_MS = 30_000;

/**
 * One EventSource per tab. `connected` turns true once the backend sockets are up; callers
 * use it to slow their polling down, and keep polling as the fallback when it is false.
 */
export function useEventStream(url: string) {
  const listeners = useRef(new Set<RealtimeListener>());
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let source: EventSource | null = null;
    let reopen: number | undefined;

    const dispatch = (e: MessageEvent<string>) => {
      try {
        const event = JSON.parse(e.data) as RealtimeEvent;
        listeners.current.forEach((listener) => listener(event));
      } catch {
        // Ignore malformed frames.
      }
    };

    const open = () => {
      source = new EventSource(url);
      source.addEventListener("ready", () => setConnected(true));
      source.addEventListener("chat", dispatch);
      source.addEventListener("presence", dispatch);
      source.onerror = () => {
        setConnected(false);
        // CLOSED = the server refused the stream; the browser won't retry on its own.
        if (source?.readyState === EventSource.CLOSED) {
          source.close();
          reopen = window.setTimeout(open, REOPEN_AFTER_MS);
        }
      };
    };

    open();
    return () => {
      window.clearTimeout(reopen);
      source?.close();
    };
  }, [url]);

  const subscribe = useCallback((listener: RealtimeListener) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  return { connected, subscribe };
}
