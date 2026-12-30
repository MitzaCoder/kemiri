/** Cross-project triage from the projects subscription alone; no per-project board watches. */
import type { AdminRequest, PullRequestCatalogue, PullRequestRow, ProjectSummary } from "@kemiri/protocol";
import { projectHref, threadHref } from "./backends.js";
import type { ProjectRow } from "./projects.js";

export type AttentionKind = "question" | "warning" | "coordinator" | "worker" | "thread" | "steps" | "review";
export type AttentionAction = { kind: AttentionKind; count: number; label: string; taskId?: string | null; threadId?: string | null };
export type ProjectAttentionLink = AttentionAction & { key: string; href: string; projectName: string; backendName: string; projectId: string; backendId: string; pull?: PullRequestRow; account?: string };
const priority: Record<AttentionKind, number> = { question: 0, warning: 1, coordinator: 2, worker: 3, thread: 4, steps: 5, review: 6 };

/** The lines are kinds, but the server puts each row of the list in one kind only, so the counts add up to its rows. */
export function projectAttentionActions(project: ProjectSummary): AttentionAction[] {
	if (project.archived) return [];
	const summary = project.attention;
	const actions: AttentionAction[] = [];
	const questions = summary?.questions ?? project.activity?.openQuestions ?? 0;
	if (questions > 0) actions.push({ kind: "question", count: questions, label: `${questions} to answer`, taskId: summary?.questionTaskId });
	if ((summary?.warnings ?? 0) > 0) actions.push({ kind: "warning", count: summary!.warnings, label: `${summary!.warnings} warning${summary!.warnings === 1 ? "" : "s"}`, taskId: summary?.warningTaskId });
	const coordinators = summary?.failedCoordinators ?? Number(project.state !== "failed" && project.activity?.coordinator === "failed");
	// One row for a failed project, counting its failed coordinators too: two rows of one kind would repeat a list key
	// and stop the page updating.
	if (project.state === "failed") actions.push({ kind: "coordinator", count: 1 + coordinators, label: "Project failed" });
	else if (coordinators > 0) actions.push({ kind: "coordinator", count: coordinators, label: coordinators === 1 ? "Coordinator failed" : `${coordinators} coordinators failed`,
		threadId: summary?.failedCoordinatorId === "main" ? undefined : summary?.failedCoordinatorId });
	if ((summary?.failedWorkers ?? 0) > 0) actions.push({ kind: "worker", count: summary!.failedWorkers, label: `${summary!.failedWorkers} failed`, taskId: summary?.failedWorkerTaskId });
	if ((summary?.failedThreads ?? 0) > 0) actions.push({ kind: "thread", count: summary!.failedThreads, label: summary!.failedThreads === 1 ? "Background job failed" : `${summary!.failedThreads} background jobs failed`, threadId: summary?.failedThreadId });
	const steps = summary?.stepsTasks ?? 0;
	if (steps > 0) actions.push({ kind: "steps", count: steps, label: `${steps} with your steps`, taskId: summary?.stepsTaskId });
	if ((summary?.reviewTasks ?? 0) > 0) actions.push({ kind: "review", count: summary!.reviewTasks, label: `${summary!.reviewTasks} to review`, taskId: summary?.reviewTaskId });
	return actions;
}

export function attentionCount(project: ProjectSummary): number {
	return projectAttentionActions(project).reduce((count, action) => count + action.count, 0);
}

export function needsYouLinks(backends: readonly { adminRequests?: readonly AdminRequest[]; id: string; name: string; projects: readonly ProjectSummary[]; pullRequests?: PullRequestCatalogue }[]): ProjectAttentionLink[] {
	const links: ProjectAttentionLink[] = backends.flatMap((backend) => backend.projects.flatMap((project) => projectAttentionActions(project).map((action) => ({
		...action, key: `${backend.id}/${project.id}/${action.kind}`, projectName: project.name, backendName: backend.name, projectId: project.id, backendId: backend.id,
		href: action.threadId ? threadHref(backend.id, project.id, action.threadId) : `${projectHref(backend.id, project.id)}${action.taskId ? `?task=${encodeURIComponent(action.taskId)}` : ""}`,
	})))).sort((left, right) => priority[left.kind] - priority[right.kind]);
	for (const backend of backends) for (const request of backend.adminRequests ?? []) {
		if (request.status !== 'waiting') continue;
		const project = backend.projects.find(p=>p.id===request.projectId);
		if (!project) continue;
		links.unshift({ kind: 'question', count:1, key:`${backend.id}/admin/${request.requestId}`, label:'Run as administrator?',
			backendId:backend.id, backendName:backend.name, projectId:project.id, projectName:project.name,
			href: projectHref(backend.id,project.id) + (request.taskId ? `?task=${encodeURIComponent(request.taskId)}` : '') });
	}
	const seen = new Set<string>();
	for (const backend of backends) for (const row of backend.pullRequests?.rows ?? []) {
		if ((!row.waiting && !(row.own && row.review === "CHANGES_REQUESTED")) || row.later) continue;
		const key = `${backend.pullRequests?.account}/${row.url}`.toLowerCase();
		const covered = row.taskLinks?.find(link => link.covered);
		if (covered) {
			const existing = links.find(link => link.backendId === backend.id && link.projectId === covered.projectId && link.taskId === covered.taskId && link.kind === "review" && link.count === 1);
			if (existing && !covered.later) {
				existing.label = `Review #${row.number} ${row.title} · ${covered.taskId}`;
				existing.href = `${projectHref(backend.id, covered.projectId)}?pull=${encodeURIComponent(row.url)}`;
			}
			seen.add(key); continue;
		}
		const project = backend.projects.find(project => row.projectIds.includes(project.id) && !project.archived);
		if (!project || seen.has(key)) continue;
		seen.add(key);
		links.push({ kind: "review", count: 1, label: `${row.waiting ? "Review" : "Changes requested on"} #${row.number} ${row.title}${row.taskLinks?.find(link => link.projectId === project.id) ? ` · ${row.taskLinks.find(link => link.projectId === project.id)!.taskId}` : ""}`, key, pull: row, account: backend.pullRequests?.account ?? undefined, backendId: backend.id, backendName: backend.name, projectId: project.id, projectName: project.name, href: `${projectHref(backend.id, project.id)}?pull=${encodeURIComponent(row.url)}` });
	}
	// If another backend has the linked task, prefer that existing attention item to a bare PR.
	const coveredKeys = new Set(backends.flatMap(backend => (backend.pullRequests?.rows ?? []).filter(row => row.taskLinks?.some(link => link.covered)).map(row => `${backend.pullRequests?.account}/${row.url}`.toLowerCase())));
	return links.filter(link => !link.pull || !coveredKeys.has(link.key));
}

