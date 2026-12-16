import { notificationUrl } from '@kemiri/client';
import type { AlertRow } from './alerts.js';
import { projectHref } from './backends.js';
import { backendSettingsHref } from './settings.js';

// Only link to a section that can explain the notice. Keep private alert text out of URLs.
export const settingsAlerts = {
	disk_low: ['storage', 'Low disk space. Review what takes up space before freeing any.'],
	login_prompt: ['accounts', 'Sign-in needs an answer. Check the provider prompt.'],
	deploy_problem: ['overview', 'Deployment problem. Check the latest release status.'],
	maintenance_failed: ['you', 'Memory cleanup failed. Check Automatic memory cleanup.'],
	compaction_failed: ['advanced', 'Conversation summary failed. Check the summary settings.'],
} as const;

export function settingsAlertReason(section: string, kind: string | null): string | undefined {
	if (!kind || !Object.hasOwn(settingsAlerts, kind)) return;
	const [target, reason] = settingsAlerts[kind as keyof typeof settingsAlerts];
	return target === section ? reason : undefined;
}

/** No link means the report itself opens in a dialog, not a detour through Home. */
export function alertHref({ backendId, alert }: AlertRow): string | undefined {
	const { kind, projectId, taskId, workerId, scheduleId, threadId } = alert;
	if (kind === 'model_catalog_drift' || kind === 'relay_recovery') return;
	if (kind === 'deploy_problem' && projectId !== null) {
		if (!taskId) return;
	} else if (Object.hasOwn(settingsAlerts, kind)) {
		return `${backendSettingsHref(backendId, settingsAlerts[kind as keyof typeof settingsAlerts][0])}?alert=${kind}`;
	}
	if (kind === 'usage_limit_reached' || kind === 'usage_drain_warning' || kind === 'usage_drain_paused') {
		return `/usage?computer=${encodeURIComponent(backendId)}`;
	}
	if (projectId !== null) {
		const project = projectHref(backendId, projectId);
		if (kind === 'later_back') return `${project}#later`;
		if (kind === 'board_question' && alert.questionId) return `${project}?question=${encodeURIComponent(alert.questionId)}`;
	}
	// A coordinator may own a worker or schedule without being the subject of its alert.
	const specific = !taskId && (workerId || (scheduleId && (!threadId || threadId === 'main')));
	const href = notificationUrl({ ...alert, backendKey: backendId, coordinatorId: specific ? undefined : alert.coordinatorId });
	return kind === 'task_steps' && taskId ? `${href}#task-steps` : href;
}
