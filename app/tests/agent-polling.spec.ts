import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AgentPolling } from "../src/lib/agent-polling.svelte";

// A view the agent writes to refreshes soon after the agent moves, often while
// it works and rarely otherwise.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const intervals = { busy: 1000, idle: 5000, afterMove: 300, afterFinish: 100 };
const running = { status: "running" } as const;
const idle = { status: "idle" } as const;

test("refreshes often while the agent works and rarely otherwise", async () => {
  const refresh = vi.fn(async () => {});
  const polling = new AgentPolling(refresh, intervals);
  polling.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(4999);
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(refresh).toHaveBeenCalledTimes(2);

  polling.activity(running);
  expect(polling.busy).toBe(true);
  await vi.advanceTimersByTimeAsync(300);
  expect(refresh).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1000);
  expect(refresh).toHaveBeenCalledTimes(4);
  polling.stop();
});

test("refreshes right after the agent finishes", async () => {
  const refresh = vi.fn(async () => {});
  const polling = new AgentPolling(refresh, intervals);
  polling.start(60000);
  polling.activity(running);
  polling.activity(idle);
  expect(polling.busy).toBe(false);
  await vi.advanceTimersByTimeAsync(100);
  expect(refresh).toHaveBeenCalledTimes(1);
  polling.stop();
});

test("once stopped, activity does not restart it", async () => {
  const refresh = vi.fn(async () => {});
  const polling = new AgentPolling(refresh, intervals);
  polling.start();
  polling.stop();
  polling.activity(running);
  await vi.advanceTimersByTimeAsync(10000);
  expect(refresh).not.toHaveBeenCalled();
});
