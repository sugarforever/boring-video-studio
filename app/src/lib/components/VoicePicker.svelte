<script lang="ts">
  import { Check, LoaderCircle, Play, RotateCw } from "@lucide/svelte";
  import Button from "$lib/components/ui/button/button.svelte";
  import Input from "$lib/components/ui/input/input.svelte";
  import NativeSelect from "$lib/components/ui/native-select/native-select.svelte";
  import { api } from "$lib/client";
  import type { PublicVoice } from "$lib/contracts";

  // The Voice picker: a Synthesis Provider's Voices, the account's own first,
  // filtered by language, kind and name. Listing never synthesizes; Audition
  // synthesizes one sentence only when pressed, and the backend keeps it
  // (.scratch/speech-models/issues/06-voice-picker-with-audition.md).

  let {
    providerId,
    modelId,
    voiceId,
    sample = "",
    onchoose,
  }: {
    providerId: string;
    modelId: string;
    voiceId: string;
    /** The sentence to audition, such as a Production's first Narration sentence. */
    sample?: string;
    onchoose: (voiceId: string) => void;
  } = $props();

  const KINDS: [string, string][] = [
    ["", "All kinds"],
    ["cloned", "Cloned"],
    ["generated", "Generated"],
    ["system", "System"],
  ];
  const SAMPLES: [RegExp, string][] = [
    [/^Chinese|Cantonese|Mandarin/i, "你好，这是一段试听，听听这个声音合不合适。"],
    [/^English/i, "Hello! This is a short audition of this voice."],
    [/^Japanese/i, "こんにちは。これはこの声の試聴です。"],
    [/^Korean/i, "안녕하세요. 이 목소리의 미리 듣기입니다."],
    [/^Spanish/i, "Hola, esta es una breve prueba de esta voz."],
    [/^French/i, "Bonjour, ceci est un court essai de cette voix."],
    [/^German/i, "Hallo, dies ist eine kurze Hörprobe dieser Stimme."],
    [/^Portuguese/i, "Olá, este é um breve teste desta voz."],
  ];
  /** A sentence in the Voice's language; a Voice that names none is guessed from its name. */
  function defaultSentence(voice: PublicVoice) {
    const hint = voice.language ?? (/[一-鿿]/.test(voice.name) ? "Chinese" : "English");
    return SAMPLES.find(([pattern]) => pattern.test(hint))?.[1] ?? SAMPLES[1][1];
  }

  let voices = $state<PublicVoice[]>([]);
  let loading = $state(false);
  let error = $state("");
  let search = $state("");
  let language = $state("");
  let kind = $state("");
  let sentence = $state("");
  let auditioning = $state("");
  let playing = $state("");
  let player: HTMLAudioElement | undefined;

  async function load(refresh = false) {
    loading = true;
    error = "";
    try {
      const query = new URLSearchParams({ providerId, ...(refresh ? { refresh: "1" } : {}) });
      voices = (await api<{ voices: PublicVoice[] }>(`/api/settings/speech/voices?${query}`)).voices;
    } catch (e) {
      error = e instanceof Error ? e.message : "Could not list Voices";
    } finally {
      loading = false;
    }
  }
  // A different Provider lists its own Voices.
  $effect(() => {
    void providerId;
    void load();
  });
  $effect(() => () => player?.pause());

  const languages = $derived(
    [...new Set(voices.map((v) => v.language).filter((l): l is string => !!l))].sort(),
  );
  const shown = $derived(
    voices.filter(
      (v) =>
        (!kind || v.kind === kind) &&
        (!language || v.language === language) &&
        (!search.trim() ||
          `${v.name} ${v.id} ${v.description}`.toLowerCase().includes(search.trim().toLowerCase())),
    ),
  );
  const chosen = $derived(voices.find((v) => v.id === voiceId));

  async function audition(voice: PublicVoice) {
    if (auditioning) return;
    auditioning = voice.id;
    error = "";
    try {
      const text = sentence.trim() || sample.trim() || defaultSentence(voice);
      const { url } = await api<{ url: string }>("/api/settings/speech/auditions", {
        providerId,
        modelId,
        voiceId: voice.id,
        text,
      });
      player?.pause();
      player = new Audio(url);
      playing = voice.id;
      player.onended = () => (playing = "");
      await player.play().catch(() => (playing = ""));
    } catch (e) {
      error = e instanceof Error ? e.message : "Could not audition this Voice";
    } finally {
      auditioning = "";
    }
  }
</script>

