<script lang="ts">
  import { onMount } from "svelte";
  import { api } from "$lib/client";
  import ModeSwitcher from "$lib/components/shell/ModeSwitcher.svelte";

  type Card = { id: string; text: string };
  type Snapshot = { id: string; title: string; createdAt: string; cards: Card[] };
  type RecordingSessionSummary = {
    id: string;
    title: string;
    createdAt: string;
    cardCount: number;
  };
  type Take = {
    id: string;
    cardId: string;
    scriptSnapshot: string;
    durationMs?: number;
    createdAt: string;
  };
  type CardState = {
    cardId: string;
    selectedTakeId?: string;
    snapshotDiffers: boolean;
  };
  type Capabilities = {
    available: boolean;
    microphone: "granted" | "denied" | "undetermined" | "restricted" | "unknown";
    canCapture: boolean;
    format: { sampleRate: number; channels: number; bitDepth: number };
    helperVersion?: string;
  };

  const COLLECTION = "/api/narration/recording-sessions";

  let recordingSessions = $state<RecordingSessionSummary[]>([]);
  let snapshot = $state<Snapshot | undefined>(undefined);
  let current = $state(0);
  let title = $state("");
  let script = $state("");
  let draft = $state("");
  let error = $state("");
  let editEl = $state<HTMLTextAreaElement | undefined>(undefined);
  let capabilities = $state<Capabilities | undefined>(undefined);
  let takesByCard = $state<Record<string, Take[]>>({});
  let cardStates = $state<CardState[]>([]);
  // Bumped whenever the Selection set may have changed, to bust the preview
  // audio cache so the preview always reflects the current Selections.
  let assemblyRevision = $state(0);
  // The id of the Card a recording started on, or undefined when idle. The Take
  // stays bound to this Card even if the reading position is flipped.
  let recordingCardId = $state<string | undefined>(undefined);

  const cards = $derived(snapshot?.cards ?? []);
  const currentCard = $derived(cards[current]);
  const nextCard = $derived(cards[current + 1]);
  const recording = $derived(recordingCardId !== undefined);
  const currentTakes = $derived(
    currentCard ? (takesByCard[currentCard.id] ?? []) : [],
  );
  const stateByCard = $derived(
    Object.fromEntries(cardStates.map((state) => [state.cardId, state])),
  );
  const currentState = $derived(
    currentCard ? stateByCard[currentCard.id] : undefined,
  );
  // Export is gated: every Card must have a Selection. The Cards without one are
  // named by their reading position so the narrator knows which to record.
  const missingSelections = $derived(
    cards
      .map((card, index) => ({ card, index }))
      .filter(({ card }) => !stateByCard[card.id]?.selectedTakeId)
      .map(({ index }) => index + 1),
  );
  const canExport = $derived(cards.length > 0 && missingSelections.length === 0);
  const assembledUrl = $derived(
    snapshot ? `${COLLECTION}/${snapshot.id}/assembled` : "",
  );

  async function refreshRecordingSessions() {
    recordingSessions = await api(COLLECTION);
  }

  function present(next: Snapshot, keepCardId?: string) {
    snapshot = next;
    const index = keepCardId
      ? next.cards.findIndex((card) => card.id === keepCardId)
      : -1;
    current = index >= 0 ? index : Math.min(current, next.cards.length - 1);
    if (current < 0) current = 0;
    draft = next.cards[current]?.text ?? "";
  }

  async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
    error = "";
    try {
      return await work();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Something went wrong";
    }
  }

  // Apply a structural edit to the current Card and keep the reading position on
  // it afterwards (its id survives edit/split/merge/reorder).
  async function applyToCurrentCard(op: Record<string, unknown>) {
    if (!snapshot || !currentCard) return;
    const id = currentCard.id;
    await attempt(async () =>
      present(await api(`${COLLECTION}/${snapshot!.id}`, { ...op, cardId: id }), id),
    );
  }

  async function refreshCapabilities() {
    if (!snapshot) return;
    capabilities = await api(`${COLLECTION}/${snapshot.id}/capabilities`);
  }

  async function refreshTakes() {
    if (!snapshot) return;
    const payload: { takesByCard: Record<string, Take[]>; states: CardState[] } =
      await api(`${COLLECTION}/${snapshot.id}/takes`);
    takesByCard = payload.takesByCard;
    cardStates = payload.states;
    assemblyRevision += 1;
  }

  // Explicitly choose which Take is a Card's Selection. Recording a new Take
  // never does this on its own once a Selection exists; this is the deliberate
  // change.
  async function chooseTake(cardId: string, takeId: string) {
    if (!snapshot) return;
    await attempt(async () => {
      await api(`${COLLECTION}/${snapshot!.id}`, { op: "select", cardId, takeId });
      await refreshTakes();
    });
  }

  async function startRecording() {
    if (!snapshot || !currentCard) return;
    const cardId = currentCard.id;
    await attempt(async () => {
      await api(`${COLLECTION}/${snapshot!.id}`, { op: "record.start", cardId });
      recordingCardId = cardId;
    });
  }

  async function stopRecording() {
    if (!snapshot) return;
    await attempt(async () => {
      await api(`${COLLECTION}/${snapshot!.id}`, { op: "record.stop" });
      recordingCardId = undefined;
      await refreshTakes();
    });
  }

  // An explicit, user-initiated request for microphone access. Never called on
  // its own; it prompts the OS once and refreshes the capability state. It does
  // not start a recording.
  async function allowMicrophone() {
    if (!snapshot) return;
    await attempt(async () => {
      capabilities = await api(`${COLLECTION}/${snapshot!.id}`, {
        op: "permission.request",
      });
    });
  }

  async function importScript() {
    await attempt(async () => {
      const created: Snapshot = await api(COLLECTION, { title, script });
      script = "";
      title = "";
      current = 0;
      recordingCardId = undefined;
      present(created);
      await refreshRecordingSessions();
      await refreshCapabilities();
      await refreshTakes();
    });
  }

  async function importFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!/\.(txt|md)$/i.test(file.name)) {
      error = "Import a .txt or .md file";
      input.value = "";
      return;
    }
    script = await file.text();
    title = file.name.replace(/\.(txt|md)$/i, "");
    input.value = "";
    await importScript();
  }

  async function openRecordingSession(id: string) {
    await attempt(async () => {
      current = 0;
      recordingCardId = undefined;
      present(await api(`${COLLECTION}/${id}`));
      await refreshCapabilities();
      await refreshTakes();
    });
  }

  function goPrevious() {
    if (current > 0) current -= 1;
    draft = currentCard?.text ?? "";
  }

  function goNext() {
    if (current < cards.length - 1) current += 1;
    draft = currentCard?.text ?? "";
  }

  // Saving an edit updates the Card text and must immediately refresh the
  // per-Card Selection state so the snapshot-difference warning appears right
  // away — never only after reopening the session.
  const saveCard = async () => {
    await applyToCurrentCard({ op: "edit", text: draft });
    await refreshTakes();
  };

  function move(delta: number) {
    const order = cards.map((card) => card.id);
    const target = current + delta;
    if (target < 0 || target >= order.length) return;
    [order[current], order[target]] = [order[target], order[current]];
    return applyToCurrentCard({ op: "reorder", order });
  }

  const mergeNext = () =>
    nextCard ? applyToCurrentCard({ op: "merge" }) : undefined;

  const splitAtCursor = () =>
    applyToCurrentCard({ op: "split", offset: editEl?.selectionStart ?? 0 });

  onMount(refreshRecordingSessions);
