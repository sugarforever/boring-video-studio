import type { ConversationSnapshot } from "$lib/contracts";

// Keep a view current while an agent writes the files it shows: refresh soon
// after the agent's run moves, then often while it works and rarely otherwise.

export type PollingIntervals = {
  /** Between refreshes while the agent works, and while it does not (ms). */
  busy: number;
  idle: number;
  /** After the agent's run moves, and after it finishes (ms). */
  afterMove: number;
  afterFinish?: number;
};

export class AgentPolling {
  /** Whether the agent is working, from its latest activity. */
  busy = $state(false);
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = true;

  constructor(
    private readonly refresh: () => Promise<void>,
    private readonly intervals: PollingIntervals,
  ) {}

  #schedule(delay: number) {
    clearTimeout(this.#timer);
    if (this.#stopped) return;
    this.#timer = setTimeout(async () => {
      await this.refresh();
      this.#schedule(this.busy ? this.intervals.busy : this.intervals.idle);
    }, delay);
  }

  /** Refresh after `delay`, then keep polling. */
  start(delay = 0) {
    this.#stopped = false;
    this.#schedule(delay);
  }

  stop() {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  /** The agent's conversation changed: note whether it works, and refresh soon unless stopped. */
  activity(snapshot: Pick<ConversationSnapshot, "status">) {
    const busy = snapshot.status === "running" || snapshot.status === "cancelling";
    const finished = this.busy && !busy;
    this.busy = busy;
    this.#schedule(finished ? (this.intervals.afterFinish ?? this.intervals.afterMove) : this.intervals.afterMove);
  }
}
