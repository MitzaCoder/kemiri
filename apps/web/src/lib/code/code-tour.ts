import { formatCodeReference, isCodeTour, tourSteps, type CodeRoot, type CodeTour, type TourSide, type TourStep, type TourStepMatch } from '@kemiri/protocol';
import type { HarnessClient } from '@kemiri/client';
import { artifactBrowserUrl } from '../artifacts.js';
import { fileTabHref } from './code-tab-route.js';
import { type FileLocation } from './file-location.js';

export type TourPosition = { step: TourStep; parent?: TourStep; side?: TourSide; index: number; path: readonly TourStep[] };
export function tourPosition(tour: CodeTour, id?: string | null): TourPosition {
 for (const [index, step] of tour.path.entries()) {
  if (step.id === id) return { step, index, path: tour.path };
  for (const side of step.sides ?? []) {
   const child = side.path.findIndex(row => row.id === id);
   if (child >= 0) return { step: side.path[child]!, parent: step, side, index: child, path: side.path };
  }
 }
 return { step: tour.path[0]!, index: 0, path: tour.path };
}
export function tourNeighbor(position: TourPosition, direction: -1 | 1): string | undefined {
 return position.path[position.index + direction]?.id ?? (direction === -1 ? position.parent?.id : position.side?.rejoin ?? undefined);
}
export function tourFile(tour: CodeTour, id?: string | null, root?: CodeRoot, match?: TourStepMatch): FileLocation {
 const { step } = tourPosition(tour, id);
 if (root && match) return { root, path: match.location?.path ?? '', line: match.location?.startLine, endLine: match.location?.endLine };
 return { root: root ?? { kind: 'revision', commit: tour.commit }, path: step.at?.path ?? '', line: step.at?.lines[0], endLine: step.at?.lines[1] };
}
export function withTour(url: URL, tour: CodeTour, artifactId: string, stepId: string, root?: CodeRoot, match?: TourStepMatch) {
 const next = new URL(fileTabHref(url, tourFile(tour, stepId, root, match)), url);
 if (root) next.searchParams.set('tourCurrent', '1');
 next.searchParams.set('tour', artifactId);
 next.searchParams.set('step', stepId);
 return `${next.pathname}${next.search}${next.hash}`;
}
export async function readTour(client: HarnessClient, projectId: string, artifactId: string): Promise<CodeTour> {
 const lease = await client.readArtifactUrl(projectId, artifactId);
 const reply = await fetch(artifactBrowserUrl(lease.url, window.location.origin));
 if (!reply.ok) throw new Error(`Could not read the tour (${reply.status}).`);
 const tour: unknown = await reply.json();
 if (!isCodeTour(tour) || !tour.base || tour.base.commit !== tour.commit) throw new Error('This is not a validated code tour. Save it with artifact_save first.');
 return tour;
}

export interface TourComparison {
 current: boolean;
 matches: ReadonlyMap<string, TourStepMatch>;
 checking: boolean;
 problem: string;
 canCompare: boolean;
 canRepair: boolean;
 repairState: 'idle' | 'sending' | 'sent' | 'failed';
 repairProblem: string;
 showCurrent: () => void;
 showPinned: () => void;
 refresh: () => void;
 repair: () => void;
}
export function tourRepairMessage(tour: CodeTour, artifactId: string, root: CodeRoot, matches: readonly TourStepMatch[]) {
 const source = root.kind === 'revision' ? `commit ${root.commit}` : root.kind === 'project' ? 'the current project folder' : root.kind === 'workspace' ? `workspace ${root.workspaceId}` : root.kind === 'worker' ? `worker ${root.workerId}` : `coordinator ${root.threadId}`;
 const byId = new Map(matches.map(match => [match.stepId, match]));
 const lines = tourSteps(tour).flatMap(step => {
  const match = byId.get(step.id);
  if (!step.at || !match || match.status === 'unchanged') return [];
  const old = formatCodeReference({ path: step.at.path, line: step.at.lines[0], endLine: step.at.lines[1], commit: tour.commit });
  const location = match.location;
  const current = location ? formatCodeReference({ path: location.path, line: location.startLine, endLine: location.endLine, commit: root.kind === 'revision' ? root.commit : undefined }) : 'no current anchor';
  return [`- ${step.id}: ${step.title} — ${match.status}${match.reason ? ` (${match.reason})` : ''}. As written: ${old}; current${match.status === 'stale' ? ' (approximate)' : ''}: ${current}.`];
 });
 return [`Please repair the code tour "${tour.title}" against ${source}.`, `Read artifact ${artifactId} with artifact_read. Re-read the changed steps and their neighboring hops; do not run project code. Save the corrected .tour.json through artifact_save with artifactId: ${artifactId.split('~')[0]} and this taskId, using the full commit that actually contains the anchors. If relevant changes are uncommitted, explain that instead of committing or inventing a revision. Do not change the repository just to repair a tour.`, '', ...lines].join('\n');
}
