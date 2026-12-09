import { expect, test } from 'bun:test';
import vectors from '../../../packages/protocol/test-vectors/code-tabs.json';
import { activateCodeTab, closeCodeTabs, codeTabShortcut, emptyCodeTabGroup, keepCodeTab, moveCodeTab, openCodeTab, reopenCodeTab, type CodeTab } from '../src/lib/code/code-tabs.js';
for (const vector of vectors) test(vector.name, () => {
 let group=emptyCodeTabGroup<CodeTab>();
 for (const step of vector.steps) {
  const [operation,id,argument]=step;
  switch(operation) {
   case 'open': group=openCodeTab(group,{id:id as string,kept:argument as boolean},vector.limit);break;
   case 'activate':group=activateCodeTab(group,id as string);break;
   case 'keep':group=keepCodeTab(group,id as string);break;
   case 'close':group=closeCodeTabs(group,id as string[]);break;
   case 'move':group=moveCodeTab(group,id as string,argument as number);break;
   case 'reopen':group=reopenCodeTab(group,vector.limit);break;
   default:throw Error(`Unknown fixture operation ${operation}`);
  }
 }
 expect({tabs:group.tabs.map(tab=>[tab.id,tab.kept]),activeTab:group.activeTab,mru:group.mru,closed:group.closed?.map(tab=>tab.id)}).toEqual(vector.expected);
});
test('tab shortcuts use physical keys and leave existing Alt shortcuts alone',()=>{
 const key=(code:string,shiftKey=false)=>codeTabShortcut({code,shiftKey,altKey:true,ctrlKey:false,metaKey:false,isComposing:false,defaultPrevented:false});
 for(const code of ['BracketLeft','BracketRight','KeyM','KeyN','KeyJ','KeyC','KeyA','Digit1','Digit9'])expect(key(code)).toBeUndefined();
 expect(key('BracketLeft',true)).toBe('previous');expect(key('BracketRight',true)).toBe('next');
 expect(key('KeyW')).toBe('close');expect(key('KeyK')).toBe('keep');expect(key('KeyO')).toBe('list');expect(key('KeyZ')).toBe('reopen');
});
test('browser-reserved chords are only claimed in installed app mode if delivered',()=>{
 const key=(code:string,installed:boolean,shiftKey=false)=>codeTabShortcut({code,shiftKey,altKey:false,ctrlKey:true,metaKey:false,isComposing:false,defaultPrevented:false},installed);
 for(const code of ['KeyW','Tab','PageUp','PageDown','Digit1','Digit9'])expect(key(code,false)).toBeUndefined();
 expect(key('KeyW',true)).toBe('close');expect(key('Tab',true)).toBe('recent');expect(key('PageUp',true)).toBe('previous');expect(key('PageDown',true)).toBe('next');expect(key('Digit9',true)).toBe(9);expect(key('KeyT',true,true)).toBe('reopen');
});
