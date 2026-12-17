<script lang="ts">
 let { name, url, small = false }: { name: string; url?: string; small?: boolean } = $props();
 let loaded = $state('');
</script>
<span class={["relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-(--chat-surface-2) font-semibold text-(--accent-2)", small ? "size-[22px] text-[9px]" : "size-8 text-xs"]} aria-hidden="true">
 {name.split(/[\s-]+/).slice(0,2).map(word => word[0]).join('').toUpperCase()}
 {#if url?.startsWith('https://avatars.githubusercontent.com/')}
  {#key url}<img class="absolute inset-0 size-full" style:opacity={loaded === url ? 1 : 0} src={url} alt="" referrerpolicy="no-referrer" loading="lazy" onload={() => loaded = url!} />{/key}
 {/if}
</span>
