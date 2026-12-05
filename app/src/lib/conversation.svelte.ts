import { api } from "$lib/client";
import type { ConversationSnapshot, ProviderSelection } from "$lib/contracts";

// One agent conversation as the UI follows it: a first read of its snapshot,
// then every update from the server's event stream. A read that started
// before a stream update is older than it and is dropped, and nothing applies
// once the stream is closed, so switching conversations never shows a stale
// one. Used by the chat page and the agent panel of each mode.

export type Connection = "connecting" | "connected" | "reconnecting";

export class ConversationStream {
  snapshot = $state<ConversationSnapshot>();
  connection = $state<Connection>("connecting");
  readonly busy = $derived(this.snapshot?.status === "running" || this.snapshot?.status === "cancelling");

  #source: EventSource | undefined;
  #closed = false;
  /** Stream updates received; a read started before one is stale. */
  #updates = 0;

  constructor(
    readonly id: string,
    private readonly options: { onsnapshot?: (snapshot: ConversationSnapshot) => void } = {},
  ) {}

  get closed() {
    return this.#closed;
  }

  #url(path = "") {
    return `/api/conversations/${this.id}${path}`;
  }

  #apply(next: ConversationSnapshot, updatesWhenStarted: number) {
    if (this.#closed || updatesWhenStarted !== this.#updates) return;
    this.snapshot = next;
    this.options.onsnapshot?.(next);
  }

  /** Read the snapshot, then follow the event stream. Rejects when the read fails. */
  async connect() {
    this.#source?.close();
    this.connection = "connecting";
    await this.refresh();
    if (this.#closed) return;
    const source = (this.#source = new EventSource(this.#url("/events")));
    source.onopen = () => {
      if (!this.#closed) this.connection = "connected";
    };
    source.onerror = () => {
      if (!this.#closed) this.connection = "reconnecting";
    };
    source.onmessage = (event) => {
      if (this.#closed) return;
      this.#updates++;
      this.#apply(JSON.parse(event.data).snapshot, this.#updates);
    };
  }

  /** Stop following the stream, as when the network goes away; `connect()` resumes. */
  pause() {
    this.#source?.close();
    if (!this.#closed) this.connection = "reconnecting";
  }

  /** Read the snapshot again. */
  async refresh() {
    const started = this.#updates;
    this.#apply(await api<ConversationSnapshot>(this.#url()), started);
  }

  /** Send a message: it runs now, or waits in the queue while the agent works. */
  async send(content: string) {
    await api(this.#url("/messages"), { content, requestId: crypto.randomUUID() });
    await this.refresh();
  }

  /** Let a queued message guide the current run. */
  async steer(submissionId: string) {
    await api(this.#url(`/messages/${submissionId}/steer`), {});
    await this.refresh();
  }

  async action(name: "stop" | "acknowledge") {
    await api(this.#url(`/${name}`), {});
    await this.refresh();
  }

  async selectModel(selection: ProviderSelection) {
    const started = this.#updates;
    this.#apply(await api<ConversationSnapshot>(this.#url(), selection, "PATCH"), started);
  }

  close() {
    this.#closed = true;
    this.#source?.close();
  }
}
