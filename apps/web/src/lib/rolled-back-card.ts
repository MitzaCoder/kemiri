import type { SelfUpdateState } from '@kemiri/protocol';

/**
 * The text of the card after a release was undone. The supervisor says what happened to the data, so its message is
 * shown as it is. Supervisors of pilot.10 and older wrote only the technical failure and never put data back, so their
 * card makes no claim about it.
 */
export function rolledBackCardText(update: Pick<SelfUpdateState, 'message' | 'fromVersion' | 'toVersion'>): string {
	if (update.message && !update.message.startsWith('Update failed, rolled back')) return update.message;
	return `${update.toVersion} didn’t work. Kemiri returned to ${update.fromVersion}, the last working version.`;
}
