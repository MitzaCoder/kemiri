import { type Static, Type } from 'typebox';
import { RequestIdSchema } from './common.ts';

const header = { type: Type.Literal('inspector'), id: RequestIdSchema };
const key = Type.String({ minLength: 1 });
export const InspectorRequestSchema = Type.Object({
	...header,
	enable: Type.Optional(Type.Boolean()),
	target: Type.Optional(
		Type.Object({
			projectId: key,
			standing: Type.Optional(Type.Boolean()),
			internal: Type.Optional(
				Type.Union([Type.Literal('conversation'), Type.Literal('project'), Type.Literal('computer')]),
			),
			threadId: key,
			workerId: Type.Optional(key),
			wire: Type.Optional(Type.Object({ recordingId: Type.Integer({ minimum: 1 }), reveal: Type.Boolean() })),
			part: Type.Optional(
				Type.Object({
					recordingId: Type.Optional(Type.Integer({ minimum: 1 })),
					entry: Type.Integer({ minimum: 1 }),
					index: Type.Integer({ minimum: 0 }),
					reveal: Type.Boolean(),
				}),
			),
		}),
	),
});
export type InspectorRequest = Static<typeof InspectorRequestSchema>;

const n = Type.Number();
const text = Type.String();
// Half-open request ranges keep the index linear even when a baseline lasts for thousands of calls.
const part = Type.Object({
	// Equality alias local to this timeline. Never expose a credential-bearing text digest.
	contentId: Type.Optional(n),
	recordingId: Type.Optional(n),
	entry: n,
	index: n,
	position: n,
	from: n,
	until: n,
	source: text,
	kind: text,
	label: text,
	bytes: n,
});
const request = Type.Object({
	recordingId: Type.Optional(n),
	at: n,
	model: text,
	wake: text,
	summary: Type.Boolean(),
	replaced: Type.Optional(Type.Array(part)),
	startWorker: Type.Boolean(),
	prompt: n,
	read: n,
	write: n,
	output: n,
	cost: Type.Optional(n),
	readCost: n,
	newCost: n,
	miss: n,
	reason: text,
});
const recordedPart = Type.Object({ index: n, kind: text, label: text, bytes: n });
export const InspectorResponseSchema = Type.Object({
	...header,
	enabled: Type.Boolean(),
	internal: Type.Optional(
		Type.Array(
			Type.Object({
				recordingId: n,
				at: n,
				purpose: text,
				model: text,
				wire: Type.Boolean(),
				parts: Type.Array(recordedPart),
			}),
		),
	),
	standing: Type.Optional(
		Type.Object({
			coordinator: n,
			worker: n,
			parts: Type.Array(
				Type.Object({
					...recordedPart.properties,
					coordinator: n,
					worker: n,
					recordingId: n,
					threadId: text,
					workerId: Type.Optional(text),
				}),
			),
		}),
	),
	wire: Type.Optional(
		Type.Object({
			match: Type.Boolean(),
			http: Type.Boolean(),
			missing: Type.Boolean(),
			digest: text,
			images: n,
			marks: Type.Array(text),
			retention: text,
			settings: text,
			text,
			masked: Type.Boolean(),
		}),
	),
	content: Type.Optional(Type.Object({ text, masked: Type.Boolean() })),
	timeline: Type.Optional(
		Type.Object({
			requests: Type.Array(request),
			outside: Type.Optional(Type.Array(part)),
			parts: Type.Array(part),
			family: Type.Array(
				Type.Object({ title: text, threadId: text, workerId: Type.Optional(text), taskId: Type.Optional(text) }),
			),
		}),
	),
});
export type InspectorResponse = Static<typeof InspectorResponseSchema>;
export type InspectorTimeline = NonNullable<InspectorResponse['timeline']>;
