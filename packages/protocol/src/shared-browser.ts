/**
 * The shared browser (feature `shared-browser`): one Chromium per backend with a lasting profile, one tab per agent
 * task, streamed to the app as JPEG frames over the app's own WebSocket, the way terminals are.
 *
 * Stage 1 is watching. A client lists the tabs, watches one, and the server sends frames only while the page changes.
 * The owner can Stop an agent on a tab and decide per site whether agents may open it.
 * Stage 2 is taking over: one client at a time holds a tab (`browser.takeover`), sends input as binary frames of kind 18,
 * and answers the native UI the picture does not show (dialogs, file choosers, drop-downs, pickers, sign-in prompts,
 * downloads) through small requests. While the owner drives, the agent's calls on the tab wait and nothing is captured
 * for the agent. Nothing the owner types is logged or kept.
 *
 * Binary frames use their own kind numbers. Terminals use 1 to 3, so a connection tells them apart by the first byte.
 * See "Shared browser" in docs/DESIGN.md.
 */
import { type Static, Type } from "typebox";
import { RequestIdSchema } from "./common.ts";
import { McpRoleSchema } from "./mcp.ts";

/** What a binary frame carries; the first byte of every frame. */
export const BROWSER_FRAME = {
	/** Server to client: one JPEG picture of a tab. */
	picture: 16,
	/** Client to server: the picture with this sequence number has been drawn. */
	ack: 17,
	/** Client to server: input for a tab the client holds. See `encodeBrowserInput`. A server that is not in control of the tab ignores it. */
	input: 18,
	/** Server to holder: same header as picture, with the requested token instead of seq. Not paced or acked. */
	sharp: 19,
} as const;
export type BrowserFrameKind = (typeof BROWSER_FRAME)[keyof typeof BROWSER_FRAME];

/** `kind u8 | tabId u32 | seq u32 | capturedAt f64 (ms since the epoch) | width u16 | height u16 | JPEG bytes`, big-endian. */
export const BROWSER_PICTURE_HEADER_BYTES = 21;
/** `kind u8 | tabId u32 | seq u32`. */
export const BROWSER_ACK_BYTES = 9;
/** Pictures in flight before the server waits for an ack. One per round trip caps scrolling at about 8 pictures a second on a 100 ms link; three fill it. */
export const BROWSER_PICTURE_WINDOW = 3;
/** Bytes in flight before the server waits, so three large pictures cannot swamp a slow link. At least one picture is always allowed. */
export const BROWSER_WINDOW_BYTES = 512 * 1024;

export type BrowserPicture = { tabId: number; seq: number; capturedAt: number; width: number; height: number; jpeg: Uint8Array };

export function encodeBrowserPicture(picture: BrowserPicture): Uint8Array {
	const frame = new Uint8Array(BROWSER_PICTURE_HEADER_BYTES + picture.jpeg.length);
	const view = new DataView(frame.buffer);
	view.setUint8(0, BROWSER_FRAME.picture);
	view.setUint32(1, picture.tabId);
	view.setUint32(5, picture.seq);
	view.setFloat64(9, picture.capturedAt);
	view.setUint16(17, Math.min(picture.width, 0xffff));
	view.setUint16(19, Math.min(picture.height, 0xffff));
	frame.set(picture.jpeg, BROWSER_PICTURE_HEADER_BYTES);
	return frame;
}

/** Read a picture frame; undefined when it is too short or not a picture. */
export function decodeBrowserPicture(data: Uint8Array): BrowserPicture | undefined {
	if (data.length <= BROWSER_PICTURE_HEADER_BYTES || data[0] !== BROWSER_FRAME.picture) return undefined;
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	return {
		tabId: view.getUint32(1),
		seq: view.getUint32(5),
		capturedAt: view.getFloat64(9),
		width: view.getUint16(17),
		height: view.getUint16(19),
		jpeg: data.subarray(BROWSER_PICTURE_HEADER_BYTES),
	};
}

export function encodeBrowserAck(tabId: number, seq: number): Uint8Array {
	const frame = new Uint8Array(BROWSER_ACK_BYTES);
	const view = new DataView(frame.buffer);
	view.setUint8(0, BROWSER_FRAME.ack);
	view.setUint32(1, tabId);
	view.setUint32(5, seq >>> 0);
	return frame;
}

/** Read an ack frame; undefined when it is not one. */
export function decodeBrowserAck(data: Uint8Array): { tabId: number; seq: number } | undefined {
	if (data.length !== BROWSER_ACK_BYTES || data[0] !== BROWSER_FRAME.ack) return undefined;
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	return { tabId: view.getUint32(1), seq: view.getUint32(5) };
}

/** Whether a binary frame belongs to the shared browser rather than to a terminal. */
export function isBrowserFrame(data: Uint8Array): boolean {
	return data.length > 0 && (data[0] === BROWSER_FRAME.picture || data[0] === BROWSER_FRAME.ack || data[0] === BROWSER_FRAME.input || data[0] === BROWSER_FRAME.sharp);
}

// --- input frames --------------------------------------------------------------------------------------------------

