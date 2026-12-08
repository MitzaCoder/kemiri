import { Type, type Static } from 'typebox';
import { Check } from 'typebox/value';
import { CodeRootSchema } from './project-files.ts';
import { ProjectIdSchema, RequestIdSchema } from './common.ts';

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

export const TourStepLocationSchema = Type.Object({ path: text, startLine: line, endLine: line, fileHash: text });
export const TourStepMatchSchema = Type.Object({
 stepId, status: Type.Union([Type.Literal('unchanged'), Type.Literal('moved'), Type.Literal('stale')]),
 location: Type.Optional(TourStepLocationSchema),
 reason: Type.Optional(Type.Union([Type.Literal('edited'), Type.Literal('deleted'), Type.Literal('ambiguous'), Type.Literal('unavailable')])),
});
export type TourStepMatch = Static<typeof TourStepMatchSchema>;
export const TourReanchorRequestSchema = Type.Object({ type: Type.Literal('tour.reanchor'), id: RequestIdSchema, projectId: ProjectIdSchema, artifactId: text, root: CodeRootSchema });
export const TourReanchorResponseSchema = Type.Object({ type: Type.Literal('tour.reanchor'), id: RequestIdSchema, root: CodeRootSchema, taskId: Type.Union([text, Type.Null()]), matches: Type.Array(TourStepMatchSchema) });
export type TourReanchorResponse = Static<typeof TourReanchorResponseSchema>;
export type TourReanchorRequest = Static<typeof TourReanchorRequestSchema>;
export function tourSteps(tour: CodeTour): TourStep[] { return tour.path.flatMap(step => [step, ...(step.sides ?? []).flatMap(side => side.path)]); }
