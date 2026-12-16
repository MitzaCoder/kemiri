const key = 'kemiri.chat-view';
function initialView() {
	try { if (localStorage.getItem(key) === 'advanced') return 'advanced'; } catch { /* storage disabled */ }
	return 'clean';
}
class ChatView {
	current = $state(initialView());
	set(value: string) {
		this.current = value;
		try { localStorage.setItem(key, value); } catch { /* keep the in-memory choice */ }
	}
}
export const chatView = new ChatView();