/** Modifier bits, as the DevTools protocol numbers them: Alt 1, Ctrl 2, Meta 4, Shift 8. */
export const BROWSER_MODIFIER = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;
/** What a frame with a key may ask the page to do besides the key itself (shortcuts the page needs a command for). */
export const BROWSER_KEY_COMMANDS = ["", "selectAll", "cut", "copy", "undo", "redo"] as const;
export type BrowserKeyCommand = (typeof BROWSER_KEY_COMMANDS)[number];
/** The longest text one frame carries (a paste). Longer text is sent as several frames. */
export const BROWSER_INPUT_TEXT_BYTES = 32 * 1024;

export type BrowserInputEvent =
	| { type: "mouse"; action: "move" | "down" | "up"; button: 0 | 1 | 2 | 3; buttons: number; modifiers: number; clickCount: number; x: number; y: number }
	| { type: "wheel"; modifiers: number; x: number; y: number; deltaX: number; deltaY: number }
	| { type: "key"; action: "down" | "up"; modifiers: number; command?: BrowserKeyCommand; keyCode: number; key: string; code: string; text: string }
	| { type: "text"; text: string }
	| { type: "composition"; start: number; end: number; text: string };

const INPUT_TYPE = { mouse: 1, wheel: 2, key: 3, text: 4, composition: 5 } as const;
const MOUSE_ACTIONS = ["move", "down", "up"] as const;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** `kind u8 | tabId u32 | type u8 | body`, big-endian; see the cases for each type's body. Nothing here is ever logged. */
export function encodeBrowserInput(tabId: number, event: BrowserInputEvent): Uint8Array {
	const head = (type: number, bodyBytes: number) => {
		const frame = new Uint8Array(6 + bodyBytes);
		const view = new DataView(frame.buffer);
		view.setUint8(0, BROWSER_FRAME.input);
		view.setUint32(1, tabId);
		view.setUint8(5, type);
		return { frame, view };
	};
	switch (event.type) {
		case "mouse": {
			// action u8 | button u8 | buttons u8 | modifiers u8 | clickCount u8 | x f32 | y f32
			const { frame, view } = head(INPUT_TYPE.mouse, 13);
			view.setUint8(6, MOUSE_ACTIONS.indexOf(event.action));
			view.setUint8(7, event.button); view.setUint8(8, event.buttons & 0xff); view.setUint8(9, event.modifiers & 0xff);
			view.setUint8(10, Math.min(event.clickCount, 255)); view.setFloat32(11, event.x); view.setFloat32(15, event.y);
			return frame;
		}
		case "wheel": {
			// modifiers u8 | x f32 | y f32 | deltaX f32 | deltaY f32
			const { frame, view } = head(INPUT_TYPE.wheel, 17);
			view.setUint8(6, event.modifiers & 0xff); view.setFloat32(7, event.x); view.setFloat32(11, event.y);
			view.setFloat32(15, event.deltaX); view.setFloat32(19, event.deltaY);
			return frame;
		}
		case "key": {
			// action u8 (0 down, 1 up) | modifiers u8 | command u8 | keyCode u16 | keyLength u8 | codeLength u8 | key | code | text (the rest)
			const key = encoder.encode(event.key).subarray(0, 40);
			const code = encoder.encode(event.code).subarray(0, 40);
			const text = encoder.encode(event.text).subarray(0, 16);
			const { frame, view } = head(INPUT_TYPE.key, 7 + key.length + code.length + text.length);
			view.setUint8(6, event.action === "down" ? 0 : 1); view.setUint8(7, event.modifiers & 0xff);
			view.setUint8(8, Math.max(0, BROWSER_KEY_COMMANDS.indexOf(event.command ?? ""))); view.setUint16(9, event.keyCode & 0xffff);
			view.setUint8(11, key.length); view.setUint8(12, code.length);
			frame.set(key, 13); frame.set(code, 13 + key.length); frame.set(text, 13 + key.length + code.length);
			return frame;
		}
		case "text": {
			const text = encoder.encode(event.text).subarray(0, BROWSER_INPUT_TEXT_BYTES);
			const { frame } = head(INPUT_TYPE.text, text.length);
			frame.set(text, 6);
			return frame;
		}
		case "composition": {
			// selectionStart u16 | selectionEnd u16 | text
			const text = encoder.encode(event.text).subarray(0, 1024);
			const { frame, view } = head(INPUT_TYPE.composition, 4 + text.length);
			view.setUint16(6, event.start & 0xffff); view.setUint16(8, event.end & 0xffff);
			frame.set(text, 10);
			return frame;
		}
	}
}