</script>

<svelte:head><title>Narration recorder</title></svelte:head>

<main class="mx-auto max-w-3xl space-y-8 p-6">
  <div class="flex items-center justify-between">
    <h1 class="text-2xl font-semibold">Narration recorder</h1>
    <div class="w-80"><ModeSwitcher /></div>
  </div>

  <section aria-label="Import a script" class="space-y-3 rounded-lg border p-4">
    <h2 class="text-lg font-medium">Import a script</h2>
    <label class="block text-sm font-medium" for="title">Title</label>
    <input
      id="title"
      class="w-full rounded border px-2 py-1"
      bind:value={title}
      placeholder="Untitled"
    />
    <label class="block text-sm font-medium" for="script">Script</label>
    <textarea
      id="script"
      class="h-32 w-full rounded border px-2 py-1 font-mono text-sm"
      bind:value={script}
      placeholder="Paste your script. Blank lines separate cards."
    ></textarea>
    <div class="flex items-center gap-3">
      <button
        class="rounded bg-black px-3 py-1 text-white disabled:opacity-40"
        onclick={importScript}
        disabled={!script.trim()}
      >
        Import script
      </button>
      <label class="text-sm font-medium" for="file">Import a .txt or .md file</label>
      <input id="file" type="file" accept=".txt,.md" onchange={importFile} />
    </div>
  </section>

  {#if error}
    <p role="alert" class="text-sm text-red-600">{error}</p>
  {/if}

  {#if snapshot}
    <section aria-label="Reading" class="space-y-4 rounded-lg border p-4">
      <div class="flex items-center justify-between">
        <h2 class="text-lg font-medium">{snapshot.title}</h2>
        <p role="status" aria-label="Reading position">
          Card {current + 1} of {cards.length}
        </p>
      </div>

      <article aria-label="Current card" class="whitespace-pre-wrap rounded bg-gray-50 p-6 text-xl">
        {currentCard?.text ?? ""}
      </article>

      <aside aria-label="Next card" class="whitespace-pre-wrap rounded border border-dashed p-3 text-sm text-gray-500">
        {#if nextCard}
          Next up: {nextCard.text}
        {:else}
          Next up: (end of script)
        {/if}
      </aside>

      <div class="flex gap-2">
        <button class="rounded border px-3 py-1" onclick={goPrevious} disabled={current === 0}>
          Previous card
        </button>
        <button
          class="rounded border px-3 py-1"
          onclick={goNext}
          disabled={current >= cards.length - 1}
        >
          Next card
        </button>
      </div>

      <div class="space-y-3 rounded border p-3" aria-label="Recording controls">
        {#if capabilities && !capabilities.canCapture}
          <p role="status" aria-label="Capture status" class="text-sm text-amber-700">
            {#if !capabilities.available}
              The audio capture helper is unavailable. You can still read and flip cards.
            {:else if capabilities.microphone === "undetermined"}
              Allow microphone access to record. You can still read and flip cards.
            {:else}
              Microphone access is {capabilities.microphone}. Allow Boring Video
              Studio to use the microphone in System Settings → Privacy &amp;
              Security → Microphone, then reopen this session. You can still read
              and flip cards.
            {/if}
          </p>
          {#if capabilities.available && capabilities.microphone === "undetermined"}
            <button class="rounded border px-3 py-1" onclick={allowMicrophone}>
              Allow microphone
            </button>
          {/if}
        {/if}

        <div class="flex items-center gap-2">
          {#if recording}
            <button
              class="rounded bg-red-600 px-3 py-1 text-white"
              onclick={stopRecording}
            >
              Stop recording
            </button>
            <span
              role="status"
              aria-label="Recording status"
              class="text-sm text-red-700"
            >
              Recording card {cards.findIndex((c) => c.id === recordingCardId) + 1}…
            </span>
          {:else}
            <button
              class="rounded bg-black px-3 py-1 text-white disabled:opacity-40"
              onclick={startRecording}
              disabled={!capabilities?.canCapture}
            >
              Record card
            </button>
          {/if}
        </div>

        {#if currentState?.snapshotDiffers}
          <p
            role="status"
            aria-label="Snapshot difference"
            class="text-sm text-amber-700"
          >
            This card's text has changed since the selected take was recorded.
            Keep it or record a new take.
          </p>
        {/if}

        {#if currentTakes.length}
          <ul aria-label="Takes" class="space-y-2">
            {#each currentTakes as take, index (take.id)}
              {@const selected = currentState?.selectedTakeId === take.id}
              <li class="space-y-1">
                <div class="flex items-center gap-2">
                <span class="text-sm">Take {index + 1}</span>
                <audio
                  controls
                  aria-label={`Take ${index + 1} playback`}
                  src={`${COLLECTION}/${snapshot.id}/takes/${take.id}/audio`}
                ></audio>
                {#if selected}
                  <span
                    aria-label={`Take ${index + 1} selected`}
                    class="rounded bg-green-100 px-2 py-0.5 text-xs text-green-800"
                  >
                    Selected
                  </span>
                {:else}
                  <button
                    class="rounded border px-2 py-0.5 text-xs"
                    aria-label={`Use take ${index + 1}`}
                    onclick={() => chooseTake(currentCard!.id, take.id)}
                  >
                    Use this take
                  </button>
                {/if}
                </div>
                <p
                  class="whitespace-pre-wrap text-xs text-gray-500"
                  aria-label={`Take ${index + 1} script snapshot`}
                >
                  Read: {take.scriptSnapshot}
                </p>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="text-sm text-gray-500">No takes yet for this card.</p>
        {/if}
      </div>

      <div class="space-y-3 rounded border p-3" aria-label="Assembled narration">
        <h3 class="text-sm font-medium">Assembled narration</h3>
        {#if canExport}
          <audio
            controls
            aria-label="Assembled narration preview"
            src={`${assembledUrl}?v=${assemblyRevision}`}
          ></audio>
          <a
            class="inline-block rounded bg-black px-3 py-1 text-sm text-white"
            aria-label="Export narration"
            href={`${assembledUrl}?download=1&v=${assemblyRevision}`}
            download
          >
            Export WAV
          </a>
          <p class="text-xs text-gray-500">
            The preview and the exported WAV are the same audio.
          </p>
        {:else}
          <p
            role="status"
            aria-label="Export blocked"
            class="text-sm text-amber-700"
          >
            {#if cards.length === 0}
              Import a script to assemble narration.
            {:else}
              Record a selection for
              {missingSelections.map((n) => `Card ${n}`).join(", ")}
              before exporting.
            {/if}
          </p>
        {/if}
      </div>

      <div class="space-y-2">
        <label class="block text-sm font-medium" for="edit">Edit current card</label>
        <textarea
          id="edit"
          bind:this={editEl}
          class="h-24 w-full rounded border px-2 py-1 font-mono text-sm"
          bind:value={draft}
        ></textarea>
        <div class="flex flex-wrap gap-2">
          <button class="rounded border px-3 py-1" onclick={saveCard}>Save card</button>
          <button
            class="rounded border px-3 py-1 disabled:opacity-40"
            onclick={splitAtCursor}
            disabled={recording}
          >
            Split at cursor
          </button>
          <button
            class="rounded border px-3 py-1 disabled:opacity-40"
            onclick={() => move(-1)}
            disabled={recording || current === 0}
          >
            Move card up
          </button>
          <button
            class="rounded border px-3 py-1 disabled:opacity-40"
            onclick={() => move(1)}
            disabled={recording || current >= cards.length - 1}
          >
            Move card down
          </button>
          <button
            class="rounded border px-3 py-1 disabled:opacity-40"
            onclick={mergeNext}
            disabled={recording || !nextCard}
          >
            Merge with next
          </button>
        </div>
        {#if recording}
          <p class="text-xs text-gray-500">
            Structural edits are paused while recording. Flipping cards stays
            available and never changes the take.
          </p>
        {/if}
      </div>
    </section>
  {/if}

  <section aria-label="Recording sessions" class="space-y-2 rounded-lg border p-4">
    <h2 class="text-lg font-medium">Recording sessions</h2>
    {#if recordingSessions.length === 0}
      <p class="text-sm text-gray-500">No sessions yet.</p>
    {:else}
      <ul class="space-y-1">
        {#each recordingSessions as item (item.id)}
          <li>
            <button class="text-left underline" onclick={() => openRecordingSession(item.id)}>
              Open {item.title} ({item.cardCount} cards)
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</main>
