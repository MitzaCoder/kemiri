import { expect, test } from 'bun:test';
import type { CodeTour } from '@kemiri/protocol';
import { tourFile, tourNeighbor, tourPosition, withTour, tourRepairMessage } from '../src/lib/code/code-tour.ts';
import { fileFromUrl, withFile } from '../src/lib/code/file-location.ts';
const step = (id:string) => ({id,title:id,body:id,at:{path:'source.ts',lines:[2,3] as [number,number],expect:'text'}});
const tour: CodeTour = { format:'kemiri.tour/1',method:'reading',title:'Tour',summary:'Summary',commit:'a'.repeat(40),path:[{...step('start'),sides:[{kind:'detour',title:'Detour',rejoin:'start',path:[step('child'),step('child2')]},{kind:'error',title:'Error',rejoin:null,path:[step('error')]}]},step('end')] };
test('navigation follows the path, steps into detours, and returns without trapping a reader',()=>{
 expect(tourNeighbor(tourPosition(tour,'start'),1)).toBe('end');
 expect(tourNeighbor(tourPosition(tour,'child'),-1)).toBe('start');
 expect(tourNeighbor(tourPosition(tour,'child'),1)).toBe('child2');
 expect(tourNeighbor(tourPosition(tour,'child2'),1)).toBe('start');
 expect(tourNeighbor(tourPosition(tour,'error'),1)).toBeUndefined();
 expect(tourPosition(tour,'unknown').step.id).toBe('start');
});
test('step links pin the tour version and code revision; normal Files navigation closes the tour',()=>{
 const origin='https://app.example.test'; const url=new URL('/project?task=T1',origin);
 const address=new URL(withTour(url,tour,'test~1','child'),origin);
 expect(address.searchParams.get('step')).toBe('child');
 expect(address.searchParams.get('tour')).toBe('test~1');
 expect(fileFromUrl(address)).toEqual(tourFile(tour,'child'));
 expect(withFile(address)).toBe('/project?task=T1');
});

test('current-code links follow matched locations and switching back restores pinned ranges',()=>{
 const base=new URL('https://app.example.test/project?task=T1');
 const root={kind:'project'} as const;
 const match={stepId:'start',status:'moved',location:{path:'renamed.ts',startLine:4,endLine:5,fileHash:'hash'}} as const;
 const current=new URL(withTour(base,tour,'test~1','start',root,match),base);
 expect(current.searchParams.get('tourCurrent')).toBe('1');
 expect(fileFromUrl(current)).toMatchObject({root,path:'renamed.ts',line:4,endLine:5});
 const pinned=new URL(withTour(current,tour,'test~1','start'),base);
 expect(pinned.searchParams.has('tourCurrent')).toBe(false);
 expect(fileFromUrl(pinned)).toEqual(tourFile(tour,'start'));
 expect(withFile(current)).toBe('/project?task=T1');
});
test('repair asks for a version of the same artifact with explicit old and current code links',()=>{
 const message=tourRepairMessage(tour,'test~2',{kind:'revision',commit:'b'.repeat(40)},[
  {stepId:'start',status:'stale',reason:'edited',location:{path:'renamed.ts',startLine:4,endLine:5,fileHash:'hash'}},
  {stepId:'child',status:'moved',location:{path:'other.ts',startLine:3,endLine:4,fileHash:'hash'}},
  {stepId:'end',status:'unchanged'},
 ]);
 expect(message).toContain('Read artifact test~2');expect(message).toContain('artifactId: test');
 expect(message).toContain(`source.ts:2-3@${tour.commit}`);expect(message).toContain(`renamed.ts:4-5@${'b'.repeat(40)}`);
 expect(message).toContain('child: child — moved');expect(message).not.toContain('end: end');
 expect(message).toContain('do not run project code');
});
