import { afterEach, expect, test, vi } from "vitest";
import { ConversationStream } from "../src/lib/conversation.svelte";

// One conversation as the UI follows it: its snapshot from a first read, then
// from the server's event stream, never overwritten by an older read.

type Snapshot = { id: string; revision: string; status: string; entries: unknown[] };
const snapshot = (revision: string, status = "idle"): Snapshot => ({ id: "c1", revision, status, entries: [] });

class FakeEventSource {
  static last: FakeEventSource | undefined;
  onopen?: () => void;
  onerror?: () => void;
  onmessage?: (event: { data: string }) => void;
  closed = false;
  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
  close() {
    this.closed = true;
  }
  push(next: Snapshot) {
    this.onmessage?.({ data: JSON.stringify({ snapshot: next }) });
  }
}

/** A server whose GET of the conversation answers when the test says so. */
function server() {
  const reads: ((value: Snapshot) => void)[] = [];
  const posts: { url: string; body: unknown }[] = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { method: string; body?: string }) => {
      if (init.method === "GET") {
        const value = await new Promise<Snapshot>((resolve) => reads.push(resolve));
        return new Response(JSON.stringify(value));
      }
      posts.push({ url, body: init.body && JSON.parse(init.body) });
      return new Response(JSON.stringify(snapshot("patched")));
    }),
  );
  const answer = async (value: Snapshot) => {
    await vi.waitFor(() => expect(reads.length).toBeGreaterThan(0));
    reads.shift()!(value);
  };
  return { answer, posts };
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeEventSource.last = undefined;
});

test("reads the snapshot, then follows the event stream", async () => {
  const { answer } = server();
  const seen: string[] = [];
  const stream = new ConversationStream("c1", { onsnapshot: (s) => seen.push(s.revision) });
  const connecting = stream.connect();
  expect(stream.connection).toBe("connecting");
  await answer(snapshot("1"));
  await connecting;
  expect(stream.snapshot?.revision).toBe("1");
  expect(FakeEventSource.last?.url).toBe("/api/conversations/c1/events");
  FakeEventSource.last!.onopen?.();
  expect(stream.connection).toBe("connected");
  FakeEventSource.last!.push(snapshot("2", "running"));
  expect(stream.snapshot?.revision).toBe("2");
  expect(stream.busy).toBe(true);
  FakeEventSource.last!.onerror?.();
  expect(stream.connection).toBe("reconnecting");
  expect(seen).toEqual(["1", "2"]);
});

test("a read that started before a stream update does not overwrite it", async () => {
  const { answer } = server();
  const stream = new ConversationStream("c1");
  const connecting = stream.connect();
  await answer(snapshot("1"));
  await connecting;
  const refreshing = stream.refresh();
  FakeEventSource.last!.push(snapshot("3"));
  await answer(snapshot("2"));
  await refreshing;
  expect(stream.snapshot?.revision).toBe("3");
});

test("nothing arrives after it is closed", async () => {
  const { answer } = server();
  const seen: string[] = [];
  const stream = new ConversationStream("c1", { onsnapshot: (s) => seen.push(s.revision) });
  const connecting = stream.connect();
  stream.close();
  await answer(snapshot("1"));
  await connecting;
  expect(stream.snapshot).toBeUndefined();
  expect(FakeEventSource.last).toBeUndefined();
  expect(seen).toEqual([]);
});

test("sends messages, steers, stops and selects a model through the conversation's API", async () => {
  const { answer, posts } = server();
  const stream = new ConversationStream("c1");
  const connecting = stream.connect();
  await answer(snapshot("1"));
  await connecting;
  const sending = stream.send("Hello");
  await answer(snapshot("4"));
  await sending;
  expect(stream.snapshot?.revision).toBe("4");
  const stopping = stream.action("stop");
  await answer(snapshot("5"));
  await stopping;
  const steering = stream.steer("m1");
  await answer(snapshot("6"));
  await steering;
  await stream.selectModel({ providerId: "p", modelId: "m" });
  expect(stream.snapshot?.revision).toBe("patched");
  expect(posts.map((p) => p.url)).toEqual([
    "/api/conversations/c1/messages",
    "/api/conversations/c1/stop",
    "/api/conversations/c1/messages/m1/steer",
    "/api/conversations/c1",
  ]);
  expect(posts[0].body).toMatchObject({ content: "Hello" });
  expect(posts[3].body).toEqual({ providerId: "p", modelId: "m" });
});
