import { Type, type Static } from 'typebox';
import { Check } from 'typebox/value';

const text = Type.String({ minLength: 1 });
const stepId = Type.String({ pattern: '^[a-zA-Z0-9_-]+$' });
const commit = Type.String({ pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' });
const line = Type.Integer({ minimum: 1, maximum: 999_999_999 });
const pin = Type.Object({ fileHash: text, rangeHash: text, quote: Type.String() });
const anchor = Type.Object({ path: text, lines: Type.Tuple([line, line]), symbol: Type.Optional(text), expect: text }, { additionalProperties: false });
const hop = Type.Object({ kind: Type.Union([Type.Literal('start'), Type.Literal('calls'), Type.Literal('returns'), Type.Literal('continues'), Type.Literal('emits'), Type.Literal('async'), Type.Literal('crosses'), Type.Literal('throws')]), via: Type.Optional(text), found: Type.Optional(Type.Boolean()) }, { additionalProperties: false });
const stepFields = {
 id: stepId, title: text, body: text, lane: Type.Optional(stepId), at: Type.Optional(anchor), arrive: Type.Optional(hop),
 loop: Type.Optional(Type.Object({ backTo: stepId, label: text }, { additionalProperties: false })), pin: Type.Optional(pin),
};
export const TourSideStepSchema = Type.Object(stepFields, { additionalProperties: false });
export const TourSideSchema = Type.Object({ kind: Type.Union([Type.Literal('detour'), Type.Literal('branch'), Type.Literal('error')]), title: text, when: Type.Optional(text), rejoin: Type.Union([stepId, Type.Null()]), path: Type.Array(TourSideStepSchema, { minItems: 1 }) }, { additionalProperties: false });
export const TourStepSchema = Type.Object({ ...stepFields, sides: Type.Optional(Type.Array(TourSideSchema)) }, { additionalProperties: false });
export const CodeTourSchema = Type.Object({
 format: Type.Literal('kemiri.tour/1'), title: text, summary: text, method: Type.Literal('reading'),
 commit, lanes: Type.Optional(Type.Array(Type.Object({ id: stepId, label: text }, { additionalProperties: false }))),
 path: Type.Array(TourStepSchema, { minItems: 1 }),
 base: Type.Optional(Type.Object({ root: Type.Literal('project'), commit, uncommitted: Type.Literal(false) }, { additionalProperties: false })),
}, { additionalProperties: false });
export type CodeTour = Static<typeof CodeTourSchema>;
export type TourStep = Static<typeof TourStepSchema>;
export type TourSide = Static<typeof TourSideSchema>;
export function isCodeTour(value: unknown): value is CodeTour { return Check(CodeTourSchema, value); }
export function isTourArtifact(artifact: { name: string }) { return artifact.name.endsWith('.tour.json'); }
