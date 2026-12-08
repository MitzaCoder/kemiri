import { expect, test } from 'bun:test';
import type { CodeTour } from '@kemiri/protocol';
import { tourFile, tourNeighbor, tourPosition, withTour } from '../src/lib/code/code-tour.ts';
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