/** Read an input frame; undefined when it is too short or malformed. */
export function decodeBrowserInput(data: Uint8Array): { tabId: number; event: BrowserInputEvent } | undefined {
	if (data.length < 6 || data[0] !== BROWSER_FRAME.input) return undefined;
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	const tabId = view.getUint32(1);
	const type = view.getUint8(5);
	const finite = (...values: number[]) => values.every(Number.isFinite);
	if (type === INPUT_TYPE.mouse && data.length === 19) {
		const action = MOUSE_ACTIONS[view.getUint8(6)];
		const button = view.getUint8(7);
		const x = view.getFloat32(11), y = view.getFloat32(15);
		if (!action || button > 3 || !finite(x, y)) return undefined;
		return { tabId, event: { type: "mouse", action, button: button as 0 | 1 | 2 | 3, buttons: view.getUint8(8), modifiers: view.getUint8(9), clickCount: view.getUint8(10), x, y } };
	}
	if (type === INPUT_TYPE.wheel && data.length === 23) {
		const x = view.getFloat32(7), y = view.getFloat32(11), deltaX = view.getFloat32(15), deltaY = view.getFloat32(19);
		if (!finite(x, y, deltaX, deltaY)) return undefined;
		return { tabId, event: { type: "wheel", modifiers: view.getUint8(6), x, y, deltaX, deltaY } };
	}
	if (type === INPUT_TYPE.key && data.length >= 13) {
		const keyLength = view.getUint8(11), codeLength = view.getUint8(12);
		if (view.getUint8(6) > 1 || keyLength > 40 || codeLength > 40 || 13 + keyLength + codeLength > data.length || data.length > 29 + keyLength + codeLength) return undefined;
		const key = decoder.decode(data.subarray(13, 13 + keyLength));
		const code = decoder.decode(data.subarray(13 + keyLength, 13 + keyLength + codeLength));
		const text = decoder.decode(data.subarray(13 + keyLength + codeLength));
		const command = BROWSER_KEY_COMMANDS[view.getUint8(8)];
		if (command === undefined) return undefined;
		return { tabId, event: { type: "key", action: view.getUint8(6) === 0 ? "down" : "up", modifiers: view.getUint8(7), ...(command ? { command } : {}), keyCode: view.getUint16(9), key, code, text } };
	}
	if (type === INPUT_TYPE.text) return { tabId, event: { type: "text", text: decoder.decode(data.subarray(6, 6 + BROWSER_INPUT_TEXT_BYTES)) } };
	if (type === INPUT_TYPE.composition && data.length >= 10 && data.length <= 1034) return { tabId, event: { type: "composition", start: view.getUint16(6), end: view.getUint16(8), text: decoder.decode(data.subarray(10)) } };
	return undefined;
}

// --- shapes ------------------------------------------------------------------------------------------------------

const TabIdSchema = Type.Integer({ minimum: 1, maximum: 0xffff_ffff, description: "The browser host's own tab number. It stays the same when Chromium restarts." });

export const BrowserSiteRuleSchema = Type.Union([Type.Literal("never"), Type.Literal("ask"), Type.Literal("always")], {
	description: "Never: no agent may open the site. Ask first: the owner decides each time. Always: agents may open it.",
});
export type BrowserSiteRule = Static<typeof BrowserSiteRuleSchema>;

export const BrowserSiteSchema = Type.Object({
	host: Type.String({ description: "A host name such as `example.com`. A rule covers the host and every subdomain of it." }),
	rule: BrowserSiteRuleSchema,
	updatedAt: Type.String(),
});
export type BrowserSite = Static<typeof BrowserSiteSchema>;

/** Who is driving a tab. `owner`: a person holds it and the agent's calls wait. `host` is the private sign-in window of stage 4. */
export const BrowserDriverSchema = Type.Union([
	Type.Literal("agent"),
	Type.Literal("idle"),
	Type.Literal("waiting"),
	Type.Literal("stopped"),
	Type.Literal("owner"),
	Type.Literal("host"),
]);
export type BrowserDriver = Static<typeof BrowserDriverSchema>;

export const BrowserStepSchema = Type.Object({
	text: Type.String({ description: "What the agent did, in plain words, such as `Clicked Download PDF`." }),
	state: Type.Union([Type.Literal("done"), Type.Literal("now"), Type.Literal("waiting")]),
	at: Type.String(),
});
export type BrowserStep = Static<typeof BrowserStepSchema>;

export const BrowserAskSchema = Type.Object({
	questionId: Type.String({ description: "The board question that asks the owner. Answer it as any other question." }),
	host: Type.String(),
	options: Type.Array(Type.String()),
});
export type BrowserAsk = Static<typeof BrowserAskSchema>;

/**
 * Native page UI the picture does not show, drawn by the client instead (a "stand-in"). Only the client that holds the tab
 * answers it. Text in here is the page's own words: draw it as text, never as markup.
 */
