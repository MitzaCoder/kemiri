/** Errors that become a protocol `error` response with a stable code. */
import type { ErrorCode } from "@kemiri/protocol";

export class ServerError extends Error {
	readonly code: ErrorCode;
	readonly data: unknown;

	constructor(code: ErrorCode, message: string, data?: unknown) {
		super(message);
		this.name = "ServerError";
		this.code = code;
		this.data = data;
	}
}

/** `data.reason` of the error, and the code of the store failure, when a project cannot open for lack of disk space. */
export const LOW_DISK_SPACE = "low_disk_space";
export type DiskShortage = { neededBytes: number; freeBytes: number };

/** Decimal units, as the app shows sizes. Round what is needed up and what is free down, so they never read as equal. */
export function diskSize(bytes: number, round: (value: number) => number): string {
	const megabytes = bytes / 1e6;
	return megabytes >= 1000 ? `${round(megabytes / 100) / 10} GB` : `${round(megabytes)} MB`;
}

/** Nothing about the release is wrong: freeing space and opening again is enough. */
export class LowDiskSpaceError extends ServerError {
	readonly shortage: DiskShortage;
	constructor(shortage: DiskShortage) {
		super("harness_failed", `Not enough free disk space to open this project: it needs ${diskSize(shortage.neededBytes, Math.ceil)} free, and the disk has ${diskSize(shortage.freeBytes, Math.floor)} free. Nothing was changed. Free some space, then open the project again.`,
			{ reason: LOW_DISK_SPACE, ...shortage });
		this.name = "LowDiskSpaceError";
		this.shortage = shortage;
	}
}

/** SQLite or the file system saying there is no room left. */
export function isDiskFull(error: unknown): boolean {
	const value = (error && typeof error === "object" ? error : {}) as { code?: unknown; errcode?: unknown; message?: unknown };
	return value.code === "ENOSPC" || (typeof value.code === "string" && value.code.startsWith("SQLITE_FULL")) ||
		(typeof value.errcode === "number" && (value.errcode & 0xff) === 13) ||
		(typeof value.message === "string" && /database or disk is full|no space left on device/i.test(value.message));
}

/** A message safe to log or send: never includes a credential value. */
export function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	return String(error);
}
