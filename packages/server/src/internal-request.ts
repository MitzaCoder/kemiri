import { AsyncLocalStorage } from "node:async_hooks";

// Dynamic call sites share Models across concurrent jobs. Keep attribution out of provider options.
export const internalRequest = new AsyncLocalStorage<{ projectId?: string; conversationId?: number }>();
