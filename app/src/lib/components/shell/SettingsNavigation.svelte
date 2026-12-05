<script lang="ts">
  import {
    ArrowLeft,
    Cpu,
    BookOpen,
    AudioLines,
  } from "@lucide/svelte";
  let { active }: { active: string } = $props();
  const items = [
    { id: "providers", name: "Providers", icon: Cpu },
    { id: "speech", name: "Speech", icon: AudioLines },
    { id: "skills", name: "Skills", icon: BookOpen },
  ];
</script>

<aside class="settings-navigation">
  <a class="settings-back" href="/"
    ><ArrowLeft size={18} />Back to conversations</a
  >
  <nav aria-label="Settings categories">
    {#each items as item}<a
        href={`/settings/${item.id}`}
        class:active={active === item.id}
        aria-current={active === item.id ? "page" : undefined}
        ><item.icon size={18} /><span>{item.name}</span></a
      >{/each}
  </nav>
</aside>
