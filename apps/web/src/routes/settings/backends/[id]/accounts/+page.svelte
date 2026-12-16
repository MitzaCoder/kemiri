<script lang="ts">
	import Banner from '#lib/components/Banner.svelte';
	import { settingsAlertReason } from '#lib/alert-target.js';
	import { page } from '$app/state';
	import AccountsSection from '#lib/components/settings/AccountsSection.svelte';
	import NotFoundNote from '#lib/components/settings/NotFoundNote.svelte';
	import { harness } from '#lib/harness.svelte.js';
	import { generalSettingsHref } from '#lib/settings.js';

	const backend = $derived(harness.backend(page.params.id ?? ''));
</script>

{#if backend}
	{@const reason = settingsAlertReason('accounts', page.url.searchParams.get('alert'))}
	{#if reason}<Banner tone="warning">{reason}</Banner>{/if}
	{#key backend.id}<AccountsSection {backend} />{/key}
{:else}
	<NotFoundNote title="Unknown computer">
		No computer with the ID "{page.params.id}" is in this browser.
		<a class="underline" href={generalSettingsHref('backends')}>Back to Computers</a>
	</NotFoundNote>
{/if}