<div class="picker">
  <div class="current">
    <div>
      <span class="label">Voice</span>
      {#if chosen}<strong>{chosen.name}</strong> <code>{chosen.id}</code>
      {:else if voiceId}<code>{voiceId}</code>{#if !loading && voices.length}<span class="muted">
            (not in this account's Voices)</span
          >{/if}
      {:else}<span class="muted">None chosen yet</span>{/if}
    </div>
    <Button variant="ghost" size="sm" onclick={() => load(true)} disabled={loading} aria-label="Refresh Voices"
      ><RotateCw size={14} />Refresh</Button
    >
  </div>
  <div class="filters">
    <Input aria-label="Search Voices" placeholder="Search by name" bind:value={search} />
    <NativeSelect aria-label="Voice language" bind:value={language}>
      <option value="">All languages</option>
      {#each languages as l}<option value={l}>{l}</option>{/each}
    </NativeSelect>
    <NativeSelect aria-label="Voice kind" bind:value={kind}>
      {#each KINDS as [value, name]}<option {value}>{name}</option>{/each}
    </NativeSelect>
  </div>
  <label class="sentence"
    >Audition sentence<Input
      aria-label="Audition sentence"
      bind:value={sentence}
      maxlength={300}
      placeholder={sample || "A sentence in each Voice's language"}
    /></label
  >
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if loading && !voices.length}
    <p class="muted"><LoaderCircle size={14} class="animate-spin" /> Listing Voices…</p>
  {:else}
    <ul class="voices" aria-label="Voices">
      {#each shown as voice (voice.id)}
        <li class:chosen={voice.id === voiceId}>
          <div class="voice">
            <div class="title">
              <strong>{voice.name}</strong>
              <span class="kind">{voice.kind}</span>
              {#if voice.language}<span class="muted">{voice.language}</span>{/if}
            </div>
            {#if voice.name !== voice.id}<code>{voice.id}</code>{/if}
            {#if voice.description}<p class="muted">{voice.description}</p>{/if}
            {#if Object.keys(voice.extra).length}
              <details>
                <summary>Advanced</summary>
                <dl>
                  {#each Object.entries(voice.extra) as [field, value]}
                    <dt>{field}</dt>
                    <dd>{typeof value === "string" ? value : JSON.stringify(value)}</dd>
                  {/each}
                </dl>
              </details>
            {/if}
          </div>
          <div class="actions">
            <Button
              variant="outline"
              size="sm"
              onclick={() => audition(voice)}
              disabled={!!auditioning}
              aria-label={`Audition ${voice.name}`}
            >
              {#if auditioning === voice.id}<LoaderCircle size={14} class="animate-spin" />{:else}<Play
                  size={14}
                />{/if}{playing === voice.id ? "Playing" : "Audition"}
            </Button>
            {#if voice.id === voiceId}
              <span class="in-use"><Check size={14} />Chosen</span>
            {:else}
              <Button size="sm" onclick={() => onchoose(voice.id)} aria-label={`Choose ${voice.name}`}>Choose</Button>
            {/if}
          </div>
        </li>
      {:else}
        <li class="muted">No Voice matches.</li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .picker {
    display: grid;
    gap: 12px;
  }
  .current {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    font-size: 14px;
  }
  .current .label {
    font-weight: 500;
    margin-right: 8px;
  }
  .filters {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 8px;
  }
  .sentence {
    display: grid;
    gap: 6px;
    font-size: 14px;
    font-weight: 500;
  }
  .voices {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 420px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: 10px;
  }
  .voices li {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--border);
  }
  .voices li:last-child {
    border-bottom: 0;
  }
  .voices li.chosen {
    background: color-mix(in srgb, var(--primary, #2563eb) 6%, transparent);
  }
  .voice {
    display: grid;
    gap: 4px;
    min-width: 0;
    font-size: 14px;
  }
  .title {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 8px;
  }
  .kind {
    font-size: 12px;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 999px;
  }
  .actions {
    display: flex;
    flex: none;
    align-items: flex-start;
    gap: 8px;
  }
  .in-use {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 13px;
    padding: 4px 6px;
  }
  .muted {
    color: var(--muted);
  }
  p {
    margin: 0;
  }
  code {
    font-size: 12px;
    word-break: break-all;
  }
  details summary {
    cursor: pointer;
    font-size: 13px;
    color: var(--muted);
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 10px;
    margin: 6px 0 0;
    font-size: 12px;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
    word-break: break-all;
  }
  .error {
    color: var(--danger, #b91c1c);
  }
</style>