export const BrowserStandInSchema = Type.Union([
	Type.Object({
		kind: Type.Literal("dialog"), origin: Type.Optional(Type.String()), id: Type.Integer(),
		dialogType: Type.Union([Type.Literal("alert"), Type.Literal("confirm"), Type.Literal("prompt"), Type.Literal("beforeunload")]),
		message: Type.String(), defaultPrompt: Type.Optional(Type.String()),
	}),
	Type.Object({ kind: Type.Literal("file"), origin: Type.Optional(Type.String()), id: Type.Integer(), multiple: Type.Boolean() }),
	Type.Object({
		kind: Type.Literal("select"), origin: Type.Optional(Type.String()), id: Type.Integer(), label: Type.Optional(Type.String()), selected: Type.String(),
		options: Type.Array(Type.Object({ value: Type.String(), label: Type.String(), disabled: Type.Optional(Type.Boolean()), group: Type.Optional(Type.String()) })),
	}),
	Type.Object({
		kind: Type.Literal("picker"), origin: Type.Optional(Type.String()), id: Type.Integer(),
		input: Type.Union([Type.Literal("date"), Type.Literal("time"), Type.Literal("datetime-local"), Type.Literal("month"), Type.Literal("week"), Type.Literal("color")]),
		value: Type.String(), label: Type.Optional(Type.String()), min: Type.Optional(Type.String()), max: Type.Optional(Type.String()), step: Type.Optional(Type.String()),
	}),
	Type.Object({ kind: Type.Literal("datalist"), origin: Type.Optional(Type.String()), id: Type.Integer(), options: Type.Array(Type.Object({ value: Type.String(), label: Type.Optional(Type.String()) })) }),
	Type.Object({
		kind: Type.Literal("auth"), id: Type.Integer(), origin: Type.String(), realm: Type.Optional(Type.String()),
		proxy: Type.Boolean({ description: "The prompt comes from a proxy, not from the site." }),
	}),
], { description: "What the page is waiting on that the owner must answer." });
export type BrowserStandIn = Static<typeof BrowserStandInSchema>;

export const BrowserDownloadSchema = Type.Object({
	id: Type.String(), name: Type.String(), state: Type.Union([Type.Literal("downloading"), Type.Literal("ready"), Type.Literal("failed")]),
	reason: Type.Optional(Type.Union([Type.Literal("tooLarge"), Type.Literal("failed")])), received: Type.Integer(), total: Type.Optional(Type.Integer()),
});
export type BrowserDownload = Static<typeof BrowserDownloadSchema>;

export const BrowserControlSchema = Type.Object({
	holder: Type.String({ description: "The client that holds the tab. A client compares it with the holder it sent." }),
	label: Type.String({ description: "That client in words, such as `this browser` or `the laptop`." }),
	since: Type.String(),
});
export type BrowserControl = Static<typeof BrowserControlSchema>;

const PageIdentity = { pageId: TabIdSchema, revision: TabIdSchema };
export const BrowserPageSchema = Type.Object({
	...PageIdentity, origin: Type.String(), security: Type.Union([Type.Literal("secure"), Type.Literal("insecure"), Type.Literal("unknown")]),
	canBack: Type.Boolean(), canForward: Type.Boolean(), load: Type.Union([Type.Literal("blank"), Type.Literal("loading"), Type.Literal("ready"), Type.Literal("failed")]),
	pendingHost: Type.Optional(Type.String()), error: Type.Optional(Type.String()),
});
export type BrowserPage = Static<typeof BrowserPageSchema>;

export const BrowserTabSchema = Type.Object({
	tabId: TabIdSchema,
	projectId: Type.String(),
	taskId: Type.Optional(Type.String({ description: "The board task this tab belongs to, when the agent has one." })),
	label: Type.String({ description: "Who it is for: the task title, or the agent's name." }),
	url: Type.String(),
	host: Type.String({ description: "The page's host, empty for a blank page." }),
	title: Type.String(),
	driver: BrowserDriverSchema,
	stopped: Type.Optional(Type.Boolean()), rootPageId: Type.Optional(TabIdSchema), page: Type.Optional(BrowserPageSchema),
	children: Type.Optional(Type.Array(Type.Object({ pageId: TabIdSchema, origin: Type.String(), kind: Type.Union([Type.Literal("tab"), Type.Literal("window")]) }))),
	obstacle: Type.Optional(Type.Object({ host: Type.String(), kind: Type.Union([Type.Literal("verification"), Type.Literal("never"), Type.Literal("rateLimit"), Type.Literal("refused")]) })),
	steps: Type.Array(BrowserStepSchema, { description: "The last few steps, oldest first." }),
	ask: Type.Optional(BrowserAskSchema),
	loaded: Type.Boolean({ description: "The tab is open in Chromium now. False for a tab remembered across a Chromium restart until it is reopened." }),
	control: Type.Optional(BrowserControlSchema),
	signIn: Type.Optional(Type.Object({ origin: Type.String(), token: Type.String(), phase: Type.Union([
		Type.Literal("approve"), Type.Literal("private"), Type.Literal("code"), Type.Literal("manual"), Type.Literal("remember"),
	]) })),
	held: Type.Optional(Type.Boolean({ description: "An agent call is waiting for the owner to hand the tab back." })),
	standIn: Type.Optional(BrowserStandInSchema),
	downloads: Type.Optional(Type.Array(BrowserDownloadSchema)),
	popup: Type.Optional(Type.Object({ host: Type.String(), title: Type.String() }, { description: "A window the page opened while the owner drives. The picture and the input follow it until it closes." })),
	createdAt: Type.String(),
	updatedAt: Type.String(),
});
export type BrowserTab = Static<typeof BrowserTabSchema>;

