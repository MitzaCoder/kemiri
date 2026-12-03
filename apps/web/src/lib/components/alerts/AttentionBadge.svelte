<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { alerts } from '#lib/alerts.svelte.js';
	import { harness } from '#lib/harness.svelte.js';
	import { notifications } from '#lib/notifications.svelte.js';
	import { alertOriginMuted } from '#lib/alert-quiet.js';
	import { latestInboxRows } from '#lib/alert-inbox.js';
	import { currentProject } from '#lib/projects.js';
	import { needsYouLinks } from '#lib/sidebar-attention.js';
	import { acknowledgeTabNews, attentionBadge, attentionTabTitle, hasTabNews, parseTabNewsSeen, TAB_NEWS_SEEN_KEY, tabIconUrl, type TabNewsSeen } from '#lib/attention-badge.js';

	const rows = $derived(latestInboxRows(alerts.rows));
	const muted = (backendId: string, projectId: string | null) => alertOriginMuted(notifications.settings, backendId, projectId, notifications.muteClock);
	let seen = $state.raw<TabNewsSeen>({});
	let mounted = $state(false);
	let focused = $state(false);
	const news = $derived(!focused && hasTabNews(rows, seen, muted));
	const badge = $derived(attentionBadge({ links: needsYouLinks(harness.backends), rows, news, backends: harness.backends,
		showing: currentProject(page.url.pathname), muted, enabled: alerts.tabTitleAndIconCount }));
	const count = $derived(badge.count);
	const tabNews = $derived(badge.news);
	const appNews = $derived(count === 0 && tabNews);
	const iconKey = $derived(JSON.stringify(badge.icon));
	let baseTitle = $state<string>();
	let shownTitle: string | undefined;
	let setFavicon = $state<((url?: string) => void) | undefined>();

	function readSeen(): TabNewsSeen {
		try { return parseTabNewsSeen(localStorage.getItem(TAB_NEWS_SEEN_KEY), Date.now()); }
		catch { return {}; }
	}

	function saveSeen(next: TabNewsSeen): void {
		const stored = readSeen();
		seen = { ...stored, ...next };
		const merged = parseTabNewsSeen(JSON.stringify(seen), Date.now());
		// Merge acknowledgements from concurrent tabs rather than overwriting them with an old snapshot.
		if (Object.keys(merged).every(id => id in stored)) return;
		try { localStorage.setItem(TAB_NEWS_SEEN_KEY, JSON.stringify(merged)); }
		catch { /* News still works in this tab if storage is unavailable. */ }
	}

	onMount(() => {
		seen = readSeen();
		const checkFocus = () => { focused = document.visibilityState === 'visible' && document.hasFocus(); };
		const onStorage = (event: StorageEvent) => {
			if (event.key === TAB_NEWS_SEEN_KEY) saveSeen({ ...seen, ...parseTabNewsSeen(event.newValue, Date.now()) });
		};
		checkFocus();
		window.addEventListener('focus', checkFocus);
		window.addEventListener('blur', checkFocus);
		document.addEventListener('visibilitychange', checkFocus);
		window.addEventListener('storage', onStorage);
		mounted = true;

		baseTitle = document.title;
		const observer = new MutationObserver(() => {
			if (document.title !== shownTitle) baseTitle = document.title;
		});
		observer.observe(document.head, { subtree: true, childList: true, characterData: true });
		const icons = [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')].map(link => ({
			link, href: link.getAttribute('href'), type: link.getAttribute('type'), sizes: link.getAttribute('sizes'),
		}));
		const updateFavicon = (url?: string) => {
			for (const { link, href, type, sizes } of icons) {
				for (const [key, value] of [['href', url ?? href], ['type', url ? 'image/svg+xml' : type], ['sizes', url ? 'any' : sizes]] as const) {
					if (value === null) link.removeAttribute(key);
					else if (link.getAttribute(key) !== value) link.setAttribute(key, value);
				}
			}
		};
		setFavicon = updateFavicon;
		return () => {
			window.removeEventListener('focus', checkFocus);
			window.removeEventListener('blur', checkFocus);
			document.removeEventListener('visibilitychange', checkFocus);
			window.removeEventListener('storage', onStorage);
			observer.disconnect();
			if (baseTitle !== undefined && document.title === shownTitle) document.title = baseTitle;
			updateFavicon();
		};
	});

	$effect(() => {
		if (!mounted) return;
		const next = acknowledgeTabNews(rows, seen, focused, muted);
		if (next !== seen) saveSeen(next);
	});
	$effect(() => {
		if (baseTitle === undefined) return;
		// Project data can update the route title and the count in the same render, before the observer runs.
		const currentTitle = document.title;
		const routeTitle = currentTitle === shownTitle ? baseTitle : currentTitle;
		if (routeTitle !== baseTitle) baseTitle = routeTitle;
		shownTitle = attentionTabTitle(routeTitle, count, tabNews);
		if (currentTitle !== shownTitle) document.title = shownTitle;
	});
	$effect(() => {
		const update = setFavicon;
		if (update) update(iconKey === 'null' ? undefined : tabIconUrl(JSON.parse(iconKey)));
	});
	$effect(() => {
		// The OS can show either the total or a numberless dot. Support and permissions vary.
		if (count > 0) void navigator.setAppBadge?.(count).catch(() => {});
		else if (appNews) void navigator.setAppBadge?.().catch(() => {});
		else void navigator.clearAppBadge?.().catch(() => {});
	});
</script>
