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
			threadId: key,
			workerId: Type.Optional(key),
			part: Type.Optional(
				Type.Object({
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
	at: n,
	model: text,
	wake: text,
	summary: Type.Boolean(),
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
export const InspectorResponseSchema = Type.Object({
	...header,
	enabled: Type.Boolean(),
	content: Type.Optional(Type.Object({ text, masked: Type.Boolean() })),
	timeline: Type.Optional(
		Type.Object({
			requests: Type.Array(request),
			parts: Type.Array(part),
			family: Type.Array(
				Type.Object({ title: text, threadId: text, workerId: Type.Optional(text), taskId: Type.Optional(text) }),
			),
		}),
	),
});
export type InspectorResponse = Static<typeof InspectorResponseSchema>;
export type InspectorTimeline = NonNullable<InspectorResponse['timeline']>;
