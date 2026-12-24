<script lang="ts">
	import MicIcon from '@lucide/svelte/icons/mic';
	import Dictation from './Dictation.svelte';
	import { speechComputer, insertSpeech } from '#lib/chat/dictation.js';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import ClipboardListIcon from '@lucide/svelte/icons/clipboard-list';
	import SquareIcon from '@lucide/svelte/icons/square';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { discussionReference, discussionText } from '#lib/artifact-discuss.js';
	import { discussArtifact, hasArtifactDrag, takeArtifactDrag } from '#lib/artifact-discuss.svelte.js';
	import { harness, type BackendConnection } from '#lib/harness.svelte.js';
	import DiscussionChip from '#lib/components/artifacts/DiscussionChip.svelte';
	import DiscussionFolder from '#lib/components/artifacts/DiscussionFolder.svelte';
	import { appendReviewDraft, REVIEW_DRAFT_EVENT, type ReviewDraftAppend } from '#lib/artifact-review-draft.js';
	import { MediaQuery } from 'svelte/reactivity';
	import type { CodeContextAnchor, ModelInfo, ModelRef, ProjectSkill, ProviderInfo, ThinkingLevel, WorkerModel } from '@kemiri/protocol';
	import ModelPicker from './ModelPicker.svelte';
	import { hashTrigger, pickerChoices, withoutTrigger, type TaskOption } from '#lib/task-chat.js';
	import { pickableSkills, skillMode, skillSlash, slashTrigger } from '#lib/project-skills.js';
	import SkillIcon from '#lib/components/skills/SkillIcon.svelte';
	import SkillPicker from './SkillPicker.svelte';
	import { isEmptyDraft, loadDraft, loadDraftState, saveDraft, saveDraftState, type Draft } from '#lib/drafts.js';
	import { DraftSync, draftOrigin } from '#lib/drafts-sync.js';
	import type { DraftChannel } from '#lib/draft-channel.js';
	import { codeChipsForMessage, draftCodeAnchors, openFileChipKey, restoredMessageCodeAnchors } from '#lib/code/code-chips.js';
 import { readQuote, storeQuote, messageWithQuotes } from '#lib/chat/quotes.js';
	import { imageDrop } from '#lib/chat/image-drop.js';
	import { MessageImages } from '#lib/chat/message-images.svelte.js';
	import type { HeldImage } from '#lib/chat/images.js';
	import AttachButton from './AttachButton.svelte';
	import FileChips from './FileChips.svelte';
	import { INPUT_FILE_MAX_BYTES, INPUT_MAX_FILES, isInputImageMimeType, type ChatFile } from '@kemiri/protocol';
	import ImageStrip from './ImageStrip.svelte';
	import QuoteEditor from './QuoteEditor.svelte';
	import TaskChip from './TaskChip.svelte';
	import TaskPicker from './TaskPicker.svelte';
	import WorkerPicker from './WorkerPicker.svelte';

	/**
	 * The message box: a rounded glass form that grows with what is typed, with the
	 * coordinator's model and thinking level on the left and send (or stop) on the
	 * right. When the backend has workers, a worker model + thinking picker sits
	 * beside them and decides what new workers run on.
	 * Enter sends, Shift+Enter starts a new line; on touch devices Enter starts a
	 * new line and the button sends. With `tasks`, a message can be about one board task: `#` in the text or the task
	 * button picks it, it shows as a chip that can be removed, and it goes with the message. Quotes taken from the
	 * transcript (`addQuote`) have editable rows with their own comments above the text. Images are
	 * pasted (an image on the clipboard), dropped on the box or picked with the attach button: they wait as removable
	 * thumbnails above the text, belong to the draft (as references, so they follow it to another device) and go with
	 * the message; a message of only images is fine.
	 */
	let {
		models,
		providers = [],
		model,
		thinkingLevel,
		workChoice,
		workerModels = [],
		workerProviders = [],
		projectWorkerModels = [],
		workerSettingsHref,
		usesProjectWorkerDefault = false,
		usesThreadWorkerDefault = false,
		workerModel = null,
		workerThinkingLevel = null,
		showWorkerPicker = false,
		showModelPicker = true,
		modelPickersDisabled = false,
		modelNote,
		workerPickerDisabled = false,
		tasks,
		skills,
		onskillsneeded,
		backend,
		draftKey,
		draftChannel,
		codeChipsEnabled = false,
		openFileAnchor,
		discussionChat,
		busy = false,
		disabled = false,
		placeholder,
		compact = false,
		onModelSettingsChange,
		onWorkerModelChange,
		onWorkerThinkingChange,
		onsend,
		uploadFile,
		onstop
	}: {
		models: readonly ModelInfo[];
		providers?: readonly ProviderInfo[];
		model: ModelRef | null;
		thinkingLevel: ThinkingLevel | null;
		/** The catalog for the worker picker; empty when the backend has no models. */
		workChoice?: import('svelte').ComponentProps<typeof WorkerPicker>['workChoice'];
		workerModels?: readonly ModelInfo[];
		workerProviders?: readonly ProviderInfo[];
		projectWorkerModels?: readonly WorkerModel[];
		workerSettingsHref?: string;
		usesProjectWorkerDefault?: boolean;
		usesThreadWorkerDefault?: boolean;
		/** The worker model the user last picked; `null` lets the coordinator or the project decide. */
		workerModel?: ModelRef | null;
		workerThinkingLevel?: ThinkingLevel | null;
		/** Hidden when the backend's hello lacks the `workers` feature. */
		showWorkerPicker?: boolean;
		/** False when this backend cannot edit the chat's model. */
		showModelPicker?: boolean;
		modelPickersDisabled?: boolean;
		/** Shown instead of the pickers when they are hidden, e.g. the thread's model. */
		modelNote?: string;
		/** The worker list has not loaded yet, so a pick could clobber a choice made on another device. */
		workerPickerDisabled?: boolean;
		/** The tasks a message can be about; undefined hides the task picker (no board, or a server without task reports). */
		tasks?: readonly TaskOption[];
		/** The project's skills a message can name (`/name` at the start, or the skill button); undefined hides the picker. */
		skills?: readonly ProjectSkill[];
		/** The skills are read the first time the owner reaches for them. */
		onskillsneeded?: () => void;
		/**
		 * Which chat this composer is for (see `draftKey`); its unsent text, task and quotes are kept under it. Fixed for the
		 * life of the component: the parent remounts it (`{#key}`) when the chat changes, so one chat's draft never shows in another.
		 */
		backend: BackendConnection;
		draftKey?: string;
		/** The backend's draft store for this chat (see `draft-channel.ts`); without it the draft stays on this device. */
		draftChannel?: DraftChannel;
		codeChipsEnabled?: boolean;
		openFileAnchor?: CodeContextAnchor;
		discussionChat?: { backend: BackendConnection; projectId: string };
		/** The coordinator is working: the button becomes stop. */
		busy?: boolean;
		/** No conversation, no model, or a backend that is not connected. */
		disabled?: boolean;
		placeholder?: string;
		/** Keep attach, input and send together for a narrow task reply. */
		compact?: boolean;
		onModelSettingsChange: (model: ModelRef, level: ThinkingLevel | null) => Promise<string | undefined> | void;
		onWorkerModelChange?: (model: ModelInfo | null) => void;
		onWorkerThinkingChange?: (level: ThinkingLevel | null) => void;
		/** Resolves false when the message was not accepted, so the text and images are kept. */
		onsend: (text: string, taskId?: string, images?: HeldImage[], files?: ChatFile[], codeAnchors?: CodeContextAnchor[], skills?: string[]) => Promise<boolean>;
		uploadFile?: (file: File) => Promise<ChatFile>;
		onstop: () => void;
	} = $props();

	const chatKey = untrack(() => draftKey);
	const channel = untrack(() => draftChannel);
	const cached = chatKey === undefined ? undefined : loadDraftState(localStorage, chatKey);
	const restored = cached?.draft;

	let text = $state(restored?.text ?? '');
	const discussion = $derived(discussionChat ? discussionReference(text) : undefined);
	const messageBody = $derived(discussion?.body ?? text);
	function setMessageBody(value: string) { text = discussion ? discussionText(discussion.header, value) : value; }
	function removeDiscussion() { text = messageBody; taskId = undefined; requestAnimationFrame(() => { autosize(); textarea?.focus(); }); }
	let artifactOver = $state(false);
	function overArtifact(event: DragEvent) {
		if (!hasArtifactDrag(event)) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
		artifactOver = true;
	}
	function dropArtifact(event: DragEvent) {
		artifactOver = false;
		const drag = takeArtifactDrag(event);
		if (!drag) return;
		event.preventDefault();
		void discussArtifact(drag.client, drag.artifact).catch(error => { fileError = error instanceof Error ? error.message : String(error); });
	}

	const speech = $derived(speechComputer(backend, harness.backends, harness.speechUrl));
	let dictation = $state<Dictation>();
	let draftRevision = 0;
	function snapshot() {
		return { revision: draftRevision, start: textarea?.selectionStart ?? messageBody.length, end: textarea?.selectionEnd ?? messageBody.length };
	}
	function insert(speech: string, selection: ReturnType<typeof snapshot>) {
		const result = insertSpeech(messageBody, selection.start, selection.end, speech);
		setMessageBody(result.text);
		void tick().then(() => {
			autosize();
			textarea?.focus();
			textarea?.setSelectionRange(result.caret, result.caret);
		});
	}

	let sending = $state(false);
	let textarea = $state<HTMLTextAreaElement | null>(null);

	let taskId = $state<string | undefined>(restored?.taskId);
	/** Skills picked for the message being written, by name; they go with it and are not part of the draft. */
	let pickedSkills = $state<string[]>([]);
	let quotes = $state<string[]>(restored?.quotes ?? []);
 let codeAnchors = $state<CodeContextAnchor[]>(draftCodeAnchors(restored?.codeAnchors));
 let dismissedFileKey = $state<string>();
 let expandedCodeChip = $state<number>();
 const currentFileKey = $derived(openFileChipKey(codeChipsEnabled ? openFileAnchor : undefined));
 const messageCodeAnchors = $derived(codeChipsForMessage(codeAnchors, codeChipsEnabled ? openFileAnchor : undefined, dismissedFileKey));
 $effect(() => {
  const key = currentFileKey;
  untrack(() => {
   if (dismissedFileKey !== key) dismissedFileKey = undefined;
   expandedCodeChip = undefined;
  });
 });
 export function addCodeAnchors(anchors: CodeContextAnchor[], preset?: string): boolean {
  if (!codeChipsEnabled) return false;
  const additions = anchors.filter(anchor => !codeAnchors.some(existing => JSON.stringify(existing) === JSON.stringify(anchor)));
  if (codeAnchors.length + additions.length > 8) return false;
  codeAnchors = [...codeAnchors, ...additions];
  if (preset && !text.trim()) text = preset;
  return true;
 }
 function removeCodeChip(index:number) {
  if (index < codeAnchors.length) codeAnchors = codeAnchors.filter((_, at) => at !== index);
  else dismissedFileKey = currentFileKey;
  expandedCodeChip = undefined;
 }

	/** The images of the message being written; the draft holds them as references (`attachments`). */
	const images = new MessageImages({ fetch: channel === undefined ? undefined : (id) => channel.readAttachment(id) });
	images.setRefs(restored?.attachments ?? []);
	let files = $state<ChatFile[]>([]);
	let uploading = $state(0);
	let fileError = $state<string | undefined>();
	async function addFiles(chosen: File[]): Promise<void> {
		fileError = undefined;
		for (const file of chosen) {
			if (files.length + images.count >= INPUT_MAX_FILES) { fileError = 'A message holds at most 8 attachments'; break; }
			if (isInputImageMimeType(file.type)) { await images.add([file]); continue; }
			if (file.size > INPUT_FILE_MAX_BYTES) { fileError = `${file.name}: each attachment must be at most 50 MB`; continue; }
			if (!uploadFile) { fileError = 'This backend does not support file attachments'; break; }
			uploading += 1;
			try { const uploaded = await uploadFile(file); files = [...files, uploaded]; }
			catch (e) { fileError = `${file.name}: ${e instanceof Error ? e.message : String(e)}`; }
			finally { uploading -= 1; }
		}
	}
	let dragging = $state(false);
	let savedJson = JSON.stringify(restored ?? { text: '', quotes: [] });
	let focused = false;
	/** Set when the draft on screen came from another device. */
	let origin = $state<{ name: string; attachments: number } | undefined>(undefined);

	function currentDraft(): Draft {
		const attachments = images.refs();
		return { text, quotes: [...quotes], ...(codeAnchors.length ? { codeAnchors: $state.snapshot(codeAnchors) } : {}), ...(taskId === undefined ? {} : { taskId }), ...(attachments.length === 0 ? {} : { attachments }) };
	}

	// The draft is kept on the backend when it keeps drafts and on this device always (see `drafts-sync.ts`).
	const sync =
		chatKey === undefined || cached === undefined
			? undefined
			: new DraftSync({
					transport: channel ?? { available: () => false, read: async () => undefined, write: async () => ({ applied: false, draft: null }) },
					local: cached.draft,
					synced: cached.synced,
					focused: () => focused,
					persist: (local, synced) => saveDraftState(localStorage, chatKey, local, synced),
					apply: (draft, entry) => {
						// Where the caret was: still at the end if it was at the end, else the same place as far as the new text goes.
						const caret = focused ? { start: textarea?.selectionStart ?? 0, end: textarea?.selectionEnd ?? 0, atEnd: (textarea?.selectionEnd ?? 0) >= messageBody.length } : undefined;
						text = draft.text;
						taskId = draft.taskId;
						quotes = draft.quotes;
						codeAnchors = draftCodeAnchors(draft.codeAnchors);
						images.setRefs(draft.attachments ?? []);
						savedJson = JSON.stringify((draft.codeAnchors?.length ?? 0) === codeAnchors.length ? currentDraft() : draft);
						origin = channel === undefined ? undefined : draftOrigin(entry, channel.device.deviceId);
						requestAnimationFrame(() => {
							autosize();
							if (caret !== undefined) {
								textarea?.setSelectionRange(caret.atEnd ? messageBody.length : Math.min(caret.start, messageBody.length), caret.atEnd ? messageBody.length : Math.min(caret.end, messageBody.length));
							}
						});
					}
				});

	onMount(() => {
		const appendReview = (event: Event) => {
			const request = (event as CustomEvent<ReviewDraftAppend>).detail;
			if (request.key !== chatKey || request.handled) return;
			const appended = appendReviewDraft(currentDraft(), request.text, request.taskId, request.discussion);
			text = appended.text;
			taskId = appended.taskId;
			request.handled = true;
			requestAnimationFrame(autosize);
		};
		window.addEventListener(REVIEW_DRAFT_EVENT, appendReview);
		return () => window.removeEventListener(REVIEW_DRAFT_EVENT, appendReview);
	});

	// Keep the draft up to date as it changes (cleared on send, since the fields are emptied then).
	$effect(() => {
		const draft = currentDraft();
		draftRevision++;
		if (sync === undefined) return;
		const json = JSON.stringify(draft);
		if (json === savedJson) return;
		savedJson = json;
		origin = undefined;
		sync.changed(draft);
	});
	// Read the backend's copy now and whenever the connection comes back, and follow its pushes.
	$effect(() => {
		if (sync !== undefined && channel?.available() === true) untrack(() => void sync.connectionChanged());
	});
	$effect(() => {
		if (sync === undefined || channel === undefined) return;
		return channel.onChanged((entry) => sync.pushed(entry));
	});
	// Images another device attached that could not be read are tried again when the connection is back.
	$effect(() => {
		if (channel?.available() === true) untrack(() => images.retryFailed());
	});
	onDestroy(() => {
		sync?.destroy();
		images.destroy();
	});

	// A draft restored with text needs the box sized to it.
	$effect(() => {
		if (textarea != null && untrack(() => text) !== '') autosize();
	});
	/** New selections focus their own comment, leaving the main message alone. */
	let quoteList = $state<HTMLDivElement>();
	let trigger = $state<{ start: number; query: string } | undefined>(undefined);
	let dismissedAt = $state<number | undefined>(undefined);
	let listOpen = $state(false);
	let active = $state(0);
	let slash = $state<{ start: number; query: string } | undefined>(undefined);
	let slashDismissed = $state(false);
	let skillListOpen = $state(false);
	let skillActive = $state(0);
	const skillPickerOpen = $derived(!discussion && skills !== undefined && (skillListOpen || slash !== undefined));
	const skillChoices = $derived(skills === undefined ? [] : pickableSkills(skills, slash?.query ?? '').filter(skill => !pickedSkills.includes(skill.name)));
	const pickedSkillRows = $derived(pickedSkills.map(name => ({ name, skill: skills?.find(skill => skill.name === name) })));

	const coarse = new MediaQuery('pointer: coarse');
	const attached = $derived(taskId === undefined || tasks === undefined ? undefined : (tasks.find((task) => task.id === taskId) ?? { id: taskId, title: '', status: 'todo' as const }));
	const pickerOpen = $derived(!discussion && tasks !== undefined && (listOpen || trigger !== undefined));
	const choices = $derived(tasks === undefined ? [] : pickerChoices(tasks, trigger?.query ?? ''));
	const canSend = $derived(quotes.every(q => readQuote(q).quote.trim()) && !sending && !disabled && (codeChipsEnabled || codeAnchors.length === 0) && uploading === 0 && files.length + images.count <= INPUT_MAX_FILES && images.ready && (messageBody.trim().length > 0 || quotes.length > 0 || images.count > 0 || files.length > 0));
	/** The coordinator's model, when it is known not to read images: the pictures would reach it as a placeholder. */
	const blindModel = $derived.by(() => {
		if (!showModelPicker || model === null || images.count === 0) return false;
		const info = models.find((entry) => entry.provider === model.provider && entry.modelId === model.modelId);
		return info !== undefined && !info.input.includes('image');
	});
	const hint = $derived(
		placeholder ??
			(disabled
				? 'The coordinator is not ready'
				: busy
					? 'Send — the coordinator gets it at its next step…'
					: 'Message Main chat…')
	);

	export function addSkill(name: string): void {
		if (!pickedSkills.includes(name)) pickedSkills = [...pickedSkills, name];
		closeSkillPicker();
	}

	export function attachTask(id: string): void {
		taskId = id;
	}

	export function focus(): void {
		textarea?.focus();
	}

	export function setText(value: string): void {
		text = value;
		requestAnimationFrame(() => {
			textarea?.focus();
			autosize();
		});
	}

	/** Put a message taken back from the queue in front of what is being written; its task too when none is attached. */
	export function restore(message: string, task?: string, held: readonly HeldImage[] = [], restoredFiles: readonly ChatFile[] = [], restoredAnchors: CodeContextAnchor[] = []): void {
        codeAnchors = restoredMessageCodeAnchors(restoredAnchors);
		text = text.trim().length === 0 ? message : `${message}\n\n${text}`;
		if (task !== undefined && taskId === undefined) taskId = task;
		images.restore(held);
		files = [...restoredFiles.filter(file => !files.some(held => held.id === file.id)), ...files];
		if (files.length + images.count > INPUT_MAX_FILES) fileError = 'A message holds at most 8 attachments. Remove files before sending.';
		requestAnimationFrame(() => {
			textarea?.focus();
			autosize();
		});
	}

	/** Quote text in the message being written. */
	export function addQuote(quote: string): void {
		quotes = [...quotes, storeQuote(quote, '')];
		requestAnimationFrame(() => quoteList?.querySelectorAll<HTMLTextAreaElement>('[data-quote-comment]')[quotes.length - 1]?.focus());
	}

	function removeQuote(index: number): void {
		quotes = quotes.filter((_, at) => at !== index);
		textarea?.focus();
	}

	function syncTrigger(): void {
		const found = discussion || tasks === undefined || textarea == null ? undefined : hashTrigger(messageBody, textarea.selectionStart);
		if (found === undefined) dismissedAt = undefined;
		const next = found !== undefined && found.start !== dismissedAt ? found : undefined;
		if (next?.query !== trigger?.query || next?.start !== trigger?.start) active = 0;
		trigger = next;
		const typed = discussion || skills === undefined || textarea == null ? undefined : slashTrigger(messageBody, textarea.selectionStart);
		if (typed === undefined) slashDismissed = false;
		const nextSlash = typed !== undefined && !slashDismissed ? typed : undefined;
		if (nextSlash !== undefined && slash === undefined) onskillsneeded?.();
		if (nextSlash?.query !== slash?.query) skillActive = 0;
		slash = nextSlash;
	}

	function closeSkillPicker(): void {
		if (slash !== undefined) slashDismissed = true;
		slash = undefined;
		skillListOpen = false;
	}

	function pickSkill(skill: ProjectSkill): void {
		if (slash !== undefined) {
			text = '';
			requestAnimationFrame(autosize);
		}
		slash = undefined; slashDismissed = false; skillListOpen = false;
		addSkill(skill.name);
		textarea?.focus();
	}

	function toggleSkillList(): void {
		if (skillPickerOpen) closeSkillPicker();
		else {
			closePicker();
			skillActive = 0;
			skillListOpen = true;
			onskillsneeded?.();
		}
	}

	function closePicker(): void {
		if (trigger !== undefined) dismissedAt = trigger.start;
		trigger = undefined;
		listOpen = false;
	}

	function pick(option: TaskOption): void {
		taskId = option.id;
		if (trigger !== undefined) {
			const rest = withoutTrigger(text, trigger);
			text = rest.text;
			requestAnimationFrame(() => {
				textarea?.setSelectionRange(rest.caret, rest.caret);
				autosize();
			});
		}
		trigger = undefined;
		dismissedAt = undefined;
		listOpen = false;
		textarea?.focus();
	}

	function toggleList(): void {
		if (pickerOpen) closePicker();
		else {
			active = 0;
			listOpen = true;
		}
	}

	function outside(event: PointerEvent): void {
		const inside = (event.target as Element).closest('[data-task-picker],[data-task-picker-toggle],[data-skill-picker],[data-skill-picker-toggle]') !== null;
		if (inside) return;
		if (pickerOpen) closePicker();
		if (skillPickerOpen) closeSkillPicker();
	}

	function autosize(): void {
		if (textarea == null) return;
		textarea.style.height = 'auto';
		if (compact && textarea.value === '') return;
		textarea.style.height = `${Math.min(textarea.scrollHeight, window.innerHeight * 0.4)}px`;
	}

	async function send(): Promise<void> {
		if (!canSend) return;
		sending = true;
		const sent = text;
		const sentTask = discussion ? taskId : attached?.id;
		const sentDiscussion = discussion;
		const sentQuotes = quotes;
		const sentExplicitCodeAnchors = $state.snapshot(codeAnchors);
		const sentCodeAnchors = $state.snapshot(messageCodeAnchors);
		const sentSkills = [...pickedSkills];
		const sentImages = images.held();
		const sentFiles = files;
		files = [];
		text = '';
		taskId = undefined;
		quotes = [];
		codeAnchors = [];
		pickedSkills = [];
		images.clear();
		closePicker();
		closeSkillPicker();
		requestAnimationFrame(autosize);
		// The cleared composer goes to the backend at once, not after the debounce.
		savedJson = JSON.stringify(currentDraft());
		sync?.changed(currentDraft());
		sync?.flush();
		try {
			// On success the draft is already gone: emptying the fields above saved an empty draft.
			if (!(await onsend(sentDiscussion ? discussionText(sentDiscussion.header, messageWithQuotes(sentQuotes, sentDiscussion.body)) : messageWithQuotes(sentQuotes, sent), sentTask, sentImages, sentFiles, sentCodeAnchors, sentSkills))) {
				// This composer may be gone (the user went to another chat): put the message back in its chat's draft, unless
				// something newer was typed there since.
				if (chatKey !== undefined && isEmptyDraft(loadDraft(localStorage, chatKey))) {
					saveDraft(localStorage, chatKey, {
						text: sent,
						quotes: sentQuotes,
						...(sentCodeAnchors.length ? { codeAnchors: restoredMessageCodeAnchors(sentCodeAnchors) } : {}),
						...(sentTask === undefined ? {} : { taskId: sentTask }),
						...(sentImages.length === 0 ? {} : { attachments: sentImages.map(({ data: _data, ...ref }) => ref) })
					});
				}
				text = sent;
				taskId = sentTask;
				quotes = sentQuotes;
				pickedSkills = sentSkills;
				codeAnchors = sentCodeAnchors.length > sentExplicitCodeAnchors.length && (currentFileKey !== openFileChipKey(sentCodeAnchors.at(-1)) || dismissedFileKey === currentFileKey)
					? restoredMessageCodeAnchors(sentCodeAnchors) : sentExplicitCodeAnchors;
				images.restore(sentImages);
				files = [...sentFiles, ...files];
				requestAnimationFrame(autosize);
			}
		} finally {
			sending = false;
		}
	}

	function onkeydown(event: KeyboardEvent): void {
		if (skillPickerOpen && !event.isComposing) {
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault();
				if (skillChoices.length > 0) skillActive = (skillActive + (event.key === 'ArrowDown' ? 1 : skillChoices.length - 1)) % skillChoices.length;
				return;
			}
			if ((event.key === 'Enter' || event.key === 'Tab') && skillChoices[skillActive] !== undefined) {
				event.preventDefault();
				pickSkill(skillChoices[skillActive]!);
				return;
			}
			if (event.key === 'Escape') {
				event.preventDefault();
				closeSkillPicker();
				return;
			}
		}
		if (event.key === 'Backspace' && text === '' && taskId === undefined && quotes.length === 0 && pickedSkills.length > 0) {
			event.preventDefault();
			pickedSkills = pickedSkills.slice(0, -1);
			return;
		}
		if (pickerOpen && !event.isComposing) {
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault();
				if (choices.length > 0) active = (active + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length;
				return;
			}
			if ((event.key === 'Enter' || event.key === 'Tab') && choices[active] !== undefined && (trigger !== undefined || listOpen)) {
				event.preventDefault();
				pick(choices[active]);
				return;
			}
			if (event.key === 'Escape') {
				event.preventDefault();
				closePicker();
				return;
			}
		}
		if (event.key === 'Backspace' && text === '' && taskId !== undefined) {
			event.preventDefault();
			taskId = undefined;
			return;
		}
		if (event.key === 'Backspace' && text === '' && quotes.length > 0 && !readQuote(quotes[quotes.length - 1]!).comment) {
			event.preventDefault();
			removeQuote(quotes.length - 1);
			return;
		}
		if (event.key !== 'Enter' || event.isComposing || event.shiftKey || coarse.current) return;
		event.preventDefault();
		void send();
	}