export function pullLaterLinks(backends: readonly { id: string; name: string; projects: readonly ProjectSummary[]; pullRequests?: PullRequestCatalogue }[]): ProjectAttentionLink[] {
	const seen = new Set<string>();
	return backends.flatMap(backend => (backend.pullRequests?.rows ?? []).flatMap(row => {
		const project = backend.projects.find(project => !project.archived && row.projectIds.includes(project.id));
		const key = `${backend.pullRequests?.account}/${row.url}`.toLowerCase();
		if (!project || !row.later || row.taskLinks?.some(link => link.covered) || seen.has(key)) return [];
		seen.add(key);
		return [{ kind: "review" as const, count: 1, label: `${row.waiting ? "Review" : "Changes requested on"} #${row.number} ${row.title}`, key, pull: row, account: backend.pullRequests?.account ?? undefined, backendId: backend.id, backendName: backend.name, projectId: project.id, projectName: project.name, href: `${projectHref(backend.id, project.id)}?pull=${encodeURIComponent(row.url)}` }];
	}));
}

export function projectLaterLinks(backends: readonly { id: string; projects: readonly ProjectSummary[] }[]) {
	return backends.flatMap(backend => backend.projects.flatMap(project => {
		const count = project.attention?.laterItems ?? 0;
		return !project.archived && count ? [{ count, name: project.name, href: `${projectHref(backend.id, project.id)}#later`, next: project.attention?.nextLaterAt }] : [];
	}));
}

export function needsYouTotal(links: readonly Pick<ProjectAttentionLink, 'count'>[]): number {
	return links.reduce((sum, link) => sum + link.count, 0);
}

export function sidebarStatus(project: ProjectSummary, row: ProjectRow): { label: string; glyph: string; urgent: boolean; working: boolean } {
	const action = projectAttentionActions(project)[0];
	const working = project.activity?.coordinator === "working" || (project.attention?.runningWorkers ?? project.activity?.runningWorkers ?? 0) > 0;
	if (action) return { label: action.label, glyph: action.kind === "question" ? "?" : action.kind === "review" ? "✓" : action.kind === "steps" ? "☷" : "!", urgent: action.kind !== "review", working };
	const running = project.attention?.runningWorkers ?? project.activity?.runningWorkers ?? 0;
	if (working) return { label: running > 0 ? `Working · ${running} worker${running === 1 ? "" : "s"}` : "Working", glyph: "◌", urgent: false, working };
	const returning = project.attention?.nextReturnAt;
	const date = returning ? new Date(returning) : undefined;
	if (date && Number.isFinite(date.getTime())) return { label: `Returns ${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`, glyph: "◷", urgent: false, working };
	if ((project.attention?.waitingTasks ?? 0) > 0) return { label: `${project.attention!.waitingTasks} waiting`, glyph: "◷", urgent: false, working };
	return { label: [row.label, row.detail].filter(Boolean).join(" · "), glyph: "·", urgent: row.tone === "warn" || row.tone === "error", working };
}

/** Which tint a project or coordinator count pill takes: failure red, review-only grey, anything else amber. */
export type AttentionNumberTone = "warn" | "calm" | "bad";

export function projectAttentionTone(project: ProjectSummary): AttentionNumberTone {
	const actions = projectAttentionActions(project);
	if (actions.some(action => action.kind === "coordinator" || action.kind === "worker" || action.kind === "thread")) return "bad";
	return actions.length > 0 && actions.every(action => action.kind === "review") ? "calm" : "warn";
}

export function coordinatorAttentionTone(thread: { status: string; attention?: { questions: number; warnings: number; steps: number; review: number; failed: number } }): AttentionNumberTone {
	const attention = thread.attention;
	if (thread.status === "failed" || (attention?.failed ?? 0) > 0) return "bad";
	const asks = (attention?.questions ?? 0) + (attention?.warnings ?? 0) + (attention?.steps ?? 0);
	return asks === 0 && (attention?.review ?? 0) > 0 ? "calm" : "warn";
}

/** How many workers run across a project's coordinators. */
export function projectRunningWorkers(project: ProjectSummary): number {
	return project.attention?.runningWorkers ?? project.activity?.runningWorkers ?? 0;
}

/** A quiet project's short age where the count sits: now, 4m, 3h, 38d. Empty when it never answered. */
export function compactAgo(iso: string | null | undefined, now: number): string {
	if (iso === null || iso === undefined) return "";
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return "";
	const seconds = Math.max(0, Math.round((now - at) / 1000));
	if (seconds < 45) return "now";
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours}h`;
	return `${Math.round(hours / 24)}d`;
}
