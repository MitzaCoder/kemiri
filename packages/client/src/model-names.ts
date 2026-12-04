/** Drop a common first word only from a known name in a provider's multi-model catalog.
 * Android mirrors this rule; both implementations use the same protocol test vectors.
 */
export function shortenSharedModelName(name: string, providerNames: readonly string[]): string {
	const names = [...new Set(providerNames)];
	const prefix = name.split(" ", 1)[0];
	return prefix && names.length > 1 && names.includes(name) &&
		names.every((candidate) => candidate.startsWith(`${prefix} `) && candidate.slice(prefix.length + 1).trim() !== "")
		? name.slice(prefix.length + 1)
		: name;
}
