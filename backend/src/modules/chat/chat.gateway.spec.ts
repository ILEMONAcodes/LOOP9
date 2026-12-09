import { describe, expect, it, vi } from 'vitest';
import { ChatGateway } from './chat.gateway.js';

/**
 * Regression for the project-creation hang: with the Redis adapter, a dead
 * REDIS_URL made fetchSockets() never settle, and joinSocketRoom (awaited
 * inside createProject's DB transaction) stalled the request until the admin
 * client timed out. Room sync must be best-effort instead.
 */

const gatewayWith = (server: unknown): ChatGateway => {
  const g = Object.create(ChatGateway.prototype) as ChatGateway;
  (g as unknown as { server: unknown; logger: { warn: (m: string) => void } }).server = server;
  (g as unknown as { logger: { warn: (m: string) => void } }).logger = { warn: vi.fn() };
  return g;
};

describe('ChatGateway room sync (best-effort)', () => {
  it('joins sockets when the adapter answers', async () => {
    const joined: string[] = [];
    const server = {
      in: (_room: string) => ({
        fetchSockets: async () => [{ join: (room: string) => void joined.push(room) }],
      }),
    };
    await gatewayWith(server).joinSocketRoom('u1', 'r1');
    expect(joined).toEqual(['room:r1']);
  });

  it('no longer hangs when fetchSockets never settles (dead Redis)', async () => {
    vi.useFakeTimers();
    try {
      const server = {
        in: (_room: string) => ({ fetchSockets: () => new Promise(() => {}) }),
      };
      let settled = false;
      void gatewayWith(server).joinSocketRoom('u1', 'r1').then(() => {
        settled = true;
      });
      // Just under the 3s bound: still waiting.
      await vi.advanceTimersByTimeAsync(2_900);
      expect(settled).toBe(false);
      // Past the bound: resolved (with a warn) instead of hanging forever.
      await vi.advanceTimersByTimeAsync(200);
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('no-ops when the gateway has no server yet', async () => {
    await expect(gatewayWith(undefined).joinSocketRoom('u1', 'r1')).resolves.toBeUndefined();
  });
});
