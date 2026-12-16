import { projectsNav } from '#lib/projects-nav.svelte.js';

/** Listen only to physical scroll gestures. Focus, history restoration and transcript prepends
 * also move the scroll offset, but must not take navigation away from the reader. */
export function phoneNavigation(column: HTMLElement, enabled: boolean) {
	const events = new AbortController();
	const options = { passive: true, signal: events.signal };
	let start: Touch | undefined;
	let lastY = 0;
	let direction = 0;
	function reveal() {
		direction = 0;
		column.classList.remove('reading-older');
	}
	function toggle(active: boolean) {
		if (!active) reveal();
		enabled = active;
	}
	column.addEventListener('touchstart', event => {
		start = event.touches.length === 1 ? event.touches[0] : undefined;
		lastY = start?.clientY ?? 0;
		direction = 0;
	}, options);
	column.addEventListener('touchmove', event => {
		const touch = event.touches[0];
		if (!start || !touch || event.touches.length !== 1) return;
		direction = touch.clientY - lastY;
		lastY = touch.clientY;
	}, options);
	column.addEventListener('touchend', event => {
		const end = event.changedTouches[0];
		if (start && end && start.clientX < 24 && end.clientX - start.clientX > 64 && Math.abs(end.clientY - start.clientY) < 48
			&& matchMedia('(width < 40rem)').matches) {
			reveal();
			projectsNav.openDrawer();
		}
		start = undefined;
	}, options);
	column.addEventListener('wheel', event => { direction = -event.deltaY; }, options);
	column.addEventListener('scroll', event => {
		const list = event.target;
		if (!(list instanceof HTMLElement) || list.dataset.navigationScroll !== 'transcript') return;
		column.classList.toggle('has-history-above', list.scrollTop > 2);
		if (list.scrollHeight - list.clientHeight - list.scrollTop < 4 || direction < 0) reveal();
		else if (enabled && direction > 0 && list.scrollHeight - list.clientHeight - list.scrollTop > 80) {
			column.classList.add('reading-older');
		}
		direction = 0;
	}, { ...options, capture: true });
	column.addEventListener('click', event => {
		if (event.clientY - column.getBoundingClientRect().top < 48) reveal();
	}, { ...options, capture: true });
	column.addEventListener('focusin', reveal, options);
	column.addEventListener('keydown', reveal, options);
	return { update: toggle, destroy: () => events.abort() };
}
