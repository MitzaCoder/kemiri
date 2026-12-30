<script lang="ts">
 import { inspectorHref } from '#lib/backends.js';
	import ChatViewSwitch from "./chat/ChatViewSwitch.svelte";
	import { chatView } from "#lib/chat/view.svelte.js";
	import { provideProjectApps, useProjectApps } from '#lib/agent-apps.svelte.js';
	import { appCountLabel, appCounts } from '#lib/agent-apps.js';
	import RunningApps from '#lib/components/apps/RunningApps.svelte';
	import { rememberConversationView, conversationBack } from "#lib/conversation-navigation.svelte.js";
	import { agentWaitingForUser } from '#lib/agent-activity.js';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import BellOffIcon from '@lucide/svelte/icons/bell-off';
	import CalendarClockIcon from '@lucide/svelte/icons/calendar-clock';
	import PanelsTopLeftIcon from '@lucide/svelte/icons/panels-top-left';
	import GlobeIcon from '@lucide/svelte/icons/globe';
	import LegacyBrowserPanel from '#lib/components/browser/LegacyBrowserPanel.svelte';
	import BrowserPanel from '#lib/components/browser/BrowserPanel.svelte';
	import { provideBrowserOpener, provideSharedBrowser, useSharedBrowser } from '#lib/shared-browser.svelte.js';
	import { browserTabOffered, heldBy, tabsOfProject } from '#lib/shared-browser.js';
	import GitCompareArrowsIcon from '@lucide/svelte/icons/git-compare-arrows';
	import ProjectMuteMenu from '#lib/components/alerts/ProjectMuteMenu.svelte';
	import PanelRightIcon from '@lucide/svelte/icons/panel-right';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import ProjectArtifactsPanel from '#lib/components/artifacts/ProjectArtifactsPanel.svelte';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import TerminalIcon from '@lucide/svelte/icons/terminal';
	import { untrack, type Component } from 'svelte';
	import { countWorkersOutsideModels, PROJECT_WORKER_MODELS } from '#lib/workers.js';
	import { page } from '$app/state';
	import { projectsNav } from '#lib/projects-nav.svelte.js';
	import { getCoordinatorCreation } from '#lib/coordinator-creation.js';
	import { beforeNavigate, goto } from '$app/navigation';
	import { builderLabel, saveChatWork } from '#lib/chat-work.js';
	import CoordinatorMark from './CoordinatorMark.svelte';
	import type { ProjectThreadMessages } from '#lib/thread-messages.svelte.js';
	import { threadMessageHref, threadMessageAnchor, type ThreadMessageLinks } from '#lib/thread-messages.js';
	import ThreadMessagesFeed from './ThreadMessagesFeed.svelte';
	import LandingTurn from './LandingTurn.svelte';
	import { landingTurnPresentation, provideLandingTurn } from '#lib/landing-turn.js';
	import CoordinatorManager from './CoordinatorManager.svelte';
	import { COORDINATOR_COLORS, coordinatorColor, coordinatorHref, coordinatorOfThread, coordinatorRoster, coordinatorShortcut, coordinatorStorageKey, readCoordinatorPreference, rowsThatNeedYou, saveCoordinatorPreference, scopedQuestions, scopedTasks, taskCoordinator } from '#lib/coordinators.js';
	import { provideCoordinatorTaskView } from '#lib/coordinator-task-view.js';
	import type { ThreadSummary, ThreadsUpdateRequest } from '@kemiri/protocol';
	import FolderIcon from '@lucide/svelte/icons/folder';
	import FilesHost from './files/FilesHost.svelte';
	import { provideFilesNavigation } from '#lib/code/files-navigation.svelte.js';
	import PhoneCodeSheet from './files/PhoneCodeSheet.svelte';
	import { provideCodeTabNavigation } from '#lib/code/code-tab-navigation.svelte.js';
	import { provideCodeResume } from '#lib/code/code-resume-context.js';
	import ChangesHost from './changes/ChangesHost.svelte';
	import { openWorkingChanges } from '#lib/code/working-changes-navigation.js';
	import { withChanges, withChangesStart } from '#lib/code/project-changes.js';
	import { PROJECT_ROOT } from '#lib/code/file-location.js';
	import ArchivedBanner from '#lib/components/ArchivedBanner.svelte';
	import Banner from '#lib/components/Banner.svelte';
	import ConnectionBadge from '#lib/components/ConnectionBadge.svelte';
	import ContextPanel from '#lib/components/ContextPanel.svelte';
	import BoardPanel from '#lib/components/BoardPanel.svelte';
	import PullRequestsPanel from './PullRequestsPanel.svelte';
	import AnswersPanel from '#lib/components/answers/AnswersPanel.svelte';
	import { answerFromUrl, answersByReply, answersSupported } from '#lib/answers.js';
	import type { ProjectAnswers } from '#lib/answers.svelte.js';
	import type { Answer } from '@kemiri/protocol';
	import ProjectPanelTabs from './ProjectPanelTabs.svelte';
	import BackgroundPanel from '#lib/components/BackgroundPanel.svelte';
	import ArtifactStrip from '#lib/components/artifacts/ArtifactStrip.svelte';
	import ConversationSwitcher from './ConversationSwitcher.svelte';
	import JobQuestionLine from './JobQuestionLine.svelte';
	import ThreadStopDialog from './ThreadStopDialog.svelte';
	import { backgroundJobFacts, jobReportNote, jobStateLine } from '#lib/background-job-page.js';
	import PinIcon from '@lucide/svelte/icons/pin';
	import CircleStopIcon from '@lucide/svelte/icons/circle-stop';
	import ReplyIcon from '@lucide/svelte/icons/reply';
	import TaskCloseDialog from '#lib/components/TaskCloseDialog.svelte';
	import TaskSheet from '#lib/components/TaskSheet.svelte';
	import RefCardHost from '#lib/components/RefCardHost.svelte';
	import TasksPanel from '#lib/components/TasksPanel.svelte';
	import type { ProjectOverview } from '#lib/coordinator-overview.svelte.js';
	import TasksView from '#lib/components/TasksView.svelte';
	import { provideTaskFilter, tasksView } from '#lib/tasks-view.svelte.js';
	import ConversationSidebar from '#lib/components/ConversationSidebar.svelte';
	import DeployBanner from '#lib/components/DeployBanner.svelte';
	import UsagePauseBanner from '#lib/components/usage/UsagePauseBanner.svelte';
	import DiskMenuRows from '#lib/components/DiskMenuRows.svelte';
	import { lowDisks } from '@kemiri/client';
	import MemoryPanel from '#lib/components/MemoryPanel.svelte';
	import SkillsPanel from '#lib/components/skills/SkillsPanel.svelte';
	import { ProjectSkills } from '#lib/project-skills.svelte.js';
	import ProjectsMenuButton from '#lib/components/ProjectsMenuButton.svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { PROJECTS_NAV_WIDE_QUERY } from '#lib/projects.js';
	import ReleaseLine from '#lib/components/ReleaseLine.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Popover from '#lib/components/ui/popover/index.js';
	import { Separator } from '#lib/components/ui/separator/index.js';
	import Composer from '#lib/components/chat/Composer.svelte';
	import { provideAttachmentRead, provideFileDownload } from '#lib/chat/file-scope.js';
	import type { ChatFile, ProjectSkill } from '@kemiri/protocol';
	import { draftKey } from '#lib/drafts.js';
	import { draftChannel } from '#lib/draft-channel.js';
	import EmptyState from '#lib/components/chat/EmptyState.svelte';
	import { ChatPageFeed } from '#lib/chat/page-feed.svelte.js';
	import TranscriptColumn from '#lib/components/chat/TranscriptColumn.svelte';
	import { setContext, tick as afterRender } from 'svelte';
	import { claimDiscussionNavigation, discussionNavigation } from '#lib/artifact-discuss.svelte.js';
	import { settledDiscussionTask } from '#lib/artifact-discuss.js';
	import { DISCUSSION_CHAT, type DiscussionChat } from '#lib/discussion-chat.js';
	import { provideArtifactScope } from '#lib/artifacts.svelte.js';
	import { taskOptions } from '#lib/task-chat.js';
	import { boardTaskLinks, provideTaskLinks } from '#lib/task-links.svelte.js';
	import { type ProjectRefStatus, provideRefLinks } from '#lib/ref-links.svelte.js';
	import { projectHref, projectSkillsHref, threadHref, workerHref } from '#lib/backends.js';
	import type { GlanceIdentity } from '#lib/glance.js';
	import { backendSettingsHref, projectAdvancedHref, projectSettingsHref } from '#lib/settings.js';
	import { terminalHref } from '#lib/terminal.js';
	import {
		harness,
		modelLabel,
		ProjectMemory,
		ProjectSchedules,
		ProjectWorkers,
		type BackendConnection,
		type ChatSession,
		type ProjectContext
	} from '#lib/harness.svelte.js';
	import AlertInboxButton from './alerts/AlertInboxButton.svelte';
	import PhoneProjectTabs from './PhoneProjectTabs.svelte';
	import { phoneNavigation } from '#lib/chat/phone-navigation.js';
	import { sidebarTabLabel, DEFAULT_SIDEBAR_TAB, SIDEBAR_DOCKED_QUERY, visibleSidebarTabs, type SidebarTab } from '#lib/sidebar.js';
	import { questionBadgeText, questionsWaitingLabel } from '#lib/board.js';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import { alerts } from '#lib/alerts.svelte.js';
	import { projectMuteMenuState } from '#lib/alert-quiet.js';
	import { notifications } from '#lib/notifications.svelte.js';
	import { taskFromUrl, withTask } from '#lib/tasks.js';
	import { provideCodeDock, type DockTab, type ReaderPanel } from '#lib/code/code-dock.js';
 import { provideCodeChips } from '#lib/code/code-chips.js';
	import type { BoardTimelineEntry, CodeContextAnchor } from '@kemiri/protocol';
	import { codeViewOpen, codeTaskId, dockWidth, codeChatStatus, chatShortcut } from '#lib/code/code-chat.js';
	import { changesFromUrl } from '#lib/code/project-changes.js';
	import { fileFromUrl } from '#lib/code/file-location.js';
	import { taskReviewSupported } from '#lib/code/task-code-review.js';
	import { questionNeedsAnswer } from '#lib/question-clarify.js';
	import { taskSheetViewport } from '#lib/task-sheet-viewport.js';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import ChevronUpIcon from '@lucide/svelte/icons/chevron-up';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import { connectionView } from '#lib/connection.js';
	import { headerHasRoomForApps, headerLayout, visibleHeaderActions } from '#lib/chat/header.js';
	import { memoryExtractionFor, type MemoryExtraction } from '#lib/memory.js';
	import { elapsedFor } from '#lib/relative-time.js';
	import { CHAT_COLUMN_CLASS } from '#lib/chat/layout.js';
	import { buildTranscript, failedReplies, liveState, turnText } from '#lib/transcript.js';
	import { visibleReplyText } from '#lib/chat/clean-transcript.js';
	import { inputContent, type HeldImage } from '#lib/chat/images.js';
	import { WaitingMessages } from '#lib/waiting.svelte.js';
	import { withWaiting } from '#lib/waiting.js';
	import { threadActivityLine, type ThreadCards } from '#lib/threads.js';
	import type { ProjectThreads } from '#lib/threads.svelte.js';
	import { backgroundJobCounts, isHtmlArtifact, threadState, type Artifact } from '@kemiri/protocol';
	import { isMainThread, shouldSendWorkerDefaults, threadFromAnchor } from '@kemiri/client';
	import type { MemoryScope, ModelInfo, ModelRef, ThinkingLevel } from '@kemiri/protocol';

	/**
	 * One project's coordinator conversation: the transcript, the composer, the
	 * model and thinking level the composer changes, the workers it delegates to,
	 * the conversation's context and the project's memory. Panels share one
	 * resizable right sidebar (a full-screen sheet below 72rem).
	 *
	 * With `threadId` this is a background job's chat instead: the same transcript and composer, typed into
	 * directly, under a header that says it is a background job of main and leads back to main. It has its own
	 * Workers and Info tabs, and shares the project's Board, Memory and Background jobs panels.
	 */
	let {
		backend,
		projectId,
		threadId: threadParam, shown, projectReads, prefetchCoordinator, answers
	}: { backend: BackendConnection; projectId: string; threadId?: string; shown: boolean; projectReads: { board?: ProjectBoard; threads?: ProjectThreads; memory?: ProjectMemory; schedules?: ProjectSchedules; refStatus?: ProjectRefStatus; peerLog?: ProjectThreadMessages; overview?: ProjectOverview }; prefetchCoordinator: (id: string) => void; answers?: ProjectAnswers } = $props();

	/** The background job this chat is; undefined for main ("main" in the route reads as main too). */
	const threadId = $derived(isMainThread(threadParam) ? undefined : threadParam);
	const isThread = $derived(threadId !== undefined);
	const taskFilter = provideTaskFilter();
	$effect(() => { if (shown) tasksView.useProject(`${backend.id}:${projectId}`); });

	/** The parts of the transcript column the chat drives: following new output. */
	type TranscriptHandle = {
		openChapters(): void;
		scrollToBottom(behavior?: ScrollBehavior): void;
		follow(): void;
	};

	const project = $derived(backend.projects.find((entry) => entry.id === projectId));
	setContext(PROJECT_WORKER_MODELS, () => project?.workerModels);
	const codeResume = untrack(() => provideCodeResume(backend.id, projectId, threadId));
	const codeTabs = provideCodeTabNavigation(codeResume);
	beforeNavigate(() => { if (shown) codeResume?.flushPlace(); });
	function reopenCode(tab?: 'files' | 'changes') {
		const href = codeResume?.href(new URL(page.url.href), tab);
		if (!href) return false;
		const from = page.url.pathname + page.url.search + page.url.hash;
		void goto(href, { reset: false, persistState: true, state: { ...page.state, filesFrom: from, changesFrom: from, searchFiles: false, resumeCode: true } });
		return true;
	}
	const filesNavigation = provideFilesNavigation(() => shown && backend.features?.includes('project-files') === true,
		() => threadId ? { kind: 'thread', threadId } : PROJECT_ROOT, () => threadId ? undefined : project?.path, () => backend.features?.includes('project-files') === true);

	provideAttachmentRead(() => ({ backendId: backend.id, read: (url) => backend.attachmentRequest(url) }));
	provideFileDownload(async file => {
		const response = await backend.attachmentRequest(file.url);
		const url = URL.createObjectURL(await response.blob());
		const link = document.createElement('a'); link.href = url; link.download = file.name; link.click();
		setTimeout(() => URL.revokeObjectURL(url), 60_000);
	});
	async function uploadFile(file: File): Promise<ChatFile> {
		const query = new URLSearchParams({ name: file.name, ...(threadId ? { threadId } : {}) });
		return (await backend.attachmentRequest(`/attachments/${projectId}?${query}`, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file })).json();
	}
	const apps = useProjectApps(() => backend.supports('apps') ? { client: backend.client, projectId } : undefined);
	provideProjectApps(apps);
	const sharedBrowser = useSharedBrowser(() => backend.supports('shared-browser') ? { client: backend.client } : undefined);
	provideSharedBrowser(sharedBrowser);
	/** The Browser tab is offered once the owner turned the shared browser on for this computer. */
	const browserOffered = $derived(browserTabOffered(sharedBrowser.current?.status));
	const browserTabs = $derived(tabsOfProject(sharedBrowser.current?.status, projectId));
	const modernBrowser = $derived(!!sharedBrowser.current?.navigation && sharedBrowser.current.status?.capabilities.navigation === true);
	const browserAttention = $derived(browserTabs.find(t => t.driver === 'waiting' || t.signIn) ?? browserTabs.find(t => t.obstacle?.kind === 'verification'));
	const browserCount = $derived(browserTabs.reduce((n, t) => n + 1 + (t.children?.length ?? 0), 0));
	const heldTab = $derived(browserTabs.find(tab => heldBy(tab, backend.client.browserHolder)));
	let browserPanelRef = $state<BrowserPanel>();
	let browserTabId = $state<number>();
	let browserView = $state<'live' | 'sites'>('live');
	provideBrowserOpener(tabId => { browserTabId = tabId; browserView = 'live'; sidebarTab = 'browser'; sidebarOpen = true; });
	const runningAppCounts = $derived(appCounts(apps.current?.apps ?? []));
	provideArtifactScope(() => ({ client: backend.client, projectId, available: backend.supports('artifacts') }));

	let session = $state<ChatSession | undefined>(undefined);
	let workers = $state<ProjectWorkers | undefined>(undefined);
	let projectContext = $state<ProjectContext | undefined>(undefined);
	const memory = $derived(projectReads.memory);
	const schedules = $derived(projectReads.schedules);
	const board = $derived(projectReads.board);
	const threads = $derived(projectReads.threads);
	let aborting = $state(false);
	let sendError = $state<string | undefined>(undefined);
	let modelError = $state<string | undefined>(undefined);
	let savingThreadModelSettings = $state(false);
	let transcript = $state<TranscriptHandle | undefined>(undefined);
	let composerHeight = $state(0);
	let chatBannerHost = $state<HTMLElement>();
	$effect(() => {
		const host = chatBannerHost;
		if (!shown || !host || inCode) return;
		alerts.chatBannerHost = host;
		return () => { if (alerts.chatBannerHost === host) alerts.chatBannerHost = undefined; };
	});
	const composerOwner = {};
	$effect(() => {
		if (!shown) return;
		alerts.setComposerHeight(composerOwner, inCode && !dockOpen ? 96 : composerHeight);
		return () => alerts.clearComposerHeight(composerOwner);
	});

	let composer = $state<{ attachTask(id: string): void; focus(): void; addQuote(quote: string): void; addCodeAnchors(anchors: CodeContextAnchor[], preset?: string): boolean; addSkill(name: string): void; restore(text: string, taskId?: string, images?: HeldImage[], files?: ChatFile[], codeAnchors?: CodeContextAnchor[]): void } | undefined>(undefined);
	let openFileAnchor = $state<CodeContextAnchor>();
 provideCodeChips({ enabled: () => backend.supports('code-chips'), openFile: anchor => { openFileAnchor = readerSelected ? undefined : anchor; readerPanel?.openFile(anchor); }, ask: (anchors, preset) => {
  selectDockTab('chat');
  if (readerSelected) { readerPanel?.ask(anchors, preset); return; }
  if (!composer?.addCodeAnchors(anchors, preset)) { alertsMessage('Remove a code chip before adding more.'); return; }
  setDockOpen(true); void afterRender().then(() => composer?.focus());
 } });
 function alertsMessage(message: string) { sendError = message; setDockOpen(true); }
 setContext<() => DiscussionChat | undefined>(DISCUSSION_CHAT, () => isThread && !coordinatorChat ? undefined : {
		backend, projectId,
		relevant(taskId, at) {
			const task = board?.tasks.find(task => task.id === taskId);
			return settledDiscussionTask(task) && (!task?.settledAt || Date.parse(task.settledAt) <= at);
		}
	});
	let discussionNotice = $state<string>();
	$effect(() => {
		if (!shown || discussionNavigation.path !== page.url.pathname || (isThread && !coordinatorChat) || !claimDiscussionNavigation(discussionNavigation.sequence)) return;
		const name = discussionNavigation.projectName;
		discussionNotice = name ? `Opened main chat in ${name}.` : undefined;
		sidebarOpen = false;
		void afterRender().then(() => composer?.focus());
		const timeout = setTimeout(() => { discussionNotice = undefined; }, 4500);
		return () => clearTimeout(timeout);
	});

	/** The right sidebar: open, which tab, and whether it fills the chat area. */
	let sidebarOpen = $state(false);
	const pullReviewOpen = $derived(backend.features?.includes("pull-diffs") && (page.url.searchParams.has("pullReview") || page.url.searchParams.has("pull")));
	let sidebarTab = $state<SidebarTab>(DEFAULT_SIDEBAR_TAB);
	const dockedSidebar = new MediaQuery(SIDEBAR_DOCKED_QUERY);
	let sidebarToggle = $state<HTMLElement | null>(null);
	let panelTabs = $state<ReturnType<typeof ProjectPanelTabs>>();
	let sidebarExpanded = $state(false);
	const inCode = $derived(shown && codeViewOpen(page.url, backend.features));
	const browserShowing = $derived(shown && sidebarOpen && sidebarTab === 'browser' && !inCode && modernBrowser);
	const browserSelectionKey = $derived(`browser-tab:${backend.id}:${projectId}`);
	$effect(() => {
		const key = browserSelectionKey;
		try { browserTabId = Number(localStorage.getItem(key)) || undefined; } catch { /* storage disabled */ }
	});
	// The sheet and dock remount on rotation. Only an actual exit ends the lease.
	$effect(() => {
		const feed = sharedBrowser.current;
		const id = browserTabId;
		if (!browserShowing || !feed || id === undefined) return;
		try { localStorage.setItem(browserSelectionKey, String(id)); } catch { /* storage disabled */ }
		return () => feed.leave(id);
	});
	const autoExpand = $derived(browserShowing && sharedBrowser.current?.granted !== undefined);
	let collapsedWhileDriving = $state(false);
	$effect(() => { if (!autoExpand) collapsedWhileDriving = false; });
	const panelExpanded = $derived(sidebarExpanded || (autoExpand && !collapsedWhileDriving));
	const supportsAnswers = $derived(answersSupported(backend.features));
	const answerId = $derived(shown && supportsAnswers && !page.url.searchParams.has('notice') ? answerFromUrl(page.url) : undefined);
	const answerReplies = $derived(answers && supportsAnswers ? answersByReply(answers.answers, threadId ?? 'main') : undefined);
	$effect(() => {
		if (answerId) {
			if (untrack(() => sidebarTab !== 'answers' || !sidebarOpen)) sidebarExpanded = true;
			sidebarTab = 'answers';
			sidebarOpen = true;
		}
	});
	/** This project's skills, read when the Skills tab or the message box's skill picker first needs them. */
	const projectSkills = $derived(backend.supports('project-skills') ? new ProjectSkills(backend, projectId) : undefined);
	$effect(() => { const held = projectSkills; return () => held?.dispose(); });
	// The old Project settings → Skills link lands here, on the tab.
	$effect(() => {
		if (shown && !isThread && page.url.searchParams.get('panel') === 'skills' && sidebarTabs.includes('skills')) {
			sidebarTab = 'skills'; sidebarOpen = true;
			void goto(page.url.pathname, { reset: false, replace: true });
		}
	});
	rememberConversationView(() => ({ open: sidebarOpen, tab: sidebarTab, expanded: sidebarExpanded, tasksMode: tasksView.mode, taskFocus: taskFilter.focus }), saved => {
		sidebarOpen = saved.open; sidebarTab = saved.tab; sidebarExpanded = saved.expanded;
		if (saved.tasksMode) tasksView.set(saved.tasksMode);
		if (saved.taskFocus) taskFilter.focusOn(saved.taskFocus); else taskFilter.clearFocus();
	}, () => shown);

	const supportsWorkers = $derived(backend.supports('workers'));
	const supportsBoard = $derived(backend.supports('board'));
	// With task reports the Board tab is the Tasks view, and `?task=<id>` opens a task's sheet over the chat.
	const supportsTasks = $derived(supportsBoard && backend.supports('task-reports'));
	const supportsOverview = $derived(supportsTasks && backend.features?.includes('coordinator-overview') === true);
	const overviewSelected = $derived(supportsOverview && tasksView.mode === 'overview');
	const boardTabName = $derived(supportsTasks ? 'Tasks' : 'Board');
	/** Task links in the chat, and the composer's task reference, need the board and the server's task reports. */
	const supportsTaskReports = $derived(backend.supports('task-reports'));
	const taskLinks = $derived(supportsTaskReports && board !== undefined ? boardTaskLinks(() => board?.board?.tasks ?? [], () => board?.board?.questions ?? [], () => threadList) : undefined);
	provideTaskLinks(() => taskLinks);
	/** Keys and PR numbers link through the project's settings; the board's refs show the state the backend reads. */
	const refStatus = $derived(projectReads.refStatus);
	provideRefLinks(() => ({ links: project?.links, status: (ref) => refStatus?.status(ref) }));
	const showProjectMuteMenu = $derived(project !== undefined && (backend.supports('notifications') || backend.supports('in-app-alerts')));
	/** A worker a schedule started says which schedule; the names come from the project's schedule list. */
	/** Info needs the `context` feature, Workers the `workers` one, Memory the `memory` one. */
	const projectMute = $derived(projectMuteMenuState(notifications.settings, backend.id, projectId, notifications.muteClock));
	const supportsThreads = $derived(backend.supports('threads'));
	const sidebarTabs = $derived(visibleSidebarTabs((feature) => backend.supports(feature), { background: true, answers: supportsAnswers, pullRequests: backend.features?.includes('pull-requests') === true, browser: browserOffered }));
	/** This thread as the list has it; undefined on main's chat and while the list loads. */
	let archivedThread = $state<ThreadSummary>();
	const thread = $derived(threadId === undefined ? undefined : threads?.thread(threadId) ?? (archivedThread?.id === threadId ? archivedThread : undefined));
	const threadList = $derived(threads?.threads ?? []);
	const supportsCoordinators = $derived(backend.supports('coordinators'));
	const supportsAssignment = $derived(backend.supports('task-coordinator'));
	const supportsPeerMessages = $derived(backend.supports('coordinator-messages'));
	const roster = $derived(coordinatorRoster(threadList, supportsCoordinators));
	const peerLog = $derived(projectReads.peerLog);
	const peerMessages = $derived(peerLog ? new Map(peerLog.messages.map(message => [message.id, message])) : undefined);
	const peerLinks: ThreadMessageLinks = {
		thread: id => threads?.thread(id) ?? (archivedThread?.id === id ? archivedThread : undefined),
		chat: (id, message) => threadMessageHref(backend.id, projectId, id, message),
		task: id => taskLink(id),
	};
	let peerPanel = $state(false);
	const peerAnchor = $derived.by(() => {
		if (!shown || !page.url.hash.startsWith('#peer-')) return undefined;
		try { return decodeURIComponent(page.url.hash.slice(6)); } catch { return undefined; }
	});

	const coordinatorId = $derived(thread?.kind === 'coordinator' ? thread.id : coordinatorOfThread(threadId, threadList));
	const viewingCoordinator = $derived(roster.find(row => row.id === coordinatorId));
	const coordinatorChat = $derived(supportsCoordinators && (!isThread || thread?.kind === 'coordinator'));
	const archivedCoordinator = $derived(coordinatorChat && thread?.archived === true);
	const chatCoordinator = $derived(coordinatorChat ? (archivedCoordinator ? thread : viewingCoordinator) : undefined);
	const workChoice = $derived(backend.supports('chat-work') && chatCoordinator && !archivedCoordinator ? {
		id: chatCoordinator.id,
		title: chatCoordinator.title,
		direct: chatCoordinator.work === 'direct',
		choose(direct: boolean) { return saveChatWork(threads, this.id, direct); }
	} : undefined);
	const showBackToProject = $derived(isThread && !coordinatorChat);
	/** A background job's chat: the main chat's bar, with its state under the title and its own actions in More. */
	const jobChat = $derived(showBackToProject && thread !== undefined ? thread : undefined);
	const parentTitle = $derived(supportsCoordinators ? viewingCoordinator?.title ?? 'General' : 'Main chat');
	const parentHref = $derived(supportsCoordinators ? coordinatorHref(backend.id, projectId, coordinatorId) : projectHref(backend.id, projectId));
	const jobState = $derived(jobChat ? jobStateLine(jobChat.state ?? threadState(jobChat), parentTitle) : undefined);
	let stopOpen = $state(false);
	const storageHref = $derived(backend.supports('storage-summary') ? backendSettingsHref(backend.id, 'storage') : backend.supports('storage') ? projectAdvancedHref(backend.id, projectId, 'storage') : undefined);
	const diskLow = $derived(backend.supports('server-status') && lowDisks(backend.status).length > 0);
	const jobs = $derived(supportsCoordinators ? threadList.filter(row => row.kind !== 'coordinator' && (row.parentThreadId ?? 'main') === coordinatorId) : threadList);
	let manager = $state<'manage' | ThreadSummary>();
	const coordinatorCreation = getCoordinatorCreation();
	function openCoordinatorCreation() { coordinatorCreation.open(backend, projectId); }
	let taskScope = $state<'coordinator' | 'all'>('coordinator');
	let hiddenCoordinators = $state<Set<string>>(new Set());
	const scopeKey = $derived(coordinatorStorageKey(backend.id, projectId, `scope:${threadId ?? 'main'}`));
	const otherAttention = $derived(rowsThatNeedYou(roster.filter(row => row.id !== coordinatorId)));
	const landingTurn = $derived(landingTurnPresentation(backend.supports('landing-turn') ? threads?.landingTurn : undefined, roster));
	provideLandingTurn(() => ({ turn: landingTurn, threads: threadList }));
	provideCoordinatorTaskView(() => supportsAssignment && roster.length ? { roster: [...roster, ...(threads?.archived ?? []).filter(row => row.kind === 'coordinator')], threads: threadList, coordinatorId: taskScope === 'coordinator' ? coordinatorId : undefined, hidden: hiddenCoordinators } : undefined);
	$effect(() => {
		taskScope = (readCoordinatorPreference(scopeKey) ?? readCoordinatorPreference(coordinatorStorageKey(backend.id, projectId, 'scope'))) === 'all' ? 'all' : 'coordinator';
		hiddenCoordinators = new Set();
	});
	function setTaskScope(scope: 'coordinator' | 'all') {
		taskScope = scope;
		if (scope === 'all') hiddenCoordinators = new Set();
		saveCoordinatorPreference(scopeKey, scope);
	}
	function showAllTasks() { setTaskScope('all'); openBoard(); if (overviewSelected) sidebarExpanded = true; }
	const overviewScope = $derived(taskScope === 'all' && roster.length > 1 ? null : coordinatorId);
	const overview = $derived(projectReads.overview);
	let rosterOpen = $state(false);
	$effect(() => {
		const reader = overview;
		if (!shown || !supportsOverview || !reader) return;
		if (sidebarOpen && sidebarTab === 'board' && overviewSelected) {
			const scope = overviewScope;
			return untrack(() => reader.follow(scope));
		}
		if (rosterOpen) return untrack(() => reader.follow(null));
	});
	const enterOverview = $derived(shown && supportsOverview && page.url.searchParams.has('overview'));
	$effect(() => {
		if (enterOverview) untrack(openThisOverview);
	});
	function openThisOverview() {
		setTaskScope('coordinator');
		tasksView.set('overview');
		sidebarTab = 'board';
		sidebarOpen = true;
		sidebarExpanded = true;
		peerPanel = false;
	}
	const overviewHref = (id: string) => `${coordinatorHref(backend.id, projectId, id)}?overview`;
	function onOverviewCoordinator(id: string, event: MouseEvent) {
		if (id === coordinatorId && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
			event.preventDefault();
			openThisOverview();
		}
	}
	function overviewQuestionHref(id: string) {
		const query = new URLSearchParams(page.url.search);
		query.delete('task');
		query.set('question', id);
		return `${page.url.pathname}?${query}`;
	}
	function openAllTaskItems() {
		taskScope = 'all';
		hiddenCoordinators = new Set();
		peerPanel = false;
		openBoard();
	}
	function openQuestion(id: string) {
		const taskId = board?.board?.questions.find(question => question.id === id)?.taskId;
		if (taskId && supportsTasks && board?.task(taskId)) {
			void goto(`${answerTaskHref(taskId)}#task-question-${encodeURIComponent(id)}`, { reset: false, replace: true });
		} else {
			if (tasksView.mode !== 'list') tasksView.set('list');
			openAllTaskItems();
		}
	}
	$effect(() => {
		if (!shown) return;
		const url = page.url;
		const id = url.searchParams.get('question');
		const notice = url.searchParams.get('notice');
		if (notice) {
			// Let the layout finish attaching history state; its shallow navigation would cancel ours.
			if (!page.state.navigation) return;
			// A notification is a fresh visit, not a sheet over the previously visible project.
			// Replace the landing URL with its chat before pushing the normal detail URL.
			const answer = answerFromUrl(url);
			const task = url.searchParams.get('task');
			let parent = url.pathname;
			if (notice === 'owner') {
				if ((task && !board?.loaded) || (answer && supportsAnswers && !answers?.loaded)) return;
				const owner = task ? board?.task(task)?.coordinatorId : answers?.answers.find(item => item.id === answer)?.coordinatorId;
				parent = coordinatorHref(backend.id, projectId, owner);
			}
			sidebarOpen = false;
			sidebarExpanded = false;
			const query = new URLSearchParams(url.search);
			query.delete('notice');
			const detail = `${parent}?${query}${url.hash}`;
			untrack(() => void goto(parent, { replace: true, reset: false, persistState: true, state: page.state }).then(() => {
				if (page.url.pathname === parent && !page.url.search) return goto(detail, { reset: false });
			}));
			return;
		}
		if (id && board?.loaded) untrack(() => openQuestion(id));
		else if (page.url.hash === '#later') untrack(() => {
			if (tasksView.mode === 'overview') tasksView.set('list');
			openAllTaskItems();
		});
	});
	function seen(id: string): string | null {
		return projectsNav.coordinatorSeen(coordinatorStorageKey(backend.id, projectId, `seen:${id}`));
	}
	$effect(() => {
		if (!shown || !coordinatorChat || viewingCoordinator?.id !== (threadId ?? 'main') || !viewingCoordinator) return;
		projectsNav.rememberCoordinator(coordinatorStorageKey(backend.id, projectId, 'last'), viewingCoordinator.id);
		if (viewingCoordinator.lastReplyAt) projectsNav.markCoordinatorSeen(coordinatorStorageKey(backend.id, projectId, `seen:${viewingCoordinator.id}`), viewingCoordinator.lastReplyAt);
	});
	let reportedChatRead: string | undefined;
	$effect(() => {
		if (!shown || (isThread && !coordinatorChat) || !backend.ready || !backend.supports('notification-resolved-push')) {
			reportedChatRead = undefined;
			return;
		}
		const through = session?.entries.findLast(entry => entry.kind === 'pi.assistant')?.id;
		if (!through) return;
		const scope = JSON.stringify([backend.id, projectId, coordinatorId, through]);
		const report = () => {
			if (document.visibilityState !== 'visible' || reportedChatRead === scope) return;
			reportedChatRead = scope;
			void backend.client.reportNotificationChatRead(notifications.deviceId, { projectId, coordinatorId, through }).catch(() => {
				if (reportedChatRead === scope) reportedChatRead = undefined;
			});
		};
		report();
		document.addEventListener('visibilitychange', report);
		return () => document.removeEventListener('visibilitychange', report);
	});

	function switchCoordinator(id: string) {
		const href = coordinatorHref(backend.id, projectId, id);
		if (href !== page.url.pathname) void goto(href);
	}
	function coordinatorKeys(event: KeyboardEvent) {
		if (!shown || event.defaultPrevented || manager || coordinatorCreation.isOpen() || roster.length < 2) return;
		const index = coordinatorShortcut(event);
		const target = index === undefined ? undefined : roster[index];
		if (target) { event.preventDefault(); switchCoordinator(target.id); }
	}
	const panelWorkers = $derived(supportsAssignment && taskScope === 'coordinator'
		? (workers?.allWorkers ?? []).filter(worker => coordinatorOfThread(worker.threadId, threadList) === coordinatorId)
		: supportsAssignment ? (workers?.allWorkers ?? []).filter(worker => !hiddenCoordinators.has(coordinatorOfThread(worker.threadId, threadList))) : workers?.workers ?? []);
	const taskChoices = $derived((!isThread || coordinatorChat) && supportsTaskReports && board !== undefined ? taskOptions(supportsAssignment ? scopedTasks(board.tasks, coordinatorId) : board.tasks) : undefined);
	const adminWaiting = $derived(backend.adminRequests.filter(r=>r.projectId===projectId && r.status==='waiting').length);
	/** The rows under Needs you in the list the Tasks button opens: this coordinator's, or everyone's. */
	const questionsWaiting = $derived(adminWaiting + (supportsAssignment && roster.length
		? rowsThatNeedYou(taskScope === 'all' ? roster : viewingCoordinator ? [viewingCoordinator] : []) : board?.openQuestionCount ?? 0));
	$effect(() => {
		const id = threadId;
		const project = projectId;
		const backendId = backend.id;
		if (!shown || !supportsCoordinators || !id || !threads?.loaded || threadList.some(row => row.id === id) || !backend.ready) return;
		let keep = true;
		void backend.client.listThreads(project, { includeArchived: true }).then(snapshot => {
			if (!keep) return;
			archivedThread = snapshot.threads.find(row => row.id === id && row.archived);
			const key = coordinatorStorageKey(backendId, project, 'last');
			if (readCoordinatorPreference(key) === id) projectsNav.rememberCoordinator(key, 'main');
			if (!archivedThread && !backend.deletions.active.some(event => event.projectId === project && event.threadIds.includes(id)) && !backend.deletions.removed.get(project)?.has(id) && !snapshot.threads.some(row => row.id === id)) void goto(projectHref(backendId, project), { replaceState: true });
		}).catch(() => { /* A reconnect refreshes the roster and retries. */ });
		return () => { keep = false; };
	});
	const jobCounts = $derived(project?.activity?.backgroundJobs ?? backgroundJobCounts(threadList));
	const threadCards = $derived<ThreadCards | undefined>(
		supportsThreads
			? {
					threads: jobs,
					questions: board?.board?.questions ?? [],
					href: (id) => threadHref(backend.id, projectId, id),
					scheduleName: scheduleTitle,
					artifacts: threadArtifacts
				}
			: undefined
	);
	const supportsSidebar = $derived(sidebarTabs.length > 0);
	const canPickModel = $derived(
		project !== undefined && backend.ready && backend.supports('projects') && backend.supports('models')
	);
	const showsThreadModelSettings = $derived(isThread && thread !== undefined && !thread.archived &&
		backend.supports('coordinators') && backend.supports('thread-model-settings'));
	const chatModel = $derived((isThread ? thread?.model : project?.coordinator.model) ?? null);
	const chatThinkingLevel = $derived((isThread ? thread?.thinkingLevel : project?.coordinator.thinkingLevel) ?? null);
	/** Who the Info tab is about: the coordinator or job chat, its colour, area and model. */
	const infoIdentity = $derived<GlanceIdentity>({
		name: chatCoordinator?.title ?? (isThread ? thread?.title : undefined) ?? project?.name ?? 'Main chat',
		color: chatCoordinator ? coordinatorColor(chatCoordinator) : COORDINATOR_COLORS.Slate,
		kind: coordinatorChat || !isThread ? 'coordinator' : 'job',
		...(chatCoordinator ? { area: chatCoordinator.area ?? '' } : {}),
		...(chatModel ? { model: modelLabel(chatModel, backend.models) } : {}),
		...(chatThinkingLevel ? { thinking: `${chatThinkingLevel} thinking` } : {})
	});

	const workerList = $derived(workers?.workers ?? []);
	const outsideWorkerCount = $derived(countWorkersOutsideModels(workerList, project?.workerModels));
	const usesProjectWorkerDefault = $derived(backend.supports('worker-picker-project-default'));
	const firstWorkerModel = $derived(project?.workerModels[0]);
	const workerDefaults = $derived(isThread
		? { model: thread?.workerModel ?? null, thinkingLevel: thread?.workerModel?.thinkingLevel ?? null }
		: usesProjectWorkerDefault
		? { model: firstWorkerModel ?? null, thinkingLevel: firstWorkerModel?.thinkingLevel ?? null }
		: workers?.defaults ?? { model: null, thinkingLevel: null });

	const live = $derived(liveState(session?.view));
	const busy = $derived(live?.run !== undefined);
	/** Messages sent while a run was busy, drawn at the end of the transcript until the run places them. */
	let waiting = $state<WaitingMessages | undefined>(undefined);
	const failures = $derived(failedReplies(session?.entries ?? [], live, waiting?.inputKeys));
	const resendLabels = $derived(new Map(Array.from(failures, ([key, retry]) => [key,
		waiting?.accepted.has(retry.id) ? 'Resent' : waiting?.pending.has(key) ? 'Resending…' : 'Resend'])));
	const waitingList = $derived(waiting?.supported === true ? waiting.messages(session?.view?.queued) : []);
	const replyAnchor = $derived(shown ? /^#entry-(\d+)$/.exec(page.url.hash)?.[1] : undefined);
	const items = $derived(
		withWaiting(
			buildTranscript(session?.entries ?? [], live, { inputKeys: waiting?.inputKeys, keepWarm: session?.view?.keepWarm, showCoordinatorNotes: backend.supports('memory-notes'), threadMessages: peerMessages, entryAnchor: replyAnchor ? Number(replyAnchor) : undefined, answerReplies }),
			waitingList,
			waiting?.pending
		)
	);
	/** A turn is being written, so its own orb and shimmer already say so. */
	const waitingForUser = $derived(agentWaitingForUser(board?.board?.questions ?? [], threadId));
	const working = $derived(busy && !items.some((item) => item.kind === 'turn' && item.live === true));
	/** Nothing to say about the connection: live, or back after a pause and catching up. */
	const transcriptCurrent = $derived(session?.status === 'live' || session?.status === 'resuming');
	const empty = $derived(session !== undefined && session.status === 'live' && items.length === 0);
	const canChat = $derived(project !== undefined && (isThread || project.coordinator.model !== null));
	const modelUnavailable = $derived(backend.modelsLoaded && chatModel !== null && !backend.models.some(model => model.provider === chatModel.provider && model.modelId === chatModel.modelId));
	const canSend = $derived(canChat && !modelUnavailable && !archivedCoordinator && backend.ready && backend.supports('conversation'));

	/** The coordinator's current tool call, for the header's "Running bash · 3m"; ticks with `now`. */
	let now = $state(Date.now());
	const runningTool = $derived(project?.activity?.runningTool ?? null);
	const runningToolLabel = $derived(
		isThread
			? thread === undefined
				? undefined
				: threadActivityLine(thread, board?.board?.questions ?? [], now)
			: runningTool === null ? undefined : `Running ${runningTool.name}${elapsedFor(runningTool.startedAt, now) ? ` \u00b7 ${elapsedFor(runningTool.startedAt, now)}` : ''}`
	);

	// One chat column stays mounted. Code changes its layout, never its draft or subscriptions.
	$effect(() => { if (inCode) { const url=new URL(page.url.href); untrack(()=>{codeResume?.recordRoute(url,codeTabs?.limit); codeTabs?.syncRail(url);}); } });
	const codeTask = $derived(inCode ? codeTaskId(page.url) : undefined);
	const codeTaskOwnedHere = $derived(!!codeTask && board?.tasks.some(task => task.id === codeTask && taskCoordinator(task) === (threadId ?? 'main')) === true);
	const phoneDock = new MediaQuery('(max-width: 640px)');
	const activeCodeRail=$derived(fileFromUrl(page.url)||page.url.searchParams.has('tour')?'files':'changes');
	const alternateRail=$derived(codeTabs&&codeTabs.rail!==activeCodeRail);
	const reviewFooter = $derived(phoneDock.current && !fileFromUrl(page.url) && changesFromUrl(page.url)?.kind === 'task' && taskReviewSupported(backend.features));
	let viewportWidth = $state(0);
	let desktopDockOpen = $state(false);
	let sheetHeight = $state<'peek' | 'half' | 'full'>('peek');
	let preferredDockWidth = $state(380);
 let codeLayoutWidth = $state(0);
 const availableDockWidth = $derived(codeLayoutWidth || viewportWidth);
	const chatDockWidth = $derived(dockWidth(preferredDockWidth, availableDockWidth));
	let dockTab = $state<DockTab>('chat');
 let reviewPanel = $state.raw<import('svelte').Snippet>();
 let timelinePanel = $state.raw<import('svelte').Snippet>();
 let readerPanel = $state.raw<ReaderPanel>();
 let coordinatorSelected = $state(false);
 const privatePull = $derived(inCode && pullReviewOpen && backend.supports('pull-review-notes'));
 const readerSelected = $derived(privatePull && !coordinatorSelected);
 const pullRef = $derived(page.url.searchParams.get('pullReview') ?? page.url.searchParams.get('pull'));
 $effect(() => { pullRef; coordinatorSelected = false; });
 function selectDockTab(tab: DockTab) { dockTab = tab; if (!dockOpen) setDockOpen(true); }
 let taskTimeline = $state.raw<BoardTimelineEntry[]>([]);
 let taskTimelineError = $state('');
 $effect(() => { const taskId = codeTask; if (!taskId || timelinePanel) return; let disposed = false; taskTimeline = []; taskTimelineError = ''; void backend.client.readTaskTimeline(projectId, taskId).then(result => {if(!disposed)taskTimeline=result.entries;},()=>{if(!disposed)taskTimelineError='Could not read the task timeline.';}); return () => {disposed=true;}; });
 $effect(() => { if(inCode&&dockTab==='timeline'&&!timelinePanel&&!codeTask) dockTab='chat'; });
 provideCodeDock({register(tab, body) {
  if (tab === 'review') reviewPanel = body; else timelinePanel = body;
  return () => { if (tab === 'review' && reviewPanel === body) reviewPanel = undefined; if (tab === 'timeline' && timelinePanel === body) timelinePanel = undefined; };
 }, registerReader(reader) { readerPanel = reader; return () => { if (readerPanel === reader) readerPanel = undefined; }; }, open: selectDockTab, close: () => setDockOpen(false), current: () => ({open: dockOpen, tab: dockTab, attention: !!(waitingForUser || sendError || live?.runFailure || (latestReply && latestSeenReply !== latestReply.key))})});
 const dockOpen = $derived(phoneDock.current ? sheetHeight !== 'peek' : desktopDockOpen);
	let chatColumn = $state<HTMLElement>();
	let codeColumn = $state<HTMLElement>();
	let codeFocus: HTMLElement | undefined;
	let latestSeenReply = $state('');
	const latestReply = $derived(items.findLast(item => item.kind === 'turn' && turnText(item.parts).trim()));
	const replyText = $derived(latestReply?.kind === 'turn' ? visibleReplyText(latestReply.parts) : undefined);
	const recipient = $derived(isThread ? thread?.title ?? threadId ?? 'Chat' : viewingCoordinator?.title ?? 'General');
	const dockNeedsYou = $derived((coordinatorChat ? scopedQuestions(board?.board?.questions ?? [], threadList, coordinatorId) : (board?.board?.questions ?? []).filter(question => (question.threadId ?? 'main') === (threadId ?? 'main'))).some(questionNeedsAnswer));
	const dockRecipient = $derived(readerSelected ? 'Private reader' : recipient);
 const dockStatus = $derived(codeChatStatus({ needsYou: dockNeedsYou, error: !!(sendError || live?.runFailure || backend.lastError), busy, tool: runningToolLabel, reply: replyText, unread: !!latestReply && latestSeenReply !== latestReply.key }));
	$effect(() => {
		if (!inCode) return;
		untrack(() => {
			const saved = codeResume?.get<{ open: boolean; width: number; tab: DockTab; height: typeof sheetHeight }>('dock');
			sheetHeight = saved?.height ?? 'peek';
			// A pull request opens with the code or the Overview to itself; Ask and Review in the top bar bring the panel in.
			desktopDockOpen = saved?.open ?? (window.innerWidth >= 1280 && !pullReviewOpen);
			preferredDockWidth = saved && saved.width > 0 ? saved.width : 380;
			dockTab = saved?.tab ?? 'chat';
		});
	});
	$effect(() => { if (inCode) codeResume?.set('dock', {open: desktopDockOpen, width: preferredDockWidth, tab: dockTab, height: sheetHeight}); });
	$effect(() => {
		if (shown && (!inCode || dockOpen && dockTab === 'chat' && !readerSelected) && latestReply) latestSeenReply = latestReply.key;
	});
	$effect(() => {
		const task = codeTask;
		const field = composer;
		if (task && field && codeTaskOwnedHere) untrack(() => field.attachTask(task));
	});
	function setDockOpen(open: boolean) {
		if (phoneDock.current) sheetHeight = open ? 'half' : 'peek';
		else {
			desktopDockOpen = open;
		}
		if (!open) returnToCode();
	}
	function returnToCode() {
		if (codeFocus?.isConnected) codeFocus.focus();
		else codeColumn?.querySelector<HTMLElement>('[aria-label="Close files"], [aria-label="Close changes"]')?.focus();
	}
	function dockKeys(event: KeyboardEvent) {
		if (!inCode || event.defaultPrevented || document.querySelector('[data-state="open"][role="dialog"]')) return;
		const inChat = chatColumn?.contains(document.activeElement);
		if (chatShortcut(event)) {
			event.preventDefault(); event.stopPropagation();
			if (inChat && dockOpen && dockTab === 'chat' && document.activeElement?.matches('textarea')) returnToCode();
			else { selectDockTab('chat'); void afterRender().then(() => readerSelected ? readerPanel?.focus() : composer?.focus()); }
		} else if (event.key === 'Escape' && inChat && dockOpen) {
			event.preventDefault(); event.stopPropagation(); returnToCode();
			if (phoneDock.current) sheetHeight = 'peek';
		}
	}
	let dragStart: { x: number; width: number } | undefined;
	function resizeDock(value: number) {
		preferredDockWidth = dockWidth(value, availableDockWidth);
	}
	let swipeStart: number | undefined;
	let swiped = false;
	function swipeEnd(event: PointerEvent) {
		if (swipeStart === undefined) return;
		const delta = event.clientY - swipeStart; swipeStart = undefined;
		if (!phoneDock.current || Math.abs(delta) < 35) return;
		swiped = true;
		if (delta < 0) sheetHeight = sheetHeight === 'peek' ? 'half' : 'full';
		else if (sheetHeight === 'full') sheetHeight = 'half';
		else setDockOpen(false);
	}
	function tapSheet() {
		if (swiped) { swiped = false; return; }
		if (phoneDock.current && sheetHeight === 'half') sheetHeight = 'full';
		else setDockOpen(!dockOpen);
	}
	function codeViewport(element: HTMLElement) {
		$effect(() => {
			if (!inCode || !phoneDock.current) return;
			const view = taskSheetViewport(element);
			return () => { view.destroy(); element.style.height = ''; element.style.top = ''; };
		});
	}

	function errorText(error: unknown): string {
		return error instanceof Error ? error.message : String(error);
	}


	const taskAttentionLabel = $derived(questionsWaiting > 0
		? supportsAssignment ? `${questionsWaiting} need attention` : questionsWaitingLabel(questionsWaiting)
		: undefined);
	const taskAttentionBadge = $derived(questionBadgeText(questionsWaiting));
	const sidebarLabels = $derived({ board: boardTabName });
	const workingJobs = $derived(threads?.loaded ? backgroundJobCounts(jobs).working : supportsCoordinators ? 0 : jobCounts.working);
	const sidebarToggleName = $derived([
		sidebarOpen ? 'Close project panel' : 'Open project panel',
		!sidebarOpen ? taskAttentionLabel : undefined,
		!sidebarOpen && answers?.unread ? 'Unread answers' : undefined
	].filter(Boolean).join(' · '));

	/** The panel opener and the chat's routes and overlays, not tabs of the project panel. */
	type HeaderAction = {
		id: string;
		kind: 'panel' | 'navigation' | 'apps' | 'browser';
		name: string;
		title?: string;
		label?: string;
		icon: Component;
		badge?: boolean;
		placement?: 'persistent' | 'more';
		href?: string;
		onclick?: () => void;
	};

	/** The header row, measured: the chat pane narrows when the sidebar opens, so the row, not the window, decides. */
	let chatRoot: HTMLDivElement;
	let headerRow = $state<HTMLDivElement | null>(null);
	let headerWidth = $state(0);
	let headerMenuOpen = $state(false);
	let moreTrigger = $state<HTMLButtonElement | null>(null);
	let appsDialogOpen = $state(false);
	let appsTrigger = $state<HTMLElement>();
	let connectionBadgeWidth = $state(0);
	$effect(() => {
		if (!shown) { headerMenuOpen = false; appsDialogOpen = false; }
	});
	const connectionProblem = $derived(connectionView(backend.connection).tone !== 'ok');
	const projectMuted = $derived(showProjectMuteMenu && projectMute.kind !== 'none');

	function openRunningApps(trigger?: HTMLElement) {
		appsTrigger = trigger;
		headerMenuOpen = false;
		appsDialogOpen = true;
	}

	function restoreAppsFocus() {
		(appsTrigger?.isConnected ? appsTrigger : moreTrigger)?.focus();
	}

	$effect(() => {
		if (headerRow == null) return;
		const element = headerRow;
		headerWidth = element.clientWidth;
		const observer = new ResizeObserver(() => (headerWidth = element.clientWidth));
		observer.observe(element);
		return () => observer.disconnect();
	});

	const phoneHeader = new MediaQuery('(width < 40rem)');
	let phoneBarHeight = $state(48);
	const inlinePhoneTab = $derived(phoneHeader.current && !inCode && sidebarOpen && (sidebarTab === 'board' || sidebarTab === 'answers'));
	const canHideBar = $derived(phoneHeader.current && shown && !inCode && !sidebarOpen && !connectionProblem && !heldTab &&
		!waitingForUser && !questionsWaiting && !otherAttention && !headerMenuOpen && !rosterOpen);
	const wideProjectsSidebar = new MediaQuery(PROJECTS_NAV_WIDE_QUERY);
	// Projects and Inbox take 32px + 44px, with two gaps. The status chip reserves only what it uses.
	const headerFixedWidth = $derived((wideProjectsSidebar.current ? 0 : 84) + (showBackToProject ? 36 : 0)
		+ (projectMuted ? 20 : 0) + (connectionProblem ? connectionBadgeWidth + 4 : 0));

	const headerActions = $derived.by((): HeaderAction[] => {
		const actions: HeaderAction[] = [];
		if (filesNavigation.available()) actions.push({
			id: 'files', kind: 'navigation', name: 'Files', label: 'Files', icon: FolderIcon,
			onclick: () => { headerMenuOpen = false; if (!reopenCode()) void filesNavigation.open(); }
		});
		if (backend.supports('task-change-sets') && backend.supports('task-code-review') && backend.supports('task-review-files') && project) actions.push({
			id: 'task-changes', kind: 'navigation', name: 'Changes', label: 'Changes', icon: GitCompareArrowsIcon,
			onclick: () => { headerMenuOpen = false; if (!reopenCode('changes')) void goto(withChangesStart(page.url), { reset: false, persistState: true, state: { ...page.state, changesFrom: withChanges(page.url) } }); }
		});
		else if (backend.supports('project-changes-working') && (threadId ? thread && !thread.archived : project)) actions.push({
			id: 'working-changes', kind: 'navigation', name: 'Changes', label: 'Changes', icon: GitCompareArrowsIcon,
			onclick: () => { headerMenuOpen = false; if (!reopenCode('changes')) void openWorkingChanges(threadId ? { kind: 'thread', threadId } : PROJECT_ROOT); }
		});
		if (project && backend.supports('terminal')) actions.push({
			id: 'terminal', kind: 'navigation', name: 'Terminal', title: 'A terminal on this backend, in the project folder',
			label: 'Terminal', icon: TerminalIcon, href: terminalHref(backend.id, { projectId: project.id })
		});
		// Keep the apps shortcut in More if drawer or connection chrome would squeeze out the title.
		if (runningAppCounts.active && (phoneHeader.current ? headerWidth >= 400 : headerHasRoomForApps(headerWidth, headerFixedWidth))) actions.push({
			id: 'running-apps', kind: 'apps', name: `Running apps: ${appCountLabel(runningAppCounts)}`, icon: PanelsTopLeftIcon, placement: 'persistent'
		});
		if (browserOffered) actions.push({
			id: 'browser', kind: 'browser', name: `Browser, ${browserCount} ${browserCount === 1 ? 'tab' : 'tabs'}${browserAttention ? ', action needed' : ''}${heldTab && !sharedBrowser.current?.online ? ', control unknown' : ''}`, icon: GlobeIcon, placement: 'persistent',
			onclick: () => { headerMenuOpen = false; browserTabId = heldTab?.tabId ?? browserAttention?.tabId ?? browserTabId; browserView = 'live'; selectSidebar('browser'); }
		});
		if (project && (backend.supports('models') || backend.supports('credentials') || backend.supports('logins'))) actions.push({
			id: 'settings', kind: 'navigation', name: 'Project settings', icon: SettingsIcon, placement: 'more',
			href: projectSettingsHref(backend.id, project.id), onclick: () => (headerMenuOpen = false)
		});
		if (!phoneHeader.current && supportsSidebar && !(sidebarOpen && dockedSidebar.current)) actions.push({
			id: 'panel', kind: 'panel', name: sidebarToggleName, label: 'Panel', icon: PanelRightIcon,
			badge: !sidebarOpen && taskAttentionBadge !== undefined, placement: 'persistent', onclick: toggleSidebar
		});
		return actions;
	});

	/** Labels where they fit, icons where they do not, and More when even those are too wide. */
	const headerRowLayout = $derived(phoneHeader.current ? 'menu' : headerLayout(headerWidth, headerActions, headerFixedWidth));
	const shownHeaderActions = $derived(visibleHeaderActions(headerRowLayout, headerActions));
	const chatToolActions = $derived(shownHeaderActions.inline.filter(action => action.kind !== 'panel'));
	const panelAction = $derived(shownHeaderActions.inline.find(action => action.kind === 'panel'));

	function pickHeaderAction(action: HeaderAction): void {
		headerMenuOpen = false;
		action.onclick?.();
	}

	$effect(() => {
		if (!shown) return;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 15_000);
		return () => clearInterval(timer);
	});

	// Each its own value: a reconnect brings a new feature list, and the same answer must not start the chat over.
	const supportsConversation = $derived(backend.supports('conversation'));
	const supportsContext = $derived(backend.supports('context'));
	const supportsPages = $derived(backend.supports('chat-pages'));

	$effect(() => {
		const id = projectId;
		if (id.length === 0 || !supportsConversation) {
			session = undefined;
			return;
		}
		const created = backend.watchProject(id, { min: 50, max: 100 }, threadId);
		session = created;
		const held = new WaitingMessages({
			client: backend.client,
			projectId: id,
			...(threadId === undefined ? {} : { threadId }),
			supported: () => backend.supports('queued-inputs'),
			busy: () => busy,
			restore: (text, task, images, files, codeAnchors) => composer?.restore(text, task, images, files, codeAnchors),
			notify: (message) => (sendError = message)
		});
		waiting = held;
		return () => {
			created.stop();
			held.stop();
			if (session === created) session = undefined;
			if (waiting === held) waiting = undefined;
		};
	});

	let pageFeed = $state.raw<ChatPageFeed>();
	$effect(() => {
		if (!supportsPages) { pageFeed = undefined; return; }
		const feed = new ChatPageFeed(backend.client, projectId, threadId ?? 'main');
		pageFeed = feed;
		return () => feed.stop();
	});
	/** A job's notice does not repeat the pages its card shows. Until the pages are known, it leaves out every page. */
	function hasPageCard(artifact: Artifact): boolean {
		if (!pageFeed) return false;
		return pageFeed.loaded ? pageFeed.pages.some(page => page.artifactId === artifact.id) : isHtmlArtifact(artifact);
	}

	// What the run placed and what left the queue unplaced, from each new view.
	$effect(() => {
		const current = session;
		const held = waiting;
		if (current === undefined || held === undefined) return;
		const view = current.view;
		const entries = current.entries;
		const live = current.status === 'live';
		untrack(() => held.observe(view, entries, live));
	});

	function onWaiting(key: string, action: 'edit' | 'cancel' | 'retry'): void {
		if (action === 'retry') void waiting?.resend(key, failures.get(key));
		else void waiting?.withdraw(key, action === 'edit');
	}

	$effect(() => {
		const id = projectId;
		if (id.length === 0 || !supportsWorkers) {
			workers = undefined;
			return;
		}
		const created = backend.watchWorkers(id, threadId);
		workers = created;
		return () => {
			created.stop();
			if (workers === created) workers = undefined;
		};
	});

	$effect(() => {
		const id = projectId;
		if (id.length === 0 || !supportsContext) {
			projectContext = undefined;
			return;
		}
		const created = backend.watchContext(id, undefined, threadId);
		projectContext = created;
		return () => {
			created.stop();
			if (projectContext === created) projectContext = undefined;
		};
	});



	function openBoard(): void {
		sidebarTab = 'board';
		sidebarOpen = true;
		sidebarExpanded = false;
	}


	function scheduleTitle(scheduleId: string): string | undefined {
		return schedules?.title(scheduleId);
	}

	/** The memories a compaction saved: read from the scope histories the Memory tab already holds, never a request. */
	function extractionFor(entryId: number): MemoryExtraction | undefined {
		if (memory === undefined || !memory.maintenanceEnabled) return undefined;
		// Only the shown scope's files are loaded, so a topic in the other scope shows its file ID until it is opened.
		const filesOf = (scope: MemoryScope) => (memory?.scope === scope ? memory.files : []);
		return memoryExtractionFor(
			[
				{ scope: 'global', changes: memory.history.global, files: filesOf('global') },
				{ scope: 'project', changes: memory.history.project, files: filesOf('project') }
			],
			entryId
		);
	}

	/** A topic a compaction saved opens in the Memory tab, in the scope it was written in. */
	function openMemoryTopic(fileId: string, scope: MemoryScope): void {
		sidebarTab = 'memory';
		sidebarOpen = true;
		sidebarExpanded = false;
		void memory?.open(fileId, scope);
	}

	/** Undo takes the whole extraction commit; the row or the marker says why when it is refused. */
	function undoMemory(scope: MemoryScope, commit: string): void {
		void memory?.undo(scope, commit);
	}

	function undoErrorFor(commit: string): string | undefined {
		return memory?.undoError?.commit === commit ? memory.undoError.message : undefined;
	}

	// A reply, including Show in chat from an old answer, can predate the loaded transcript.
	$effect(() => {
		const current = session;
		const id = replyAnchor;
		if (!id || !current || current.status !== 'live') return;
		let cancelled = false;
		void (async () => {
			while (!cancelled) {
				await new Promise(requestAnimationFrame);
				if (cancelled) return;
				const entry = chatRoot?.querySelector(`#entry-${id}`);
				if (entry) { entry.scrollIntoView({ block: 'center' }); return; }
				if (!current.canLoadEarlier || !current.entries.length || Number(id) >= current.entries[0]!.id) return;
				if (!current.loadingEarlier) {
					const count = current.entries.length;
					try { await loadEarlier(); } catch { return; }
					if (current.entries.length <= count) return;
				}
			}
		})();
		return () => { cancelled = true; };
	});

	$effect(() => {
		const id = peerAnchor;
		const current = session;
		if (!id || !current || current.status !== 'live' || !peerMessages?.has(id)) return;
		let cancelled = false;
		void (async () => {
			while (!cancelled) {
				await new Promise(requestAnimationFrame);
				if (cancelled) return;
				const card = chatRoot?.querySelector(`#${CSS.escape(threadMessageAnchor(id))}`);
				if (card) { card.scrollIntoView({ block: 'center' }); return; }
				if (!current.canLoadEarlier || current.loadingEarlier) return;
				const count = current.entries.length;
				try { await loadEarlier(); } catch { return; }
				if (current.entries.length <= count) return;
			}
		})();
		return () => { cancelled = true; };
	});

	/**
	 * A notification about a background job opens main at `#thread-<id>`: scroll its newest card into view and make
	 * it glow. A card older than the loaded window is paged in, a few pages at most.
	 */
	let highlightedThread = $state<string | undefined>(undefined);
	$effect(() => {
		if (!shown || isThread) return;
		const jump = (): void => {
			const target = threadFromAnchor(window.location.hash);
			if (target !== undefined) highlightedThread = target;
		};
		jump();
		window.addEventListener('hashchange', jump);
		return () => window.removeEventListener('hashchange', jump);
	});
	$effect(() => {
		const target = highlightedThread;
		const current = session;
		if (!shown || target === undefined || current === undefined || current.status !== 'live') return;
		let cancelled = false;
		let pages = 0;
		const find = async (): Promise<void> => {
			while (!cancelled) {
				await new Promise((resolve) => requestAnimationFrame(resolve));
				const cards = chatRoot?.querySelectorAll<HTMLElement>(`[data-thread-card="${CSS.escape(target)}"]`);
				const card = cards?.[cards.length - 1];
				if (card !== undefined) {
					card.scrollIntoView({ block: 'center', behavior: 'smooth' });
					card.classList.remove('thread-glow');
					void card.offsetWidth;
					card.classList.add('thread-glow');
					setTimeout(() => card.classList.remove('thread-glow'), 2600);
					break;
				}
				if (!current.canLoadEarlier || pages >= 4) break;
				pages += 1;
				await current.loadEarlier();
			}
			if (!cancelled) highlightedThread = undefined;
		};
		void find();
		return () => {
			cancelled = true;
		};
	});

	function toggleSidebar(): void {
		if (sidebarOpen) setSidebarOpen(false);
		else {
			selectSidebar(sidebarTab);
			if (dockedSidebar.current) void afterRender().then(() => {
				panelTabs?.focusSelected();
			});
		}
	}

	$effect(() => {
		if (shown && page.url.searchParams.has('pull') && backend.features?.includes('pull-requests')) {
			sidebarTab = 'pull-requests'; sidebarOpen = true;
		}
	});
	function selectSidebar(target: SidebarTab, confirmed = false): void {
		if (target !== 'browser' && !confirmed && browserShowing && browserPanelRef?.warnBeforeExit(() => selectSidebar(target, true))) return;
		if (sidebarOpen && sidebarTab === target) return;
		if (target !== 'answers' && answerId) returnToAnswersList();
		// Keep an expanded panel expanded when switching tabs. Tasks also expand for Board and Graph.
		sidebarExpanded = (sidebarOpen && sidebarExpanded) || (target === 'board' && supportsTasks && tasksView.mode !== 'list' && (tasksView.mode !== 'overview' || supportsOverview));
		sidebarTab = target;
		sidebarOpen = true;
	}

	function focusSidebarToggle(): void {
		if (shown) void afterRender().then(() => sidebarToggle?.focus());
	}

	function returnToAnswersList(): void {
		void goto(page.url.pathname, { reset: false, replace: true });
	}

	function setSidebarOpen(open: boolean, confirmed = false): void {
		if (!open && !confirmed && browserShowing && browserPanelRef?.warnBeforeExit(() => setSidebarOpen(false, true))) return;
		sidebarOpen = open;
		if (!open) {
			sidebarExpanded = false;
			if (answerId) returnToAnswersList();
		}
	}

	function answerHref(id: string): string {
		return `${page.url.pathname}?answer=${id}`;
	}

	function answerChatHref(answer: Answer): string | undefined {
		if (answer.entryId === undefined) return undefined;
		return `${coordinatorHref(backend.id, projectId, answer.coordinatorId)}#entry-${answer.entryId}`;
	}

	function answerTaskHref(id: string): string {
		return withTask({ pathname: page.url.pathname, search: '' }, id);
	}

	function navigateAnswerLink(event: MouseEvent, leaveSidebar = false): void {
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
			!(event.currentTarget instanceof HTMLAnchorElement)) return;
		event.preventDefault();
		if (leaveSidebar) {
			sidebarOpen = false;
			sidebarExpanded = false;
		}
		void goto(event.currentTarget.href, { reset: leaveSidebar });
	}


	/** The task sheet's "Show with linked": the task list, filtered to that task and everything linked to it. */
	function showLinkedTasks(taskId: string): void {
		taskFilter.focusOn(taskId);
		sidebarTab = 'board';
		sidebarOpen = true;
		sidebarExpanded = supportsTasks && tasksView.mode !== 'list' && (tasksView.mode !== 'overview' || supportsOverview);
	}

	/** A reason for a move on a backend whose saves carry no note: it goes to main as a message about the task. */
	async function sendTaskReason(taskId: string, text: string): Promise<void> {
		await backend.client.submit(projectId, text, { whenBusy: 'steer', taskId });
	}

	function workerLink(worker: { id: string; threadId?: string }): string {
		return workerHref(backend.id, projectId, worker.id, worker.threadId === 'main' ? undefined : worker.threadId ?? threadId);
	}

	function taskLink(taskId: string): string {
		return withTask(page.url, taskId);
	}

	/** Text selected in the transcript or a task, quoted in the message being written. */
	function quote(text: string): void {
		composer?.addQuote(text);
	}

	/** "Use in this chat" on a skill's page: it joins the next message, and the panel gets out of the way on a phone. */
	function useSkill(skill: ProjectSkill): void {
		composer?.addSkill(skill.name);
		if (!dockedSidebar.current) setSidebarOpen(false);
		void afterRender().then(() => composer?.focus());
	}

	async function send(text: string, taskId?: string, images: HeldImage[] = [], files: ChatFile[] = [], codeAnchors: CodeContextAnchor[] = [], skills: string[] = []): Promise<boolean> {
		const body = text.trim();
		if (body.length === 0 && images.length === 0 && files.length === 0) return true;
		if (savingThreadModelSettings) return false;
		if (!canChat) {
			sendError = 'Choose a main chat model in the composer before sending.';
			return false;
		}
		if (!canSend) {
			sendError = 'The backend connection is not ready; waiting to reconnect.';
			return false;
		}
		sendError = undefined;
		transcript?.follow();
		// The pick rides on the message until the backend confirms it stores one; without a loaded list it would clear the
		// choice another device made.
		const defaults =
			!isThread && !usesProjectWorkerDefault && workers !== undefined && shouldSendWorkerDefaults(workers.loaded, workers.defaultsSupport)
				? workers.defaults
				: undefined;
		try {
			// Reaches a busy coordinator at its next tool boundary instead of waiting for the whole turn to end, so the
			// user is never stuck behind a long-running tool call.
			const options = {
				whenBusy: 'steer' as const,
                ...(codeAnchors.length ? { codeAnchors } : {}),
				...(skills.length ? { skills } : {}),
				...(threadId === undefined ? {} : { threadId }),
				...(defaults === undefined
					? {}
					: { workerModel: defaults.model, workerThinkingLevel: defaults.thinkingLevel }),
			};
			if (waiting?.supported === true) {
				// A failure stays on the message's own bubble with its text and a Retry, not in the composer.
				await waiting.send(body, taskId, { ...options, fileIds: files.map(file => file.id) }, images, files);
				return true;
			}
			await backend.client.submit(projectId, inputContent(body, images), { ...options, fileIds: files.map(file => file.id), ...(taskId === undefined ? {} : { taskId }) });
			return true;
		} catch (error) {
			sendError = errorText(error);
			return false;
		}
	}

	async function stop(): Promise<void> {
		aborting = true;
		sendError = undefined;
		try {
			await backend.client.abort(projectId, threadId === undefined ? {} : { threadId });
		} catch (error) {
			sendError = errorText(error);
		} finally {
			aborting = false;
		}
	}

	async function loadEarlier(limit?: number): Promise<void> {
		const current = session;
		await current?.loadEarlier(limit);
		if (current?.watch.earlierError) throw new Error(current.watch.earlierError);
	}

	/** Saves the thread's model settings. Resolves to an error message when the save failed, otherwise nothing. */
	async function saveThreadModelSettings(fields: Pick<ThreadsUpdateRequest, 'model' | 'thinkingLevel' | 'workerModel'>): Promise<string | undefined> {
		const id = threadId;
		const roster = threads;
		if (!id || !roster || !showsThreadModelSettings || !canPickModel) return undefined;
		if (savingThreadModelSettings) return 'Another model change is still saving.';
		modelError = undefined;
		savingThreadModelSettings = true;
		try {
			if (!await roster.updateCoordinator(id, fields)) {
				return modelError = roster.actionError?.message ?? 'Could not save the model settings.';
			}
			return undefined;
		} finally {
			savingThreadModelSettings = false;
		}
	}

	/**
	 * Save both settings in a single request; changing model and effort separately can race. The picker shows the
	 * choice at once and puts the old one back when this resolves to an error message.
	 */
	async function changeModelSettings(model: ModelRef, level: ThinkingLevel | null): Promise<string | undefined> {
		if (project === undefined) return undefined;
		if (isThread) return saveThreadModelSettings({ model, thinkingLevel: level });
		modelError = undefined;
		try {
			await backend.configureProject(projectId, { coordinatorModel: model, coordinatorThinkingLevel: level });
			return undefined;
		} catch (error) {
			return modelError = errorText(error);
		}
	}

	/**
	 * The worker picker is optimistic and saves at once (`workers.defaults.set`); a backend from before that request
	 * keeps the choice on the next message instead. The server pushes the stored choice back to every device.
	 */
	function changeWorkerModel(model: ModelInfo | null): void {
		const level = workerDefaults.thinkingLevel;
		const thinkingLevel = model !== null && level !== null && model.thinkingLevels.includes(level) ? level : null;
		const ref = model === null ? null : { provider: model.provider, modelId: model.modelId };
		if (isThread) {
			void saveThreadModelSettings({ workerModel: ref === null ? null : { ...ref, thinkingLevel } });
			return;
		}
		void workers?.pick(ref, thinkingLevel);
	}

	function changeWorkerThinking(level: ThinkingLevel | null): void {
		const model = workerDefaults.model;
		if (isThread) {
			if (model !== null) void saveThreadModelSettings({ workerModel: { ...model, thinkingLevel: level } });
			return;
		}
		if (usesProjectWorkerDefault && model === null) return;
		void workers?.pick(model, level);
	}
