import { isCodeTour, type CodeTour, type TourSide, type TourStep } from '@kemiri/protocol';
import type { HarnessClient } from '@kemiri/client';
import { artifactBrowserUrl } from '../artifacts.js';
import { withFile, type FileLocation } from './file-location.js';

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
export function tourFile(tour: CodeTour, id?: string | null): FileLocation {
 const { step } = tourPosition(tour, id);
 return { root: { kind: 'revision', commit: tour.commit }, path: step.at?.path ?? '', line: step.at?.lines[0], endLine: step.at?.lines[1] };
}
export function withTour(url: URL, tour: CodeTour, artifactId: string, stepId: string) {
 const next = new URL(withFile(url, tourFile(tour, stepId)), url);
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