</script>

<svelte:window onpointerdown={outside} onpagehide={() => sync?.flush()} />
<svelte:document onvisibilitychange={() => document.visibilityState === 'hidden' && sync?.flush()} />

<form
	class="composer {compact ? 'composer-compact' : ''} relative rounded-[1.75rem] border border-(--chat-border) shadow-(--chat-shadow) glass transition-colors {dragging || artifactOver
		? 'border-(--accent-2) ring-2 ring-(--accent-2)/40'
		: ''}"
	use:imageDrop={{ images, disabled: disabled || sending || uploading > 0, onfiles: uploadFile ? addFiles : undefined, onover: (over) => (dragging = over) }}
	ondragover={overArtifact}
	ondragleave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) artifactOver = false; }}
	ondrop={dropArtifact}
	data-drop-target={dragging || artifactOver ? 'over' : undefined}
	onsubmit={(event) => {
		event.preventDefault();
		void send();
	}}
>
	{#if skillPickerOpen}
		<SkillPicker choices={skillChoices} active={skillActive} searching={slash !== undefined && slash.query.length > 0} onpick={pickSkill} onhover={(index) => (skillActive = index)} />
	{/if}
	{#if pickerOpen}
		<TaskPicker {choices} {active} searching={trigger !== undefined && trigger.query.length > 0} onpick={pick} onhover={(index) => (active = index)} />
	{/if}
	{#if discussion && discussionChat}
		<div class="grid gap-1.5 px-4 pt-3">
			<DiscussionChip {discussion} {...discussionChat} onremove={removeDiscussion} />
			{#key discussion.artifactId}<DiscussionFolder {...discussionChat} artifactId={discussion.artifactId} {taskId} ontoggle={id => taskId = id} />{/key}
		</div>
	{:else if attached}
		<div class="flex min-w-0 items-center gap-1.5 px-4 pt-3" data-task-attached={attached.id}>
			<span class="shrink-0 text-xs text-(--chat-fg-subtle)">About</span>
			<TaskChip taskId={attached.id} title={attached.title} onremove={() => { taskId = undefined; textarea?.focus(); }} />
		</div>
	{/if}
	{#if pickedSkills.length > 0}
		<div class="flex min-w-0 flex-wrap items-center gap-1.5 px-4 pt-3" data-skills-picked>
			<span class="shrink-0 text-xs text-(--chat-fg-subtle)">Using</span>
			{#each pickedSkillRows as row (row.name)}
				<span class="skill-chip" data-skill-chip={row.name} title={row.skill?.description ?? row.name}>
					<SkillIcon name={row.skill && skillMode(row.skill) === 'command' ? 'command' : 'automatic'} size={13} />{skillSlash(row.name)}
					<button type="button" aria-label="Remove {skillSlash(row.name)}" title="Remove {skillSlash(row.name)}" onclick={() => { pickedSkills = pickedSkills.filter(name => name !== row.name); textarea?.focus(); }}><SkillIcon name="x" size={12} /></button>
				</span>
			{/each}
		</div>
	{/if}
	{#if messageCodeAnchors.length > 0}
  <div class="flex flex-wrap gap-1 px-4 pt-2 text-xs" aria-label="Code context">
   {#each messageCodeAnchors as anchor, index (index)}
    <span class="inline-flex max-w-full items-center gap-1 rounded-md border border-(--chat-border) px-2 py-1" class:border-dashed={anchor.startLine === undefined}>
     <button type="button" class="truncate text-left" title={anchor.quotedText ?? anchor.path} onclick={() => expandedCodeChip = expandedCodeChip === index ? undefined : index}>{anchor.path}{anchor.startLine === undefined ? ' · file' : `:${anchor.startLine}–${anchor.endLine}${anchor.side === 'before' || anchor.side === 'after' ? ' · '+anchor.side : ''}${anchor.quotedText === undefined ? ' · reference only' : ''}`}</button>
     <button type="button" aria-label={`Remove code chip ${anchor.path}`} onclick={() => removeCodeChip(index)}>×</button>
    </span>
   {/each}
  </div>
  {#if expandedCodeChip !== undefined && messageCodeAnchors[expandedCodeChip]}
   {@const chip = messageCodeAnchors[expandedCodeChip]}
   <div class="mx-4 max-h-32 overflow-auto whitespace-pre-wrap break-all text-xs text-(--chat-fg-muted)">{JSON.stringify(chip.source)}{chip.quotedText !== undefined ? '\n'+chip.quotedText : '\nReference only — no text'}</div>
  {/if}
 {/if}
	{#if quotes.length > 0}
		<div bind:this={quoteList} class="flex max-h-[28dvh] min-w-0 flex-col gap-2 overflow-y-auto px-4 pt-3" data-quotes>
			{#each quotes as quote, index (index)}
				<QuoteEditor
					{quote} {index}
					onfocus={() => focused = true}
					onblur={() => { focused = false; sync?.flush(); }}
					onchange={value => quotes[index] = value}
					onremove={() => removeQuote(index)}
				/>
			{/each}
		</div>
	{/if}
	{#if files.length > 0}
		<div class="px-4 pt-3"><FileChips {files} onremove={id => files = files.filter(file => file.id !== id)} /></div>
	{/if}
	{#if uploading > 0}<p role="status" class="px-4 pt-2 text-sm text-(--chat-fg-subtle)">Uploading attachment…</p>{/if}
	{#if fileError}<p role="alert" class="px-4 pt-2 text-sm text-(--chat-warning)">{fileError}</p>{/if}
	{#if images.count > 0}
		<div class="px-4 {discussion || attached || quotes.length > 0 ? 'pt-2' : 'pt-3'}" data-composer-images>
			<ImageStrip
				images={images.items.map((item) => ({ key: item.id, src: item.url, label: item.name ?? 'Image', status: item.status }))}
				onremove={(id) => {
					images.remove(id);
					textarea?.focus();
				}}
			/>
		</div>
	{/if}
	{#key backend}
		{#key speech}
			{#if speech}<Dictation draftKey={chatKey} bind:this={dictation} backend={speech} empty={!messageBody} {snapshot} {insert} />{/if}
		{/key}
	{/key}
	{#if compact}
		<div class="flex items-end">
			{@render attachButton()}
			<div class="composer-compact-field">
				{@render messageInput()}
				<span class="composer-placeholder" aria-hidden="true">{hint}</span>
			</div>
			{@render microphone()}
			{@render sendButton()}
		</div>
	{:else}
		{@render messageInput()}
	{/if}
	{#if origin}
		<p class="px-5 pb-1 text-[11px] leading-none text-(--chat-fg-subtle)" data-draft-origin>
			Draft from {origin.name}{#if origin.attachments > 0}{' '}· {origin.attachments === 1 ? 'with its image' : `with its ${origin.attachments} images`}{/if}
		</p>
	{/if}
	{#if images.error}
		<p class="px-5 pb-1 text-xs break-words text-(--chat-danger)" role="alert" data-image-error>{images.error}</p>
	{:else if blindModel}
		<p class="px-5 pb-1 text-xs text-(--chat-fg-subtle)" data-image-blind>This model cannot read images; it will see a placeholder instead.</p>
	{/if}

	{#if !compact}
		<!-- Wrap only if even the two model icons would crowd the actions. -->
		<div class="flex flex-wrap items-center gap-1 px-2 pb-2">
			<div class:builder={workChoice?.direct} class="composer-settings flex min-w-0 flex-1 max-sm:min-w-21 items-center gap-1 sm:flex-wrap">
				{#if showModelPicker}
					<ModelPicker {models} {providers} value={model} {thinkingLevel} onchange={onModelSettingsChange} disabled={modelPickersDisabled} />
				{:else if modelNote}
					<span class="truncate px-2 text-xs text-(--chat-fg-subtle)">{modelNote}</span>
				{/if}
				{#if showWorkerPicker}
					{#key workChoice?.id}
					<WorkerPicker
						{workChoice}
						models={workerModels}
						providers={workerProviders}
						{projectWorkerModels}
						{workerSettingsHref}
						{usesProjectWorkerDefault}
						{usesThreadWorkerDefault}
						model={workerModel}
						thinkingLevel={workerThinkingLevel}
						onModelChange={(entry) => onWorkerModelChange?.(entry)}
						onThinkingChange={(level) => onWorkerThinkingChange?.(level)}
						disabled={workerPickerDisabled}
					/>
					{/key}
				{/if}
			</div>

			<div class="ml-auto flex shrink-0 items-center gap-1.5 max-sm:gap-1">
				{@render attachButton()}
				{#if skills !== undefined && !discussion}
					<button
						type="button"
						class="grid size-9 place-items-center rounded-full transition-colors active:scale-95 {pickedSkills.length > 0 || skillPickerOpen
							? 'bg-(--chat-surface-2) text-(--accent-2)'
							: 'text-(--chat-fg-subtle) hover:bg-(--chat-surface-2) hover:text-(--chat-fg)'}"
						onclick={toggleSkillList}
						aria-label="Use a skill"
						aria-expanded={skillPickerOpen}
						title="Use a skill (type / to search)"
						data-skill-picker-toggle
					>
						<SkillIcon name="command" size={17} />
					</button>
				{/if}
				{#if tasks !== undefined && !discussion}
					<button
						type="button"
						class="grid size-9 place-items-center rounded-full transition-colors active:scale-95 {attached || pickerOpen
							? 'bg-(--chat-surface-2) text-(--accent-2)'
							: 'text-(--chat-fg-subtle) hover:bg-(--chat-surface-2) hover:text-(--chat-fg)'}"
						onclick={toggleList}
						aria-label="Message about a task"
						aria-expanded={pickerOpen}
						title="Message about a task (type # to search)"
						data-task-picker-toggle
					>
						<ClipboardListIcon class="size-4" />
					</button>
				{/if}
				{#if busy}
					<button
						type="button"
						class="grid size-9 place-items-center rounded-full bg-(--chat-fg) text-(--chat-bg) transition-transform active:scale-95"
						onclick={onstop}
						aria-label="Stop"
						title="Stop"
					>
						<SquareIcon class="size-3.5 fill-current" />
					</button>
				{/if}
				{@render microphone()}
				{@render sendButton()}
			</div>
		</div>
	{/if}
</form>

{#snippet messageInput()}
	<textarea
		bind:this={textarea}
		value={messageBody}
		oninput={(event) => {
			setMessageBody(event.currentTarget.value);
			autosize();
			syncTrigger();
		}}
		onkeyup={(event) => {
			if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') syncTrigger();
		}}
		onclick={syncTrigger}
		onfocus={() => (focused = true)}
		onblur={() => {
			focused = false;
			sync?.flush();
		}}
		{onkeydown}
		rows="1"
		placeholder={hint}
		class:composer-input-compact={compact}
		class="block max-h-[40dvh] w-full resize-none bg-transparent px-5 {discussion || attached || quotes.length > 0 ? 'pt-2' : images.count > 0 ? 'pt-2' : 'pt-4'} pb-2 text-base leading-relaxed outline-none placeholder:text-(--chat-fg-subtle)"
		aria-label={compact ? hint : 'Message'}
		enterkeyhint={coarse.current ? 'enter' : 'send'}
	></textarea>
{/snippet}

{#snippet attachButton()}
	<AttachButton {images} disabled={disabled || sending || uploading > 0} class={compact ? 'composer-attach-compact' : ''} onfiles={uploadFile ? addFiles : undefined} />
{/snippet}

{#snippet microphone()}
	{#if dictation?.available()}
		<button type="button" class="grid size-9 shrink-0 place-items-center rounded-full text-(--chat-fg-muted) hover:bg-(--chat-surface-2) hover:text-(--chat-fg) active:scale-95 disabled:opacity-40 {compact ? 'mb-1.5' : ''}"
			disabled={sending} title="Dictate message" aria-label="Dictate message" onclick={() => dictation?.start()}>
			<MicIcon class="size-4.5" />
		</button>
	{/if}
{/snippet}

{#snippet sendButton()}
	<button
		type="submit"
		class:send-compact={compact}
		class="send grid size-9 place-items-center rounded-full text-white transition-all active:scale-95 disabled:opacity-35 disabled:saturate-0"
		disabled={!canSend}
		aria-label="Send"
		title="Send"
	>
		<ArrowUpIcon class="size-4.5" strokeWidth={2.5} />
	</button>
{/snippet}

<style>
	.composer-settings { container: composer-settings / inline-size; }
	.composer-settings.builder { min-width: 10rem; }
	@container composer-settings (width < 16rem) {
		.builder :global(.model-thinking) { display: none; }
	}
	@media (width < 40rem) {
		.composer-settings :global(.chip) { min-width: 2.5rem; height: 2.5rem; justify-content: center; }
	}
	.composer-compact { border-radius: 1.5rem; box-shadow: none; }
	.composer-compact-field { position: relative; min-width: 0; flex: 1; }
	.composer-compact .composer-input-compact {
		min-height: 2.875rem;
		padding: 0.6875rem 0;
		line-height: 1.5rem;
	}
	.composer-input-compact::placeholder { opacity: 0; }
	.composer-placeholder {
		display: none;
		position: absolute;
		inset: 0.6875rem 0 auto;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--chat-fg-subtle);
		font-size: 1rem;
		line-height: 1.5rem;
		pointer-events: none;
	}
	.composer-input-compact:placeholder-shown + .composer-placeholder { display: block; }
	.composer-compact :global(.composer-attach-compact) { width: 2.75rem; height: 2.875rem; flex: none; }
	.composer-compact .send-compact { flex: none; margin: 0 0.3125rem 0.3125rem; min-height: 2.25rem; }

	.skill-chip {
		display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 3px 0 9px; border-radius: 999px; font-size: 12px; font-weight: 600;
		background: color-mix(in srgb, var(--accent-2) 18%, transparent); color: light-dark(#4f46e5, #a5b4fc);
		animation: skill-pop 0.3s cubic-bezier(0.3, 0.75, 0.25, 1);
	}
	.skill-chip button { display: grid; place-items: center; width: 20px; height: 20px; border-radius: 999px; }
	.skill-chip button:hover { background: color-mix(in srgb, currentColor 15%, transparent); }
	@keyframes skill-pop { from { transform: scale(0.85); opacity: 0; } }
	@media (prefers-reduced-motion: reduce) { .skill-chip { animation: none; } }

	.send {
		background: var(--chat-grad);
		background-size: 150% 150%;
		box-shadow: 0 4px 14px -4px color-mix(in oklab, var(--accent-3) 60%, transparent);
	}
	.composer:focus-within {
		border-color: color-mix(in oklab, var(--accent-2) 45%, var(--chat-border));
	}
</style>