export const BrowserProjectSettingSchema = Type.Object({
	projectId: Type.String(),
	enabled: Type.Boolean(),
	roles: Type.Array(McpRoleSchema, { description: "Which agents in the project get the browser tools. Coordinator, workers and background jobs." }),
});
export type BrowserProjectSetting = Static<typeof BrowserProjectSettingSchema>;

export const BrowserScreenSchema = Type.Union([
	Type.Literal("compact"), Type.Literal("laptop"), Type.Literal("large-laptop"), Type.Literal("macbook"), Type.Literal("full-hd"),
]);
export type BrowserScreen = Static<typeof BrowserScreenSchema>;
export const BROWSER_SCREENS = {
	compact: { label: "Compact", width: 1024, height: 768 },
	laptop: { label: "Laptop", width: 1366, height: 768 },
	"large-laptop": { label: "Large laptop", width: 1536, height: 864 },
	macbook: { label: "MacBook", width: 1440, height: 900 },
	"full-hd": { label: "Full HD", width: 1920, height: 1080 },
} satisfies Record<BrowserScreen, { label: string; width: number; height: number }>;

export const BrowserStatusSchema = Type.Object({
	enabled: Type.Boolean({ description: "The owner turned the shared browser on for this backend. Off by default." }),
	available: Type.Boolean({ description: "Chromium and the agent-browser tool can run here." }),
	reason: Type.Optional(Type.String({ description: "Why not, in a sentence for the owner." })),
	running: Type.Boolean({ description: "Chromium is running now." }),
	screen: Type.Optional(BrowserScreenSchema),
	headed: Type.Optional(Type.Boolean({ description: "Uses a hidden display, or will on next launch if not running." })),
	chromium: Type.Optional(Type.String({ description: "Chromium's version." })),
	graphics: Type.Optional(Type.Object({
		card: Type.Optional(Type.String({ description: "PCI address of the graphics card that draws 3D. Absent means the processor." })),
		name: Type.Optional(Type.String()),
		problem: Type.Optional(Type.String({ description: "Why the card the owner chose is not used, in a sentence for the owner." })),
	}, { description: "What the running browser draws 3D on. Absent when the backend does not choose it (macOS)." })),
	projects: Type.Array(BrowserProjectSettingSchema),
	tabs: Type.Array(BrowserTabSchema),
	sites: Type.Array(BrowserSiteSchema),
	capabilities: Type.Object({
		navigation: Type.Optional(Type.Boolean()), phone: Type.Optional(Type.Boolean()),
		input: Type.Boolean({ description: "A client may take a tab over and send it input." }),
	}),
	limits: Type.Object({
		pictureWindow: Type.Integer(),
		windowBytes: Type.Integer(),
	}),
});
export type BrowserStatus = Static<typeof BrowserStatusSchema>;

// --- requests ----------------------------------------------------------------------------------------------------

/** The shared browser's state. With `subscribe`, the server pushes `browser.changed` when it changes. */
export const BrowserStatusRequestSchema = Type.Object({
	type: Type.Literal("browser.status"),
	id: RequestIdSchema,
	subscribe: Type.Optional(Type.Boolean()),
});
export type BrowserStatusRequest = Static<typeof BrowserStatusRequestSchema>;

/** Set the backend screen, turn the browser on or off, or choose which agents of one project get its tools. */
export const BrowserSettingsSetRequestSchema = Type.Object({
	type: Type.Literal("browser.settings.set"),
	id: RequestIdSchema,
	enabled: Type.Optional(Type.Boolean()),
	screen: Type.Optional(BrowserScreenSchema),
	project: Type.Optional(BrowserProjectSettingSchema),
});
export type BrowserSettingsSetRequest = Static<typeof BrowserSettingsSetRequestSchema>;

/**
 * Start watching a tab. Pictures arrive as binary frames from the moment the response is sent, starting with the last
 * one the server kept. Watching never changes the page. Taking a tab over is a separate request (`browser.takeover`).
 */
export const BrowserWatchRequestSchema = Type.Object({
	type: Type.Literal("browser.watch"),
	id: RequestIdSchema,
	tabId: TabIdSchema,
	maxWidth: Type.Optional(Type.Integer({ minimum: 160, maximum: 3840, description: "The widest picture the viewer will show." })),
});
export type BrowserWatchRequest = Static<typeof BrowserWatchRequestSchema>;

export const BrowserUnwatchRequestSchema = Type.Object({ type: Type.Literal("browser.unwatch"), id: RequestIdSchema, tabId: TabIdSchema });
export type BrowserUnwatchRequest = Static<typeof BrowserUnwatchRequestSchema>;

/** Stop the agent on a tab: its next browser tool call fails and says the owner stopped it. `resume` lets it carry on. */
export const BrowserStopRequestSchema = Type.Object({
	type: Type.Literal("browser.stop"),
	id: RequestIdSchema,
	tabId: TabIdSchema,
	resume: Type.Optional(Type.Boolean()),
});
export type BrowserStopRequest = Static<typeof BrowserStopRequestSchema>;

