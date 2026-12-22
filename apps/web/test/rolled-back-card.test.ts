import { describe, expect, test } from 'bun:test';
import { returnedMessage } from '../../../scripts/installed-supervisor.js';
import { rolledBackCardText } from '../src/lib/rolled-back-card.js';

const versions = { fromVersion: 'v0.1.0-pilot.11', toVersion: 'v0.1.0-pilot.12' };
const card = (message: string) => rolledBackCardText({ ...versions, message });

describe('the card after a release was undone', () => {
	test('shows what the supervisor says happened to the data', () => {
		for (const message of [
			returnedMessage.nothingLost(versions),
			returnedMessage.restoredBackups(versions, '/srv/sample/data/update-quarantine/attempt-1'),
			returnedMessage.keptData(versions),
			'Not enough free disk space to update to v0.1.0-pilot.12. Free some space, then update again.',
		]) expect(card(message)).toBe(message);
		expect(card(returnedMessage.restoredBackups(versions, '/sample/quarantine'))).not.toContain('data is safe');
		expect(card(returnedMessage.keptData(versions))).not.toContain('data is safe');
	});
	test('claims nothing about the data after a return by an older supervisor', () => {
		const neutral = 'v0.1.0-pilot.12 didn’t work. Kemiri returned to v0.1.0-pilot.11, the last working version.';
		expect(card('Update failed, rolled back: New release did not pass its owner-socket health check within 30 seconds')).toBe(neutral);
		expect(card('Update failed, rolled back: supervisor interrupted during restart')).toBe(neutral);
		expect(card('')).toBe(neutral);
	});
});
