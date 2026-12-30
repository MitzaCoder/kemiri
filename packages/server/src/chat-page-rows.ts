import { type Artifact, type ArtifactVersion, isHtmlArtifact } from "@kemiri/protocol";

/** One version that its chat shows, from the artifact index alone. */
export type ChatPageRow = { artifact: ArtifactVersion; title: string; id: string; version: number; latestVersion: number; pinned: boolean };

/**
 * Pages count unless a save held them back, and other files only when a save lifted them. Every retained version
 * follows its own sign, so a report lifted later does not appear at an earlier time. False on the latest version is the
 * exception: it withdraws them all, because that is how an agent takes a page back.
 */
export function chatPageRows(artifacts: readonly Artifact[]): ChatPageRow[] {
	const rows: ChatPageRow[] = [];
	for (const artifact of artifacts) {
		if (artifact.showInChat === false) continue;
		const latestVersion = artifact.version ?? 1;
		let title: string | undefined;
		for (const version of artifact.versions ?? [artifact]) {
			// Agents often leave the title out when they save the same file again.
			title = version.title?.trim() || title;
			if (!(version.showInChat ?? isHtmlArtifact(version))) continue;
			const number = version.version ?? 1;
			rows.push({ artifact: version, title: title ?? version.name, id: `${artifact.id}~${number}`, version: number, latestVersion, pinned: artifact.pinned === true });
		}
	}
	return rows.sort((left, right) => left.artifact.createdAt.localeCompare(right.artifact.createdAt) || left.id.localeCompare(right.id));
}