/** Close a tab and forget it. */
export const BrowserCloseRequestSchema = Type.Object({ type: Type.Literal("browser.close"), id: RequestIdSchema, tabId: TabIdSchema });
export type BrowserCloseRequest = Static<typeof BrowserCloseRequestSchema>;

/** Set the rule for a site, or remove it (back to Ask first). */
export const BrowserSiteSetRequestSchema = Type.Object({
	type: Type.Literal("browser.site.set"),
	id: RequestIdSchema,
	host: Type.String({ minLength: 1, maxLength: 253 }),
	rule: Type.Union([BrowserSiteRuleSchema, Type.Null()], { description: "Null removes the rule." }),
});
export type BrowserSiteSetRequest = Static<typeof BrowserSiteSetRequestSchema>;

const HolderSchema = Type.String({ minLength: 1, maxLength: 64, description: "Names the client that holds the tab. It stays the same when the socket reconnects, so a dropped connection can take its tab back." });

/**
 * Take a tab over: this client holds it, the agent's calls on it wait, and nothing is captured for the agent. One client holds
 * a tab at a time. When another client holds it the answer is `granted: false` with the tab; ask again with `steal` to take it.
 * A client that lost its socket asks again with the same `holder` and gets the tab back if nobody else took it.
 */
export const BrowserTakeoverRequestSchema = Type.Object({
	type: Type.Literal("browser.takeover"), id: RequestIdSchema, tabId: TabIdSchema, holder: HolderSchema,
	label: Type.String({ minLength: 1, maxLength: 40 }), steal: Type.Optional(Type.Boolean()),
});
export type BrowserTakeoverRequest = Static<typeof BrowserTakeoverRequestSchema>;

/** Give the tab back to the agent. The agent's waiting call carries on with a note that the page changed. */
export const BrowserHandbackRequestSchema = Type.Object({ type: Type.Literal("browser.handback"), id: RequestIdSchema, tabId: TabIdSchema, holder: HolderSchema });
export type BrowserHandbackRequest = Static<typeof BrowserHandbackRequestSchema>;

const LayoutSchema = Type.Union([Type.Literal("phone"), Type.Literal("desktop")]);
const PhoneFields = { id: RequestIdSchema, tabId: TabIdSchema, holder: HolderSchema };
/** With no layout, apply the saved choice (default phone). Dimensions are in device-independent pixels. */
export const BrowserLayoutRequestSchema = Type.Object({
	type: Type.Literal("browser.layout"), ...PhoneFields, host: Type.String({ maxLength: 253 }),
	width: Type.Integer({ minimum: 160, maximum: 4096 }), height: Type.Integer({ minimum: 160, maximum: 4096 }),
	fit: Type.Optional(Type.Boolean()), layout: Type.Optional(LayoutSchema),
});
export type BrowserLayoutRequest = Static<typeof BrowserLayoutRequestSchema>;
export const BrowserLayoutResponseSchema = Type.Object({
	type: Type.Literal("browser.layout"), id: RequestIdSchema, layout: LayoutSchema, suggestDesktop: Type.Boolean(),
});
/** Region in CSS pixels relative to the visible viewport. */
export const BrowserSharpRequestSchema = Type.Object({
	type: Type.Literal("browser.sharp"), ...PhoneFields, token: Type.Integer({ minimum: 1, maximum: 0x7fff_ffff }),
	x: Type.Integer({ minimum: 0 }), y: Type.Integer({ minimum: 0 }), width: Type.Integer({ minimum: 1 }), height: Type.Integer({ minimum: 1 }),
	scale: Type.Number({ minimum: 1, maximum: 8 }),
});
export type BrowserSharpRequest = Static<typeof BrowserSharpRequestSchema>;
export const BrowserSharpResponseSchema = Type.Object({ type: Type.Literal("browser.sharp"), id: RequestIdSchema });

const StandInFieldsSchema = { tabId: TabIdSchema, holder: HolderSchema, standIn: Type.Integer({ description: "The `id` of the stand-in being answered." }) };

/** Answer a page's alert, confirm, prompt or leave-this-page question. Answered outside the input queue: input waits while a dialog is open. */
export const BrowserDialogAnswerRequestSchema = Type.Object({
	type: Type.Literal("browser.dialog"), id: RequestIdSchema, ...StandInFieldsSchema, accept: Type.Boolean(), text: Type.Optional(Type.String({ maxLength: 10_000 })),
});
export type BrowserDialogAnswerRequest = Static<typeof BrowserDialogAnswerRequestSchema>;

/** Answer a drop-down, a date, time or colour picker, or a suggestion list. `cancel` closes it without a choice. */
export const BrowserStandInAnswerRequestSchema = Type.Object({
	type: Type.Literal("browser.standin"), id: RequestIdSchema, ...StandInFieldsSchema, value: Type.Optional(Type.String({ maxLength: 4000 })), cancel: Type.Optional(Type.Boolean()),
});
export type BrowserStandInAnswerRequest = Static<typeof BrowserStandInAnswerRequestSchema>;

