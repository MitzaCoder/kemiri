<script lang="ts">
 let { name, url }: { name: string; url?: string } = $props();
 let loaded = $state('');
</script>
<span class="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-(--chat-surface-2) text-xs font-semibold text-(--accent-2)" aria-hidden="true">
 {name.split(/[\s-]+/).slice(0,2).map(word => word[0]).join('').toUpperCase()}
 {#if url?.startsWith('https://avatars.githubusercontent.com/')}
  {#key url}<img class="absolute inset-0 size-full" style:opacity={loaded === url ? 1 : 0} src={url} alt="" referrerpolicy="no-referrer" loading="lazy" onload={() => loaded = url!} />{/key}
 {/if}
</span>
