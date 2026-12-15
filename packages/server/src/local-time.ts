/**
 * The owner's time zone: a valid IANA zone reported by their clients, and the stable prompt text that tells every
 * agent to speak times in it. The text carries the zone's current UTC offset, so it changes only when the zone does or
 * at a daylight-saving switch, never from turn to turn.
 */

/** Whether `Intl` knows this zone. Bounded so a client cannot send an arbitrarily long string. */
export const TIMEZONE_MAX_LENGTH = 100;
export function isValidTimezone(timezone: string): boolean {
	if (typeof timezone !== "string" || timezone.length === 0 || timezone.length > TIMEZONE_MAX_LENGTH) return false;
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: timezone });
		return true;
	} catch {
		return false;
	}
}

/** `UTC+2`, `UTC+5:30`, `UTC-4` or `UTC`: how `timezone`'s clock reads `at` relative to UTC. */
export function timezoneOffsetLabel(timezone: string, at: number): string {
	const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "longOffset" }).formatToParts(new Date(at));
	const name = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT";
	if (name === "GMT" || name === "UTC") return "UTC";
	const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(name);
	if (match === null) return name.replace(/^GMT/, "UTC");
	const hours = Number(match[2]);
	const minutes = Number(match[3]);
	if (hours === 0 && minutes === 0) return "UTC";
	return `UTC${match[1]}${hours}${minutes === 0 ? "" : `:${String(minutes).padStart(2, "0")}`}`;
}

/** The `local_time` system section, or undefined for an unknown or missing zone. */
export function readerTimeInstructions(timezone: string, at: number): string | undefined {
	const zone = timezone.trim();
	if (!isValidTimezone(zone)) return undefined;
	const offset = timezoneOffsetLabel(zone, at);
	const utcOnly = offset === "UTC" && /^(Etc\/)?(UTC|GMT)$/.test(zone);
	const example = offset === "UTC" ? "" : " For example, say 14:20 rather than 12:20 UTC.";
	return `The owner's time zone is ${zone}${utcOnly ? "" : ` (${offset} right now)`}. Times in logs, ISO timestamps and the board are often UTC; convert them before giving the owner a time in chat, task reports or answers.${example} Keep stored values and tool arguments unambiguous: ISO 8601 with Z or an offset, or the zone the tool names.`;
}