/** Answer a sign-in prompt of the site's own (HTTP authentication). The credentials go to the page's request and nowhere else. */
export const BrowserAuthAnswerRequestSchema = Type.Object({
	type: Type.Literal("browser.auth"), id: RequestIdSchema, ...StandInFieldsSchema,
	username: Type.Optional(Type.String({ maxLength: 1000 })), password: Type.Optional(Type.String({ maxLength: 1000 })), cancel: Type.Optional(Type.Boolean()),
});
export type BrowserAuthAnswerRequest = Static<typeof BrowserAuthAnswerRequestSchema>;

/** Hand the page's file chooser files from this client. Each file is base64; together they may be at most `BROWSER_FILE_BYTES`. */
export const BROWSER_FILE_BYTES = 16 * 1024 * 1024;
export const BrowserUploadRequestSchema = Type.Object({
	type: Type.Literal("browser.upload"), id: RequestIdSchema, ...StandInFieldsSchema,
	files: Type.Optional(Type.Array(Type.Object({ name: Type.String({ minLength: 1, maxLength: 255 }), data: Type.String() }), { maxItems: 20 })), cancel: Type.Optional(Type.Boolean()),
});
export type BrowserUploadRequest = Static<typeof BrowserUploadRequestSchema>;

/** Close the window the page opened; the tab's own page is in front again. */
export const BrowserPopupCloseRequestSchema = Type.Object({ type: Type.Literal("browser.popup.close"), id: RequestIdSchema, tabId: TabIdSchema, holder: HolderSchema });
export type BrowserPopupCloseRequest = Static<typeof BrowserPopupCloseRequestSchema>;

/** Bring a file the page downloaded to this client, or drop it. At most `BROWSER_FILE_BYTES`. */
export const BrowserDownloadRequestSchema = Type.Object({
	type: Type.Literal("browser.download"), id: RequestIdSchema, tabId: TabIdSchema, holder: HolderSchema, downloadId: Type.String({ minLength: 1, maxLength: 80 }), discard: Type.Optional(Type.Boolean()),
});
export type BrowserDownloadRequest = Static<typeof BrowserDownloadRequestSchema>;

/** The sites the browser holds sign-ins for: names and counts only, never the cookies. */
const SignInRuleSchema = Type.Union([Type.Literal("manual"), Type.Literal("ask"), Type.Literal("auto")]);
export const BrowserSignedInRequestSchema = Type.Object({
	type: Type.Literal("browser.signedin"), id: RequestIdSchema,
	change: Type.Optional(Type.Object({
		action: Type.Union([Type.Literal("save"), Type.Literal("forget"), Type.Literal("rule"), Type.Literal("approve"), Type.Literal("code"), Type.Literal("cancel"), Type.Literal("remember")]),
		origin: Type.String(), rule: Type.Optional(SignInRuleSchema), token: Type.Optional(Type.String()),
		username: Type.Optional(Type.String()), password: Type.Optional(Type.String()), authenticator: Type.Optional(Type.String()), code: Type.Optional(Type.String()),
	})),
});
export type BrowserSignedInRequest = Static<typeof BrowserSignedInRequestSchema>;

/** Sign out and clear a site: its cookies and the storage of its pages, in the lasting profile. */
export const BrowserSiteClearRequestSchema = Type.Object({ type: Type.Literal("browser.site.clear"), id: RequestIdSchema, host: Type.String({ minLength: 1, maxLength: 253 }) });
export type BrowserSiteClearRequest = Static<typeof BrowserSiteClearRequestSchema>;

// --- responses ---------------------------------------------------------------------------------------------------

