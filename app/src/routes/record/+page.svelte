<script lang="ts">
  import { onMount } from "svelte";
  import { api } from "$lib/client";

  type Card = { id: string; text: string };
  type Snapshot = { id: string; title: string; createdAt: string; cards: Card[] };
  type RecordingSessionSummary = {
    id: string;
    title: string;
    createdAt: string;
    cardCount: number;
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

  const cards = $derived(snapshot?.cards ?? []);
  const currentCard = $derived(cards[current]);
  const nextCard = $derived(cards[current + 1]);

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

  async function importScript() {
    await attempt(async () => {
      const created: Snapshot = await api(COLLECTION, { title, script });
      script = "";
      title = "";
      current = 0;
      present(created);
      await refreshRecordingSessions();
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
      present(await api(`${COLLECTION}/${id}`));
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

  const saveCard = () => applyToCurrentCard({ op: "edit", text: draft });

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
  <h1 class="text-2xl font-semibold">Narration recorder</h1>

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
          <button class="rounded border px-3 py-1" onclick={splitAtCursor}>Split at cursor</button>
          <button class="rounded border px-3 py-1" onclick={() => move(-1)} disabled={current === 0}>
            Move card up
          </button>
          <button
            class="rounded border px-3 py-1"
            onclick={() => move(1)}
            disabled={current >= cards.length - 1}
          >
            Move card down
          </button>
          <button
            class="rounded border px-3 py-1"
            onclick={mergeNext}
            disabled={!nextCard}
          >
            Merge with next
          </button>
        </div>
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
