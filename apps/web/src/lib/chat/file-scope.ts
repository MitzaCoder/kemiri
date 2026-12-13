import { getContext, setContext } from 'svelte';
import type { ChatFile } from '@kemiri/protocol';

const downloadKey = Symbol('chat-file-download');
export function provideFileDownload(download: (file: ChatFile) => Promise<void>): void { setContext(downloadKey, download); }
export function fileDownload(): ((file: ChatFile) => Promise<void>) | undefined { return getContext(downloadKey); }

export type AttachmentReader = {
	readonly backendId: string;
	read(url: string): Promise<Response>;
};

const readerKey = Symbol('chat-attachment-reader');
export function provideAttachmentRead(reader: () => AttachmentReader): void { setContext(readerKey, reader); }
export function attachmentRead(): (() => AttachmentReader) | undefined { return getContext(readerKey); }