</script>

{#snippet emptyState()}
	{#if coordinatorChat}
		<EmptyState title={(archivedCoordinator ? thread : viewingCoordinator)?.title ?? 'General'}
			subtitle={archivedCoordinator ? 'This coordinator is archived.' : 'Send a message to start this chat.'} />
	{:else if isThread}
		<EmptyState
			title={thread?.title || 'Background job'}
			subtitle={supportsCoordinators ? `A background job. It reports to ${viewingCoordinator?.title ?? 'General'} when it finishes.` : 'A background job. It reports to Main chat when it finishes; type here to steer it directly.'}
		/>
	{:else}
		<EmptyState
			title={project?.name ?? 'Ready'}
			subtitle="Send a message to start the coordinator. It plans, delegates and reviews."
		/>
	{/if}
{/snippet}

{#snippet jobLineSnippet(placement: 'sub' | 'inline')}
	{#if jobState}
		{@const tail = jobState.line.slice(jobState.label.length)}
		{#if placement === 'inline'}
			<span class="job-state job-state-inline {jobState.tone}" data-job-state aria-label={jobState.line}>
				<i class="job-dot" aria-hidden="true"></i>
				<span class="truncate">{jobState.label}{#if tail.endsWith(parentTitle)}{tail.slice(0, tail.length - parentTitle.length)}<a href={parentHref} class="text-(--chat-fg) hover:underline" onclick={event => conversationBack(event, parentHref)}>{parentTitle}</a>{:else}{tail}{/if}</span>
			</span>
		{:else}
			<span class="job-state {jobState.tone} flex min-w-0 items-center gap-1.5 text-[.71875rem] text-(--chat-fg-muted)" data-job-state aria-label={jobState.line}>
				<i class="job-dot" aria-hidden="true"></i>
				<span class="min-w-0 truncate" aria-hidden="true">{jobState.label}<span class="@max-[10.5rem]/switcher:hidden">{tail}</span></span>
			</span>
		{/if}
	{/if}
{/snippet}

{#snippet threadArtifacts(id: string, finishedAt: number | undefined)}
	{#if backend.supports('artifacts')}
		<ArtifactStrip {backend} {projectId} filters={{ threadId: id }} savedUntil={finishedAt} exclude={hasPageCard} class="mt-2" />
	{/if}
{/snippet}

{#snippet headerButton(action: HeaderAction)}
	{@const labelled = headerRowLayout === 'labels' && action.label !== undefined}
	{#if action.kind === 'panel'}
		<Button variant="ghost" size={labelled ? 'sm' : 'icon-sm'} class="chat-panel-toggle relative"
			bind:ref={sidebarToggle} onclick={action.onclick} aria-label={action.name} title={action.name}
			aria-expanded={sidebarOpen}>
			<action.icon class="size-4" />
			{#if labelled}{action.label}{/if}
			{#if !sidebarOpen && taskAttentionBadge}
				<span class="task-attention-count {labelled ? '' : 'absolute -top-0.5 -right-0.5'}" aria-hidden="true">{taskAttentionBadge}</span>
			{/if}
		</Button>
	{:else if action.kind === 'browser'}
		<Button variant="ghost" size="icon-sm" class="relative text-(--chat-fg-muted)" aria-label={action.name}
			title={action.name} onclick={action.onclick}>
			<action.icon class="size-4" />
			{#if browserCount}<small class="browser-count" aria-hidden="true">{browserCount}</small>{/if}
			{#if browserAttention || (heldTab && !sharedBrowser.current?.online)}<span class="browser-dot" aria-hidden="true"></span>{/if}
		</Button>
	{:else if action.kind === 'apps'}
		<Button variant="ghost" size="icon-sm" class="relative text-(--chat-fg-muted)" aria-label={action.name}
			title={action.name} aria-haspopup="dialog" onclick={event => openRunningApps(event.currentTarget as HTMLElement)}>
			<action.icon class="size-4" />
			<span class="apps-count absolute -right-0.5 -top-0.5" class:pending={runningAppCounts.pending > 0} aria-hidden="true">{questionBadgeText(runningAppCounts.active)}</span>
		</Button>
	{:else}
		<Button variant="ghost" size={labelled ? 'sm' : 'icon-sm'} class="header-panel-action"
			href={action.href} onclick={action.onclick} aria-label={action.name} title={action.title ?? action.name}>
			<action.icon class="size-4" />
			{#if labelled}{action.label}{/if}
		</Button>
	{/if}
{/snippet}

{#snippet headerMenuRow(action: HeaderAction)}
	<Button variant="ghost" size="sm" class="h-8 w-full justify-start gap-2 px-2 font-normal"
		href={action.href} onclick={() => pickHeaderAction(action)} aria-label={action.name}>
		<action.icon class="size-4" />
		<span class="min-w-0 flex-1 truncate text-left">{action.label ?? action.name}</span>
	</Button>
{/snippet}

{#snippet sidebarPanelTabs(sheet: boolean, panelId: string)}
	<ProjectPanelTabs bind:this={panelTabs} tabs={sidebarTabs} selectedTab={sidebarTab} labels={sidebarLabels}
		{panelId} {sheet} taskBadge={taskAttentionBadge} {taskAttentionLabel} unreadAnswers={answers?.unread}
		{workingJobs} onselect={selectSidebar} />
{/snippet}

{#snippet reviewChatButton()}
	{#if !dockOpen && (waitingForUser || sendError || live?.runFailure || busy || (latestReply && latestSeenReply !== latestReply.key))}
		<div class="review-chat-status truncate" title={dockStatus}>{recipient} · {dockStatus}</div>
	{/if}
	<button class="review-chat-button" aria-label={`Open chat with ${dockRecipient}`} aria-expanded={dockOpen} onclick={() => dockOpen && dockTab === 'chat' ? setDockOpen(false) : selectDockTab('chat')}><MessageSquareIcon size={16}/> Chat</button>
{/snippet}
{#snippet dockButton()}
	<button class="code-chat-pill" aria-label={`Open chat with ${dockRecipient}`} aria-expanded={dockOpen} aria-keyshortcuts="Alt+M"
		onpointerdown={event => { swipeStart = event.clientY; swiped = false; event.currentTarget.setPointerCapture(event.pointerId); }} onpointerup={swipeEnd} onpointercancel={() => { swipeStart = undefined; }} onclick={tapSheet}>
		<MessageSquareIcon size={16}/><span class="min-w-0 truncate font-semibold">{dockRecipient}</span><span class="min-w-0 flex-1 truncate">· {readerSelected ? 'Read-only' : dockStatus}</span><ChevronUpIcon size={16}/>
	</button>
{/snippet}
{#if jobChat && threads}<ThreadStopDialog thread={jobChat} {threads} {parentTitle} bind:open={stopOpen} />{/if}
<svelte:window bind:innerWidth={viewportWidth} onkeydowncapture={event => { if (chatShortcut(event)) dockKeys(event); }} onkeydown={event => { if (!chatShortcut(event)) dockKeys(event); coordinatorKeys(event); }}/>
<div class="flex h-full w-full overflow-hidden" use:phoneNavigation={canHideBar} class:phone-chat={phoneHeader.current && !inCode} style:--phone-bar-height={`${phoneBarHeight}px`} class:code-chat-layout={inCode} class:phone-sheet-full={inCode && phoneDock.current && sheetHeight === 'full'} style:--code-chat-width={`${chatDockWidth}px`} bind:this={chatRoot} bind:clientWidth={codeLayoutWidth} use:codeViewport>
	{#if inCode}
		<div class="code-chat-code" bind:this={codeColumn} onfocusin={event => { if (event.target instanceof HTMLElement) codeFocus = event.target; }}>

 {#snippet otherRail()}
  {#if codeTabs?.rail==='files'}<FilesHost railOnly {backend} {projectId} projectName={project?.name ?? 'Project'} navigation={filesNavigation} repository={project?.repository} workers={workerList} threads={threadList} tasks={board?.tasks ?? []} {threadId} />{:else}<ChangesHost railOnly {backend} {projectId} projectName={project?.name ?? 'Project'} repository={project?.repository} {board} navigation={filesNavigation} {threadId} workers={workerList} threads={threadList} />{/if}
 {/snippet}
 <div class="code-surface-layout">
  {#if alternateRail&&!phoneDock.current}<aside class="alternate-code-rail" aria-label="Browse other code">{@render otherRail()}</aside>{/if}
  <div class="active-code-surface">
   <FilesHost {backend} {projectId} projectName={project?.name ?? 'Project'} navigation={filesNavigation} repository={project?.repository} workers={workerList} threads={threadList} tasks={board?.tasks ?? []} {threadId} onquote={backend.supports('conversation') ? quote : undefined} onTourRepairSent={taskId => { const task = board?.tasks.find(task => task.id === taskId); if (!task || taskCoordinator(task) === (threadId ?? 'main')) setDockOpen(true); }} />
   <ChangesHost chatDockOpen={dockOpen} chatButton={reviewFooter ? reviewChatButton : undefined} {backend} {projectId} projectName={project?.name ?? 'Project'} repository={project?.repository} {board} navigation={filesNavigation} {threadId} workers={workerList} threads={threadList} />
  </div>
 </div>
 {#if alternateRail&&phoneDock.current&&codeTabs}<PhoneCodeSheet bind:open={codeTabs.railSheet} title={codeTabs.rail==='files'?'Browse files':'Browse changes'}>{@render otherRail()}</PhoneCodeSheet>{/if}
		</div>
		{#if !dockOpen && !reviewFooter && !pullReviewOpen}{@render dockButton()}{/if}
		{#if dockOpen && !phoneDock.current}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
			<div class="code-chat-resizer" role="separator" aria-label="Resize chat" aria-orientation="vertical" aria-valuemin={dockWidth(0, availableDockWidth)} aria-valuemax={dockWidth(Infinity, availableDockWidth)} aria-valuenow={chatDockWidth} tabindex="0"
				onpointerdown={event => { if (event.button !== 0) return; dragStart = { x: event.clientX, width: chatDockWidth }; event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault(); }}
				onpointermove={event => { if (dragStart) resizeDock(dragStart.width + dragStart.x - event.clientX); }} onpointerup={() => dragStart = undefined} onlostpointercapture={() => dragStart = undefined}
				onkeydown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); resizeDock(chatDockWidth + (event.key === 'ArrowLeft' ? 16 : -16)); } }}></div>
		{/if}
	{/if}
	<div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" class:code-chat-column={inCode} class:code-chat-collapsed={inCode && !dockOpen} bind:this={chatColumn} inert={inCode ? !dockOpen : sidebarOpen && panelExpanded && dockedSidebar.current}>
		{#if inCode}
			<header class="code-chat-header">
				<button class="code-chat-handle" onclick={tapSheet} onpointerdown={event => { swipeStart = event.clientY; swiped = false; event.currentTarget.setPointerCapture(event.pointerId); }} onpointerup={swipeEnd} onpointercancel={() => swipeStart = undefined} aria-label={phoneDock.current && sheetHeight === 'half' ? 'Expand chat' : 'Collapse chat'}><MessageSquareIcon size={16}/> <span class="truncate">{dockTab === 'chat' ? `Chat · ${dockRecipient}` : dockTab === 'review' ? 'Review' : 'Timeline'}</span>{#if phoneDock.current && sheetHeight === 'half'}<ChevronUpIcon size={16}/>{:else}<ChevronDownIcon size={16}/>{/if}</button>
				{#if phoneDock.current}<button class="code-chat-close" aria-label="Collapse chat" onclick={() => setDockOpen(false)}><ChevronDownIcon size={16}/></button>{/if}
			</header>
   <nav aria-label="Code dock tabs" class="dock-tabs">
    {#each [{id:'chat',label:'Chat'},{id:'review',label:'Review'},...(timelinePanel || codeTask ? [{id:'timeline',label:'Timeline'}] : [])] as tab}
     <button aria-pressed={dockTab === tab.id} onclick={() => selectDockTab(tab.id as DockTab)}>{tab.label}</button>
    {/each}
   </nav>
   {#if privatePull && dockTab === 'chat'}
    <div class="recipient-picker" role="group" aria-label="Who answers"><div class="reader-switch"><button aria-pressed={!coordinatorSelected} onclick={() => {coordinatorSelected = false;}}>Private reader</button><button aria-pressed={coordinatorSelected} onclick={() => {coordinatorSelected = true;}}>Coordinator · {recipient}</button></div>
     {#if coordinatorSelected}<p role="status">Sending to {recipient} shares the pull request's quoted code with {chatModel ? modelLabel(chatModel, backend.models) : 'its model'}.</p>{/if}
    </div>
   {/if}
   {#if dockTab === 'review'}<div class="dock-panel">{#if reviewPanel}{@render reviewPanel()}{:else}<p class="p-3 text-sm text-(--chat-fg-muted)">Open a file to review its code.</p>{/if}</div>{/if}
   {#if dockTab === 'timeline'}<div class="dock-panel">{#if timelinePanel}{@render timelinePanel()}{:else}<div class="space-y-3 p-3 text-sm">{#if taskTimelineError}<p role="alert">{taskTimelineError}</p>{/if}{#each taskTimeline as entry}<article class="border-b border-(--chat-border) pb-2"><p class="text-xs text-(--chat-fg-muted)">{new Date(entry.at).toLocaleString()}</p><strong>{entry.label}</strong>{#if entry.detail}<p class="whitespace-pre-wrap break-words">{entry.detail}</p>{/if}</article>{:else}<p>No timeline entries yet.</p>{/each}</div>{/if}</div>{/if}
   {#if readerPanel}<div class="dock-panel" class:hidden={dockTab !== 'chat' || !readerSelected}>{@render readerPanel.body()}</div>{:else if readerSelected && dockTab === 'chat'}<p class="p-3 text-sm">Reading pull request…</p>{/if}
		{/if}
		<div class={inCode ? "hidden" : "contents"}>
			<header bind:clientHeight={phoneBarHeight} class="project-topbar relative z-10" aria-label="Project chat">
				<div class="flex h-full min-w-0 flex-1 items-center gap-1" bind:this={headerRow}>
					<ProjectsMenuButton back={showBackToProject} />
					{#if showBackToProject}
						<Button
							href={projectHref(backend.id, projectId)}
							variant="ghost"
							size="icon-sm"
							onclick={(event) => conversationBack(event, projectHref(backend.id, projectId))}
							aria-label={supportsCoordinators ? `Back to ${roster[0]?.title ?? 'General'}` : 'Back to Main chat'}
							title={supportsCoordinators ? `Back to ${roster[0]?.title ?? 'General'}` : 'Back to Main chat'}
						>
							<ArrowLeftIcon />
						</Button>
					{/if}
					{#if supportsThreads}
						<ConversationSwitcher {shown} workLabel={backend.supports('chat-work') ? row => builderLabel(row, firstWorkerModel, backend.models) : undefined} roster={supportsCoordinators ? roster : undefined} overviewRows={supportsOverview ? overview?.read(null)?.coordinators : undefined} onrosteropen={open => rosterOpen = open} {seen} archivedCoordinator={archivedCoordinator ? thread : undefined}
							onprefetch={prefetchCoordinator} onsavearea={async (coordinator, area) => (await threads?.updateCoordinator(coordinator.id, { area })) === true} onnew={openCoordinatorCreation} onalltasks={showAllTasks} onmanage={() => manager = 'manage'} projectName={project?.name ?? 'Project'} backendId={backend.id} {projectId} {threadId} jobLine={jobState && supportsCoordinators ? jobLineSnippet : undefined} threads={threadList} questions={board?.board?.questions ?? []} {now} counts={jobCounts} onshowall={() => selectSidebar('background')} />
					{:else}
						<h1 class="min-w-0 flex-1 truncate px-1.5 text-[0.9375rem] font-semibold">{isThread ? thread?.title || threadId : project?.name ?? 'Project'}</h1>
					{/if}
					{#if phoneHeader.current && (sidebarTabs.includes('board') || sidebarTabs.includes('answers'))}
						<PhoneProjectTabs tabs={sidebarTabs} selected={inlinePhoneTab ? sidebarTab : undefined}
							count={taskAttentionBadge} attention={taskAttentionLabel} unread={answers?.unread}
							pick={(tab, button) => {
								sidebarToggle = button;
								if (tab === 'chat') setSidebarOpen(false); else selectSidebar(tab);
							}} />
					{/if}
					{#each chatToolActions as action (action.id)}
						{@render headerButton(action)}
					{/each}
					{#if !phoneHeader.current && showProjectMuteMenu && projectMute.kind !== 'none'}
						<span class="shrink-0 text-(--chat-fg-muted)" role="img" aria-label={projectMute.status} title={projectMute.status}><BellOffIcon class="size-4" /></span>
					{/if}
					{#if connectionProblem && !phoneHeader.current}
						<div class="connection-problem flex shrink-0" role="status" bind:clientWidth={connectionBadgeWidth}>
							<ConnectionBadge {backend} />
						</div>
					{/if}
					<Popover.Root bind:open={headerMenuOpen}>
						<Popover.Trigger bind:ref={moreTrigger}
							class="relative inline-flex size-8 shrink-0 items-center justify-center rounded-md text-(--chat-fg-muted) transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:bg-muted aria-expanded:text-foreground"
							aria-label={phoneHeader.current && connectionProblem ? 'More actions, connection problem' : phoneHeader.current && headerWidth < 400 && runningAppCounts.active ? `More actions, ${appCountLabel(runningAppCounts)}` : diskLow ? 'More actions, a disk is low on space' : 'More actions'} title="More actions">
							{#if diskLow && !(phoneHeader.current && connectionProblem)}<span class="disk-dot" data-disk-dot></span>{/if}
							{#if phoneHeader.current && connectionProblem}<span class="offline-dot"></span>
							{:else if phoneHeader.current && headerWidth < 400 && runningAppCounts.active}<span class="apps-count">{questionBadgeText(runningAppCounts.active)}</span>{/if}
							<EllipsisIcon class="size-4" />
						</Popover.Trigger>
						<Popover.Content side="bottom" align="end" class="max-h-[80dvh] max-sm:[&_button]:min-h-12 max-sm:[&_a]:min-h-12 w-64 gap-1 overflow-y-auto p-1" onCloseAutoFocus={event => { if (appsDialogOpen) event.preventDefault(); }}>
							{#if jobChat && jobState}
								{@const facts = backgroundJobFacts(jobChat, now, jobChat.scheduleId ? scheduleTitle(jobChat.scheduleId) : undefined, parentTitle)}
								<div class="px-2 pt-1.5 text-[0.8125rem] font-semibold" data-this-job>This job <span class="font-normal text-(--chat-fg-muted)">· {jobState.label}</span></div>
								<p class="px-2 pb-1 text-xs text-(--chat-fg-muted)">{facts.origin}{jobChat.model ? ` · ${modelLabel(jobChat.model, backend.models)}` : ''}</p>
								{#if facts.outcome}<p class="px-2 pb-1 text-xs text-(--chat-fg-muted)">{facts.outcome}</p>{/if}
								<Button variant="ghost" size="sm" class="h-8 w-full justify-start gap-2 px-2 font-normal" href={parentHref} onclick={event => { headerMenuOpen = false; conversationBack(event, parentHref); }}>
									<ReplyIcon class="size-4 text-(--chat-fg-muted)" /> Open {parentTitle}
								</Button>
								{#if backend.supports('coordinator-schedules') && !jobChat.archived}
									<Button variant="ghost" size="sm" class="h-8 w-full justify-start gap-2 px-2 font-normal" onclick={() => { headerMenuOpen = false; manager = jobChat; }}>
										<PinIcon class="size-4 text-(--chat-fg-muted)" /> Keep as coordinator
									</Button>
								{/if}
								{#if facts.canStop && threads}
									<Button variant="ghost" size="sm" class="h-8 w-full justify-start gap-2 px-2 font-normal text-(--chat-danger) hover:text-(--chat-danger)" onclick={() => { headerMenuOpen = false; stopOpen = true; }}>
										<CircleStopIcon class="size-4" /> Stop job
									</Button>
								{/if}
								<p class="px-2 py-1 text-xs text-(--chat-fg-muted)" data-job-menu-note>{jobReportNote(parentTitle, supportsCoordinators)}</p>
								<Separator class="my-1" />
							{/if}
							{#if backend.inspectorEnabled}
        <Button variant="ghost" size="sm" class="h-8 w-full justify-start px-2 font-normal" href={backend.inspectorEnabled ? inspectorHref(backend.id, projectId, threadId) : undefined}>Inspect conversation</Button>
       {/if}
       <div class="flex items-center justify-between gap-1 px-2 py-1 text-xs text-(--chat-fg-muted)">Chat view <ChatViewSwitch onpick={() => headerMenuOpen = false} /></div>
							{#if backend.supports('chat-chapters')}
								<Button variant="ghost" size="sm" class="h-8 w-full justify-start px-2 font-normal" onclick={() => { headerMenuOpen = false; transcript?.openChapters(); }}>Your messages</Button>
							{/if}
							<Separator class="my-1" />
							{#if backend.supports('server-status')}
								<DiskMenuRows status={backend.status} settingsHref={storageHref} onpick={() => headerMenuOpen = false} />
							{/if}
							{#if phoneHeader.current}
								{#if headerWidth < 336}<AlertInboxButton class="size-12" />{/if}
								{#each sidebarTabs.filter(tab => tab !== 'board' && tab !== 'answers') as tab}
									<Button variant="ghost" size="sm" class="h-8 w-full justify-start px-2 font-normal" onclick={() => { headerMenuOpen = false; sidebarToggle = moreTrigger; selectSidebar(tab); }}>
										{tab === 'background' ? 'Background jobs' : sidebarTabLabel(tab)}
									</Button>
								{/each}
							{/if}
							{#each shownHeaderActions.menu.filter(action => action.placement !== 'more') as action (action.id)}
								{@render headerMenuRow(action)}
							{/each}
							{#if backend.supports('apps')}
								<Button variant="ghost" size="sm" class="h-8 w-full justify-start gap-2 px-2 font-normal" aria-haspopup="dialog" onclick={() => openRunningApps()}>
									<PanelsTopLeftIcon class="size-4" /> Running apps
									{#if runningAppCounts.active}<span class="apps-count ml-auto" class:pending={runningAppCounts.pending > 0} title={appCountLabel(runningAppCounts)}>{questionBadgeText(runningAppCounts.active)}</span>{/if}
								</Button>
							{/if}
							{#if project && backend.supports('schedules')}
								{@render headerMenuRow({ id: 'schedules', kind: 'navigation', name: 'Scheduled tasks', icon: CalendarClockIcon,
									href: projectSettingsHref(backend.id, project.id, 'schedules') })}
							{/if}
							{#if showProjectMuteMenu}
								<ProjectMuteMenu backendId={backend.id} {projectId} mute={projectMute} onpick={() => headerMenuOpen = false} />
							{/if}
							{#each shownHeaderActions.menu.filter(action => action.placement === 'more') as action (action.id)}
								{@render headerMenuRow(action)}
							{/each}
							<Separator class="my-1" />
							<div class="flex flex-col items-start gap-1 px-2 py-1 text-xs text-(--chat-fg-subtle)">
								<div class="flex flex-wrap items-center gap-1"><ConnectionBadge {backend} /><span>· {backend.name}</span></div>
								{#if backend.supports('server-status') && backend.status?.release !== undefined}
									<ReleaseLine release={backend.status.release} deploy={backend.status.deploy} compact />
								{/if}
							</div>
						</Popover.Content>
					</Popover.Root>
					{#if panelAction}{@render headerButton(panelAction)}{/if}
				</div>
			</header>
			<div class="contents" inert={inlinePhoneTab}>
			<div class="relative z-10 flex shrink-0 flex-col gap-0.5 px-2 sm:px-3">
				<div class="py-1 empty:hidden sm:hidden" bind:this={chatBannerHost}></div>
				{#if !isThread && !supportsCoordinators}
					<div class="flex min-w-0 items-center gap-x-2 overflow-hidden px-2 py-1 text-xs text-(--chat-fg-subtle)">
						<span class="min-w-0 truncate">Main chat · {backend.name}</span>
						{#if project}
							<span class="shrink-0">·</span>
							<span class="min-w-0 truncate">{modelLabel(project.coordinator.model, backend.models)}</span>
						{/if}
						{#if runningToolLabel !== undefined}
							<span class="shrink-0">·</span>
							<span class="min-w-0 truncate text-(--chat-fg-muted)" title="The coordinator's current tool call"
								>{runningToolLabel}</span
							>
						{/if}
						<!-- The release is in the menu on a phone: the line stays one line, and its commit is still one tap away. -->
						{#if headerRowLayout !== 'menu' && backend.supports('server-status') && backend.status?.release !== undefined}
							<span class="shrink-0">·</span>
							<ReleaseLine release={backend.status.release} deploy={backend.status.deploy} compact class="shrink-0" />
						{/if}
						{#if session && !transcriptCurrent}
							<span class="shrink-0">·</span>
							<span class="text-(--chat-warning)">{session.status}</span>
						{/if}
					</div>
				{/if}
				{#if outsideWorkerCount > 0}
					<p class="py-1 text-xs text-muted-foreground">{outsideWorkerCount} on other models</p>
				{/if}
			</div>

			</div>
		</div>
		<div inert={inlinePhoneTab} class="chat-transcript flex min-h-0 flex-1 flex-col overflow-hidden" class:hidden={inCode && (dockTab !== 'chat' || readerSelected)}>
				{#key session}
				<TranscriptColumn admin={{backend, projectId, threadId:threadId ?? 'main'}}
					pages={pageFeed && { feed: pageFeed, projectId, threadId: threadId ?? 'main', ...(coordinatorChat && threadId ? { discussIn: threadId } : {}), shown }}
					chapterSource={{ active: shown, first: session?.entries[0]?.id,
						page: backend.supports('chat-chapters') ? (before) => backend.client.page(projectId, { chaptersOnly: true, ...(threadId ? {threadId} : {}), ...(before ? {before} : {}) }) : undefined }}
					onReadingHistory={reading => { if (session) session.watch.retainHistory = reading; }}
					clean={chatView.current === "clean"}
					bind:this={transcript}
					fadeTop
					{items}
					answerHref={supportsAnswers ? answerHref : undefined}
					messageLinks={peerLinks} viewingThread={threadId ?? 'main'} messageAnchor={peerAnchor}
					cwd={project?.path}
					workers={workerList}
					workerHref={(worker) => workerLink(worker)}
					scheduleName={scheduleTitle}
					reportHref={(workerId) => workerHref(backend.id, projectId, workerId, threadId)}
					{threadCards}
					canLoadEarlier={session?.canLoadEarlier ?? false}
					loadingEarlier={session?.loadingEarlier ?? false}
					onLoadEarlier={loadEarlier}
					{working}
					running={busy}
					{waitingForUser}
					connected={transcriptCurrent}
				runFailed={live?.runFailure !== undefined}
					{extractionFor}
					onopentopic={openMemoryTopic}
					onopenboard={supportsBoard ? openBoard : undefined}
					onundo={undoMemory}
					{undoErrorFor}
					empty={empty ? emptyState : undefined}
					onquote={backend.supports('conversation') ? quote : undefined}
					onwaiting={onWaiting}
					{resendLabels}
					waitingTarget={isThread ? 'thread' : 'coordinator'}
				/>
				{/key}
		</div>

				<div inert={inlinePhoneTab} class="{CHAT_COLUMN_CLASS} shrink-0 px-2 pb-[max(env(safe-area-inset-bottom),0.5rem)] sm:px-4 sm:pb-4" bind:clientHeight={composerHeight} class:hidden={inCode && (dockTab !== 'chat' || readerSelected)}>
					<div class="chat-composer-banners mb-2 flex flex-col gap-2">
						<UsagePauseBanner {backend} onreopenquestion={openQuestion} />
						{#if backend.supports('server-status')}
							<DeployBanner
								status={backend.status}
								dismissed={harness.dismissedDeploys}
								ondismiss={(deploy) => harness.dismissDeploy(deploy)}
							/>
						{/if}

						{#if backend.lastError}
							<Banner tone="error">{backend.lastError}</Banner>
						{/if}

						{#if !backend.supports('conversation')}
							<Banner tone="warning">This backend does not advertise conversations.</Banner>
						{/if}

						{#if project?.archived === true}
							<ArchivedBanner {backend} {projectId} />
						{/if}

						{#if project?.state === 'failed'}
							<Banner tone="error">{project.failure ?? 'The project failed to open.'}</Banner>
						{/if}

						{#if !isThread && project !== undefined && project.coordinator.model === null && backend.supports('models')}
							<Banner tone="warning">
								This project has no model for the main chat. Pick one in the composer, or
								<a class="underline" href={projectSettingsHref(backend.id, project.id, 'coordinator')}>choose one in settings</a>, before sending
								a message.
							</Banner>
						{/if}

						{#if modelUnavailable}
							<Banner tone="warning">Model no longer available: {chatModel?.modelId}. {showsThreadModelSettings || !isThread ? 'Choose another model in the composer before sending.' : 'Choose another model in the conversation settings.'}</Banner>
						{/if}

						{#if session && !transcriptCurrent}
							<!-- Why the project failed to open is already said above. -->
							{@const detail = session.error && session.error !== project?.failure ? ` ${session.error}` : ''}
							<Banner tone="warning">
								{#if session.status === 'connecting'}
									Connecting to the transcript…
								{:else if session.status === 'reconnecting'}
									Reconnecting to the transcript…{detail}
								{:else if session.status === 'ended'}
									The transcript view stopped.{session.error ? ` ${session.error}` : ''}
								{:else}
									The transcript view is stopped.
								{/if}
							</Banner>
						{/if}

						{#if modelError}
							<Banner tone="error">{modelError}</Banner>
						{/if}
						{#if workers?.defaultsError}
							<Banner tone="error">{workers.defaultsError}</Banner>
						{/if}
						{#if sendError}
							<Banner tone="error">{sendError}</Banner>
						{/if}
					</div>

					{#if jobChat && board}<JobQuestionLine {board} threadId={jobChat.id} />{/if}
					{#if backend.supports('conversation')}
						<!-- Keyed by chat: the page stays mounted when the route changes to another project or thread. -->
						{#key draftKey(backend.id, projectId, threadId)}
						{#if discussionNotice}<p role="status" class="px-3 pb-2 text-xs text-(--chat-fg-muted)">{discussionNotice}</p>{/if}
						<div class="job-dock" class:job-note={jobChat !== undefined}>
						{#if jobChat}
							<div class="job-note-line grid"><div class="min-h-0 overflow-hidden"><p class="px-3.5 pb-1.5 text-xs text-(--chat-fg-muted)" data-job-steering-note>{jobReportNote(parentTitle, supportsCoordinators)}</p></div></div>
						{/if}
						<Composer
							{backend}
							bind:this={composer}
							draftKey={draftKey(backend.id, projectId, threadId)}
							draftChannel={draftChannel(backend, projectId, threadId)}
                            codeChipsEnabled={backend.supports('code-chips')} {openFileAnchor}
							discussionChat={isThread ? undefined : { backend, projectId }}
							models={backend.models}
							providers={backend.providers}
							model={chatModel}
							thinkingLevel={chatThinkingLevel}
							{workChoice}
							workerModels={backend.models}
							workerProviders={backend.providers}
							projectWorkerModels={project?.workerModels ?? []}
							usesProjectWorkerDefault={!isThread && usesProjectWorkerDefault}
							usesThreadWorkerDefault={showsThreadModelSettings}
							workerSettingsHref={projectSettingsHref(backend.id, projectId, 'workers')}
							workerModel={workerDefaults.model}
							workerThinkingLevel={workerDefaults.thinkingLevel}
							showWorkerPicker={supportsWorkers && (isThread ? showsThreadModelSettings : canPickModel)}
							showModelPicker={!isThread || showsThreadModelSettings}
							modelPickersDisabled={isThread && !canPickModel}
							modelNote={isThread && thread?.model ? `Runs on ${modelLabel(thread.model, backend.models)}` : undefined}
							workerPickerDisabled={isThread ? !canPickModel || savingThreadModelSettings : workers?.loaded !== true}
							tasks={taskChoices}
							skills={backend.supports('skill-modes') && !isThread ? projectSkills?.skills : undefined}
							onskillsneeded={() => projectSkills?.ensure()}
							busy={busy || aborting}
							disabled={!canSend || savingThreadModelSettings || (inCode && !!codeTask && !codeTaskOwnedHere)}
							placeholder={!canChat
								? 'Choose a main chat model first'
								: !backend.ready
									? 'Reconnecting…'
									: archivedCoordinator ? 'This coordinator is archived'
									: coordinatorChat ? `Message ${viewingCoordinator?.title ?? 'General'}…`
									: isThread
										? 'Message this background job…'
										: undefined}
							onModelSettingsChange={changeModelSettings}
							onWorkerModelChange={changeWorkerModel}
							onWorkerThinkingChange={changeWorkerThinking}
							uploadFile={backend.supports('chat-files-v1') ? uploadFile : undefined}
							onsend={send}
							onstop={stop}
						/>
						</div>
						{/key}
					{/if}
				</div>
			</div>

			{#if supportsSidebar && !inCode}
				<ConversationSidebar {inlinePhoneTab}
					shown={shown && !pullReviewOpen}
					bind:open={() => sidebarOpen, setSidebarOpen}
					preferredTab={page.url.searchParams.has('pull') ? 'pull-requests' : answerId ? 'answers' : undefined}
					panelTabs={sidebarPanelTabs}
					restoreFocus={focusSidebarToggle}
					bind:tab={sidebarTab}
					{modernBrowser}
					bind:expanded={() => panelExpanded, value => {
						if (autoExpand) collapsedWhileDriving = !value;
						if (!autoExpand || !value) sidebarExpanded = value;
					}}
					tabs={sidebarTabs}
					labels={sidebarLabels}
					label="Project sidebar"
				>
					{#snippet boardPanel(fullWidth: boolean)}
						<div class="@container/peer-panel flex min-h-0 flex-1 flex-col">
						{#if supportsAssignment && roster.length > 1}
							<div class="shrink-0 space-y-2 border-b border-(--chat-border) px-3 py-2">
								<div class="flex gap-1 rounded-lg bg-(--chat-surface-2) p-1" role="group" aria-label="Task scope">
									{#each [{ id: 'coordinator', label: 'This coordinator' }, { id: 'all', label: 'All coordinators' }] as option (option.id)}
										<button class="flex-1 rounded-md px-2 py-1.5 text-xs font-semibold {taskScope === option.id ? 'bg-(--chat-bg) shadow-sm' : 'text-(--chat-fg-muted)'}" aria-pressed={taskScope === option.id} onclick={() => setTaskScope(option.id === 'all' ? 'all' : 'coordinator')}>{overviewSelected && option.id === 'coordinator' ? viewingCoordinator?.title ?? option.label : option.label}</button>
									{/each}
								</div>
								{#if taskScope === 'all' && !overviewSelected}<div class="flex flex-wrap gap-1" role="group" aria-label="Filter by coordinator">
									{#each roster as row (row.id)}<button aria-pressed={!hiddenCoordinators.has(row.id)} class="flex items-center gap-1 rounded-lg border border-(--chat-border) px-1.5 py-0.5 text-xs aria-pressed:bg-(--chat-surface-2) aria-pressed:text-(--chat-fg) text-(--chat-fg-subtle)" onclick={() => { const next = new Set(hiddenCoordinators); if (!next.delete(row.id)) next.add(row.id); hiddenCoordinators = next; }}><CoordinatorMark thread={row} />{row.title}</button>{/each}
								</div>{/if}
							</div>
						{/if}
						{#if taskScope === 'all' && !overviewSelected && landingTurn}
							<div class="shrink-0 border-b border-(--chat-border) px-3 py-2 @min-[54rem]/peer-panel:hidden"><LandingTurn turn={landingTurn} /></div>
						{/if}
						{#if taskScope === 'all' && !overviewSelected && supportsPeerMessages}
							<div class="flex shrink-0 gap-2 border-b border-(--chat-border) px-3 py-2 text-xs @min-[54rem]/peer-panel:hidden" role="group" aria-label="All coordinators view">
								<button class="rounded-md px-2 py-1 aria-pressed:bg-(--chat-surface-2) aria-pressed:font-semibold" aria-pressed={!peerPanel} onclick={() => peerPanel = false}>Tasks</button>
								<button class="rounded-md px-2 py-1 aria-pressed:bg-(--chat-surface-2) aria-pressed:font-semibold" aria-pressed={peerPanel} onclick={() => peerPanel = true}>Between coordinators</button>
							</div>
						{/if}
						<div class="flex min-h-0 flex-1">
						<div class="min-w-0 flex-1 flex-col {taskScope === 'all' && !overviewSelected && supportsPeerMessages && peerPanel ? 'hidden @min-[54rem]/peer-panel:flex' : 'flex'}">
						{#if supportsTasks && fullWidth}
							<TasksView
								{board}
								workers={panelWorkers}
								graphWorkers={supportsAssignment ? panelWorkers : workers?.allWorkers ?? []}
								selectedTaskId={shown ? taskFromUrl(page.url) : null}
								scope={`${backend.id}:${projectId}`}
								backendId={backend.id}
								{projectId}
								threads={threadList}
								workerHref={(worker) => workerLink(worker)}
								taskHref={taskLink}
								{supportsOverview}
								overview={overview?.read(overviewScope)}
								overviewError={overview?.error}
								{roster}
								questionHref={overviewQuestionHref}
								coordinatorHref={overviewHref}
								oncoordinator={onOverviewCoordinator}
								canNote={backend.supports('board-moves')}
								onsendreason={backend.supports('conversation') ? sendTaskReason : undefined}
							/>
						{:else if supportsTasks}
							<TasksPanel {backend} {board} threads={threadList} workers={panelWorkers} workerHref={(worker) => workerLink(worker)} taskHref={taskLink} />
						{:else}
							<BoardPanel {board} workers={workerList} threads={threadList} hrefOf={(worker) => workerLink(worker)} />
						{/if}
						</div>
						{#if taskScope === 'all' && !overviewSelected && (peerLog || landingTurn)}
							<aside class="min-w-0 flex-1 overflow-y-auto @min-[54rem]/peer-panel:block @min-[54rem]/peer-panel:w-72 @min-[54rem]/peer-panel:flex-none @min-[54rem]/peer-panel:border-l @min-[54rem]/peer-panel:border-(--chat-border) {peerPanel && peerLog ? 'block' : 'hidden'}">
								{#if landingTurn}<div class="hidden border-b border-(--chat-border) p-3 @min-[54rem]/peer-panel:block"><LandingTurn turn={landingTurn} /></div>{/if}
								{@render peerFeed()}
							</aside>
						{/if}
						</div>
						{#if supportsAssignment && taskScope === 'coordinator' && otherAttention}
							<p class="shrink-0 border-t border-(--chat-border) px-3 py-2 text-xs text-(--chat-fg-muted)">{otherAttention} need attention in other coordinators · <button class="font-semibold text-(--accent-2) hover:underline" onclick={showAllTasks}>Show all</button></p>
						{/if}
						</div>
					{/snippet}
					{#snippet browserPanel()}
						{#if sharedBrowser.current}
							{#key `${backend.id}:${projectId}`}
								{#if modernBrowser}
									<BrowserPanel bind:this={browserPanelRef} feed={sharedBrowser.current} {board} {projectId} name={backend.userName} bind:selectedTabId={browserTabId} sheet={!dockedSidebar.current} close={() => setSidebarOpen(false, true)} />
								{:else}
								<LegacyBrowserPanel feed={sharedBrowser.current} {board} {projectId} backendId={backend.id} bind:selectedTabId={browserTabId} bind:view={browserView} />
								{/if}
							{/key}
						{/if}
					{/snippet}
					{#snippet pullRequestsPanel()}
						<PullRequestsPanel {backend} {projectId} selectedRef={page.url.searchParams.get('pull')} />
					{/snippet}
					{#snippet answersPanel()}
						{#if answers && shown}
							<AnswersPanel catalogue={answers} {board} {answerId} {now} pathname={page.url.pathname}
								{coordinatorId} coordinator={viewingCoordinator} {roster} scope={taskScope} onscope={setTaskScope}
								taskHref={answerTaskHref} chatHref={answerChatHref} onnavigate={navigateAnswerLink}
								onleave={event => navigateAnswerLink(event, true)} onlist={returnToAnswersList}
								onopenTask={id => { sidebarOpen = false; void goto(answerTaskHref(id), { reset: false }); }} />
						{/if}
					{/snippet}
					{#snippet backgroundPanel()}
						<BackgroundPanel
							{threads}
							currentThreadId={threadId}
							parentCoordinatorId={supportsCoordinators ? coordinatorId : undefined}
							questions={board?.board?.questions ?? []}
							hrefOf={(id) => threadHref(backend.id, projectId, id)}
							scheduleName={scheduleTitle}
							{now}
						/>
					{/snippet}
					{#snippet skillsPanel()}
						{#if projectSkills}
							{#key `${backend.id}:${projectId}`}<SkillsPanel {backend} {projectId} skills={projectSkills} onuse={useSkill} />{/key}
						{/if}
					{/snippet}
					{#snippet artifactsPanel()}
						{#key `${backend.id}:${projectId}`}
							<ProjectArtifactsPanel client={backend.client} {projectId} tasks={board?.tasks ?? []} ondiscuss={() => sidebarOpen = false} />
						{/key}
					{/snippet}
					{#snippet infoPanel()}
						<ContextPanel
       inspectHref={backend.inspectorEnabled ? inspectorHref(backend.id, projectId, threadId) : undefined}
							identity={infoIdentity}
							skillsHref={!isThread && sidebarTabs.includes('skills') ? projectSkillsHref(backend.id, projectId) : undefined}
							spendDoc={session?.view?.docs?.['pi.usage']}
							usageHref={`/usage?computer=${encodeURIComponent(backend.id)}`}
							context={projectContext?.context}
							loaded={projectContext?.loaded ?? false}
							error={projectContext?.error}
							canCompact={project !== undefined &&
								project.coordinator.model !== null &&
								backend.supports('conversation')}
							compacting={projectContext?.compacting ?? false}
							compactError={projectContext?.compactError}
							oncompact={(instructions) => projectContext?.compact(instructions)}
						/>
					{/snippet}
					{#snippet memoryPanel()}
						<MemoryPanel {memory} sharedByCoordinators={backend.supports('coordinators')} showCoordinatorWriters={backend.supports('memory-notes')} hrefForProject={(id) => projectHref(backend.id, id)} />
					{/snippet}
			</ConversationSidebar>
		{/if}
	</div>

{#if shown}
	<RefCardHost
		reviewHref={backend.features?.includes('pull-requests') ? ref => `?pull=${encodeURIComponent(ref)}` : undefined}
		readDetails={backend.supports('ref-details') ? (ref) => backend.client.readRefDetails(projectId, ref) : undefined}
		tasks={() => board?.tasks ?? []}
	/>

	{#if supportsTasks && !inCode}
		<TaskCloseDialog {board} />
		<TaskSheet peerMessages={peerLog} {peerLinks} {backend} {projectId} projectName={project?.name} {board} workers={workers?.allWorkers ?? []} threads={threadList} workerHref={(worker) => workerLink(worker)} onquote={backend.supports('conversation') ? quote : undefined} onshowlinked={showLinkedTasks} />
	{/if}

{/if}

<style>
	/* The report note shows only while the owner types in the message box. */
	.job-note-line { grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows 0.3s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.24s ease; }
	.job-dock:focus-within .job-note-line { grid-template-rows: 1fr; opacity: 1; }
	@media (prefers-reduced-motion: reduce) { .job-note-line { transition: none; } }
	.disk-dot { position:absolute; top:5px; right:4px; width:7px; height:7px; border-radius:50%; background:var(--chat-warning); box-shadow:0 0 0 2px var(--chat-bg); }
	.job-state-inline { display:flex; align-items:center; gap:0.375rem; min-width:0; margin-left:0.25rem; font-size:0.78125rem; color:var(--chat-fg-muted); white-space:nowrap; }
	.job-dot { flex:none; width:7px; height:7px; border-radius:50%; background:var(--accent-2); }
	.job-state.working .job-dot { animation:job-breathe 2.6s ease-in-out infinite; }
	.job-state.needs .job-dot { background:var(--chat-warning); }
	.job-state.finished .job-dot { background:var(--chat-success); }
	.job-state.failed .job-dot { background:var(--chat-danger); }
	.job-state.idle .job-dot { background:var(--chat-fg-subtle); }
	@keyframes job-breathe { 0%,100% { box-shadow:0 0 0 0 color-mix(in srgb,var(--accent-2) 50%,transparent); } 50% { box-shadow:0 0 0 5px transparent; } }
	@media (prefers-reduced-motion: reduce) { .job-state.working .job-dot { animation:none; } }
	/* Shared by the chat navigation and the docked or sheet panel navigation. */
	:global(.project-topbar) {
		display: flex;
		align-items: center;
		flex-shrink: 0;
		min-width: 0;
		height: calc(3.5rem + env(safe-area-inset-top));
		gap: 0.25rem;
		padding: env(safe-area-inset-top) 0.75rem 0;
		border-bottom: 1px solid var(--chat-border);
		background: var(--chat-bg);
	}
	@media (width < 40rem) {
		:global(.project-topbar) { padding-inline: 0.5rem; }
		.phone-chat { position:relative; }
		.phone-chat .project-topbar { height:auto; min-height:calc(48px + env(safe-area-inset-top)); padding-inline:0; border:none; }
		.phone-chat .project-topbar > div { height:auto; gap:0; }
		.phone-chat .project-topbar :global(.project-launchers) { gap:0; }
		.phone-chat .project-topbar :global(a) { order:-1; }
		@media (width < 336px) { .phone-chat .project-topbar :global(.inbox-button) { display:none; } }
		.phone-chat .project-topbar :global(button:not(.switcher-trigger)), .phone-chat .project-topbar :global(a) { min-width:48px; min-height:48px; position:relative; }
		.phone-chat .project-topbar .apps-count { color:var(--chat-bg); background:var(--chat-success); position:absolute; top:4px; right:3px; line-height:16px; }
		.phone-chat .project-topbar :global([aria-label^="Running apps"]) { color:var(--chat-success); }
		.phone-chat .project-topbar .disk-dot { top:13px; right:11px; }
		.offline-dot { position:absolute; top:9px; right:8px; width:8px; height:8px; border-radius:50%; background:var(--chat-warning); }
		.phone-chat:global(.has-history-above) .project-topbar { box-shadow:inset 0 -1px var(--chat-border); }
		.phone-chat:global(.reading-older) .project-topbar { margin-top:calc(env(safe-area-inset-top) - var(--phone-bar-height)); visibility:hidden; }
		@media (prefers-reduced-motion:no-preference) { .phone-chat .project-topbar { transition:margin-top .2s, visibility .2s, box-shadow .2s; } }
	}
	.connection-problem :global([data-slot='badge']) { display: block; max-width: 7rem; overflow: hidden; text-overflow: ellipsis; }
	@media (width < 22.5rem) {
		.connection-problem :global([data-slot='badge']) { max-width: 5rem; }
	}
	:global(.chat-panel-toggle) { border: 1px solid var(--chat-border); color: var(--chat-fg-muted); }
	.apps-count {
		min-width: 0.875rem;
		border-radius: 1rem;
		padding-inline: 0.2rem;
		background: var(--chat-surface-2);
		color: var(--chat-fg-muted);
		font-size: 0.625rem;
		font-weight: 600;
		text-align: center;
	}
	.apps-count.pending { color: var(--chat-warning); }
	.browser-count { position:absolute; bottom:0; right:1px; border-radius:8px; background:var(--chat-bg); font-size:10px; padding:0 2px; }
	.browser-dot { position:absolute; right:4px; top:4px; width:7px; height:7px; border-radius:50%; background:var(--tone-warning); }
	:global(.header-panel-action) {
		color: var(--chat-fg-muted);
		border-radius: 999px;
	}

	.code-chat-layout { position: fixed; inset: 0; z-index: 50; background: var(--chat-bg); }
	.code-surface-layout{display:flex;flex:1;min-width:0;min-height:0;overflow:hidden}.active-code-surface{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden}.alternate-code-rail{flex:0 0 clamp(13rem,23vw,18rem);min-height:0;overflow:hidden;border-inline-end:1px solid var(--chat-border);background:var(--chat-surface)}
	.code-chat-code { flex: 1; min-width: 0; min-height: 0; position: relative; overflow: hidden; display: flex; flex-direction: column; }
	.code-chat-column { background: var(--chat-bg); border-inline-start: 1px solid var(--chat-border); flex: none; width: var(--code-chat-width); }
	.code-chat-column.code-chat-collapsed { display: none; }
	.dock-tabs { display:flex; flex:none; padding:4px; gap:4px; border-bottom:1px solid var(--chat-border); background:var(--chat-surface); }
 .dock-tabs button { flex:1; padding:7px; border-radius:6px; font-size:13px; color:var(--chat-fg-muted); }
 .dock-tabs button[aria-pressed=true] { background:var(--chat-surface-2); color:var(--chat-fg); font-weight:650; }
 .dock-panel { min-height:0; flex:1; overflow:auto; display:flex; flex-direction:column; }
 .dock-panel.hidden { display:none; }
 .recipient-picker { flex:none; padding:8px 12px; border-bottom:1px solid var(--chat-border); font-size:12px; }
 .recipient-picker p { color:var(--chat-warning); margin-top:6px; }
 .reader-switch { display:inline-flex; gap:2px; padding:3px; border-radius:999px; background:var(--chat-surface-2); max-width:100%; }
 .reader-switch button { min-height:34px; padding:0 12px; border-radius:999px; font:600 12.5px var(--font-sans); color:var(--chat-fg-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; transition:background .2s,color .2s; }
 .reader-switch button[aria-pressed=true] { background:var(--chat-bg); color:var(--chat-fg); }
 .code-chat-header { display: flex; align-items: center; gap: 4px; min-height: 44px; flex: none; border-bottom: 1px solid var(--chat-border); background: var(--chat-surface); }
	.code-chat-handle { display: flex; flex: 1; align-items: center; gap: 8px; padding: 10px 12px; min-width: 0; font-size: 13px; font-weight: 600; touch-action: none; }
	.code-chat-handle span { flex: 1; text-align: start; }
	.code-chat-close { padding: 10px; }
	.code-chat-pill { display: flex; align-items: center; gap: 7px; position: absolute; bottom: 60px; right: 12px; z-index: 2; max-width: min(380px, calc(100% - 24px)); padding: 10px 14px; border: 1px solid var(--chat-border-strong); border-radius: 24px; box-shadow: 0 3px 12px #0002; background: var(--chat-surface); color: var(--chat-fg); text-align: start; font-size: 13px; touch-action: none; }
	.code-chat-pill :global(svg) { flex: none; }
	.review-chat-status { order: -1; flex: 0 0 100%; font-size: 12px; color: var(--chat-fg-muted); }
	.review-chat-button { display: flex; align-items: center; justify-content: center; gap: 4px; border: 1px solid var(--chat-border); border-radius: 6px; }
	.code-chat-resizer { flex: none; width: 5px; cursor: col-resize; touch-action: none; background: var(--chat-surface); }
	.code-chat-resizer:hover, .code-chat-resizer:focus-visible { background: var(--accent-2); }
	@media (641px <= width < 1100px) {
		.code-chat-column { position: absolute; inset-block: 0; right: 0; z-index: 3; box-shadow: -5px 0 20px #0002; }
		.code-chat-resizer { position:absolute; inset-block:0; right:var(--code-chat-width); z-index:4; }
	}
	@media (width <= 640px) {
		.code-chat-layout { flex-direction: column; }
		.code-chat-pill { position: static; max-width: none; border-radius: 0; min-height: 48px; border: 0; border-top: 1px solid var(--chat-border); box-shadow: none; flex: none; width: 100%; }
		.code-chat-column { width: 100%; height: 55%; border-inline-start: 0; border-top: 1px solid var(--chat-border); }
		.phone-sheet-full .code-chat-column { height: 100%; }
		.code-chat-column:has(:global(textarea[aria-label="Message"]:focus)) { height: auto; max-height: 65%; }
		.code-chat-column:has(:global(textarea:focus)) .chat-transcript, .code-chat-column:has(:global(textarea:focus)) .chat-composer-banners { display: none; }
	}
</style>

{#if shown && backend.supports('apps')}
	<RunningApps bind:open={appsDialogOpen} restoreFocus={restoreAppsFocus} tasks={board?.tasks ?? []} threads={threadList} workers={workerList} {now} />
{/if}


{#if shown && manager && threads && supportsCoordinators}
	{#key manager}
		<CoordinatorManager supportsWork={backend.supports('chat-work')} supportsSchedules={backend.supports('coordinator-schedules')} messages={peerLog ? peerFeed : undefined} mode={manager} store={threads} {roster} tasks={board?.tasks ?? []} models={backend.models.filter(model => !model.workerOnly && model.configured)}
			onclose={() => manager = undefined} oncreated={id => { manager = undefined; switchCoordinator(id); }}
			onarchived={id => { const key = coordinatorStorageKey(backend.id, projectId, 'last'); if (readCoordinatorPreference(key) === id) projectsNav.rememberCoordinator(key, 'main'); if (threadId === id) { manager = undefined; switchCoordinator('main'); } }} />
	{/key}
{/if}

{#snippet peerFeed()}
	{#if peerLog}<ThreadMessagesFeed messages={peerLog.messages} links={peerLinks} loaded={peerLog.loaded} error={peerLog.error} />{/if}
{/snippet}
