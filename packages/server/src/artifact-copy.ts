import { createHash } from "node:crypto";
import { resolve } from "node:path";

/** Only the authenticated store, artifact and version identify the editable copy under the system temp root. */
export function artifactCopyFolder(dataDir: string, projectId: string, artifactId: string, version = 1): string {
	const key = createHash("sha256").update(JSON.stringify([
		resolve(dataDir), projectId, artifactId.split("~")[0], version,
	])).digest("hex");
	return `kemiri-artifact-read-${process.getuid?.() ?? "user"}-${key}`;
}