export const BrowserStatusResponseSchema = Type.Object({ type: Type.Literal("browser.status"), id: RequestIdSchema, status: BrowserStatusSchema });
export const BrowserSettingsSetResponseSchema = Type.Object({ type: Type.Literal("browser.settings.set"), id: RequestIdSchema, status: BrowserStatusSchema });
export const BrowserWatchResponseSchema = Type.Object({
	type: Type.Literal("browser.watch"),
	id: RequestIdSchema,
	tabId: TabIdSchema,
	width: Type.Integer({ description: "The page's size in pixels; the pictures are scaled to fit the viewer." }),
	height: Type.Integer(),
});
export const BrowserUnwatchResponseSchema = Type.Object({ type: Type.Literal("browser.unwatch"), id: RequestIdSchema, tabId: TabIdSchema });
export const BrowserStopResponseSchema = Type.Object({ type: Type.Literal("browser.stop"), id: RequestIdSchema, tab: BrowserTabSchema });
export const BrowserCloseResponseSchema = Type.Object({ type: Type.Literal("browser.close"), id: RequestIdSchema, tabId: TabIdSchema });
export const BrowserSiteSetResponseSchema = Type.Object({ type: Type.Literal("browser.site.set"), id: RequestIdSchema, sites: Type.Array(BrowserSiteSchema) });
export const BrowserTakeoverResponseSchema = Type.Object({ type: Type.Literal("browser.takeover"), id: RequestIdSchema, granted: Type.Boolean(), tab: BrowserTabSchema });
export const BrowserHandbackResponseSchema = Type.Object({ type: Type.Literal("browser.handback"), id: RequestIdSchema, tab: BrowserTabSchema });
export const BrowserPopupCloseResponseSchema = Type.Object({ type: Type.Literal("browser.popup.close"), id: RequestIdSchema });
export const BrowserDialogAnswerResponseSchema = Type.Object({ type: Type.Literal("browser.dialog"), id: RequestIdSchema });
export const BrowserStandInAnswerResponseSchema = Type.Object({ type: Type.Literal("browser.standin"), id: RequestIdSchema });
export const BrowserAuthAnswerResponseSchema = Type.Object({ type: Type.Literal("browser.auth"), id: RequestIdSchema });
export const BrowserUploadResponseSchema = Type.Object({ type: Type.Literal("browser.upload"), id: RequestIdSchema });
export const BrowserDownloadResponseSchema = Type.Object({ type: Type.Literal("browser.download"), id: RequestIdSchema, name: Type.String(), size: Type.Integer(), data: Type.Optional(Type.String({ description: "The file, base64. Absent when the request discarded it." })) });
export const BrowserSignedInResponseSchema = Type.Object({
	type: Type.Literal("browser.signedin"), id: RequestIdSchema,
	running: Type.Boolean({ description: "False when the browser is not running; its sign-ins are in the profile and show here once it runs." }),
	sites: Type.Array(Type.Object({ host: Type.String(), cookies: Type.Integer() })),
	saved: Type.Array(Type.Object({ origin: Type.String(), rule: SignInRuleSchema, authenticator: Type.Boolean(),
		history: Type.Array(Type.Object({ at: Type.String(), taskId: Type.Optional(Type.String()), completed: Type.Boolean() })),
	})),
});
export const BrowserSiteClearResponseSchema = Type.Object({ type: Type.Literal("browser.site.clear"), id: RequestIdSchema, host: Type.String(), cookies: Type.Integer(), origins: Type.Integer() });

// --- events ------------------------------------------------------------------------------------------------------

/** The state changed. Pushed to a connection that asked for `subscribe`; steps are coalesced to a few a second. */
export const BrowserChangedEventSchema = Type.Object({ type: Type.Literal("browser.changed"), status: BrowserStatusSchema });
export type BrowserChangedEvent = Static<typeof BrowserChangedEventSchema>;

/** A watched tab will send no more pictures: it was closed, or Chromium restarted and the client should watch again. */
export const BrowserWatchEndedEventSchema = Type.Object({
	type: Type.Literal("browser.watch.ended"),
	tabId: TabIdSchema,
	reason: Type.Union([Type.Literal("closed"), Type.Literal("restarted"), Type.Literal("disabled")]),
});
export type BrowserWatchEndedEvent = Static<typeof BrowserWatchEndedEventSchema>;

export const BrowserNavigateRequestSchema = Type.Object({
	type: Type.Literal("browser.navigate"), ...PhoneFields, ...PageIdentity,
	action: Type.Union([Type.Literal("go"), Type.Literal("back"), Type.Literal("forward"), Type.Literal("reload"), Type.Literal("cancel"), Type.Literal("new"), Type.Literal("select"), Type.Literal("close")]), url: Type.Optional(Type.String({ maxLength: 32768 })), targetPageId: Type.Optional(TabIdSchema),
});
export type BrowserNavigateRequest = Static<typeof BrowserNavigateRequestSchema>;
export const BrowserNavigateResponseSchema = Type.Object({ type: Type.Literal("browser.navigate"), id: RequestIdSchema, ...PageIdentity });

export const BrowserContextRequestSchema = Type.Object({
	type: Type.Literal("browser.context"), ...PhoneFields, ...PageIdentity,
	action: Type.Union([Type.Literal("menu"), Type.Literal("copy"), Type.Literal("copyLink"), Type.Literal("openLink")]), x: Type.Optional(Type.Number()), y: Type.Optional(Type.Number()),
});
export type BrowserContextRequest = Static<typeof BrowserContextRequestSchema>;
export const BrowserContextResponseSchema = Type.Object({
	type: Type.Literal("browser.context"), id: RequestIdSchema, handled: Type.Boolean(), selection: Type.Boolean(),
	link: Type.Boolean(), editable: Type.Boolean(), text: Type.Optional(Type.String()),
});

export const BrowserPageEventSchema = Type.Object({
	type: Type.Literal("browser.page"), tabId: TabIdSchema, ...PageIdentity, url: Type.String(),
	focus: Type.Union([Type.Literal("none"), Type.Literal("text"), Type.Literal("email"), Type.Literal("tel"), Type.Literal("url"), Type.Literal("number"), Type.Literal("search"), Type.Literal("password")]), sensitive: Type.Boolean(),
});
export type BrowserPageEvent = Static<typeof BrowserPageEventSchema>;
export const BrowserWatchStateEventSchema = Type.Object({
	type: Type.Literal("browser.watch.state"), tabId: TabIdSchema, ...PageIdentity, firstSeq: TabIdSchema,
	state: Type.Union([Type.Literal("starting"), Type.Literal("live"), Type.Literal("stale"), Type.Literal("private")]),
});
export type BrowserWatchStateEvent = Static<typeof BrowserWatchStateEventSchema>;
