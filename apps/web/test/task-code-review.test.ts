import { expect, test } from 'bun:test';
import type { BoardFeedback, BoardTask, ChangedFile, TaskChangeSetEntry } from '@kemiri/protocol';
import { comparisonsSinceReview, groupReviewFiles, isFileViewed, reviewFileRows, reviewStateLabel, reviewVersionKey, sentCommentsForFile, taskReviewScope, taskReviewSupported } from '../src/lib/code/task-code-review.js';
import { changesFromUrl, changesStartFromUrl, withChangesStart } from '../src/lib/code/project-changes.js';
const old='a'.repeat(40), current='b'.repeat(40), shared='c'.repeat(40);
const entry=(key:string,hash:string,parts:string[]):TaskChangeSetEntry=>({key,subject:key,state:'waiting',partIds:parts,shared:false,versions:[{hash}],selectedHash:hash});
const file=(path:string,partIds:string[],contentHash=current):ChangedFile=>({path,partIds,contentHash,status:'modified',binary:false,additions:1,deletions:1});

test('only new and changed active versions are compared, once even for a squash',()=>{
 const changes=[entry('one',current,['T2']),entry('two',shared,['T3']),entry('three',shared,['T2']),entry('same',old,[])];
 expect(comparisonsSinceReview(changes,[{changeKey:'one',hash:old},{changeKey:'same',hash:old}])).toEqual([
  {key:`${old}:${current}`,subject:'one',versions:{before:old,after:current},partIds:['T2']},
  {key:shared,subject:'two',commitHash:shared,partIds:['T3','T2']},
 ]);
 expect(reviewVersionKey([{changeKey:'one',hash:old},{changeKey:'two',hash:current}])).toBe(reviewVersionKey([{changeKey:'two',hash:current},{changeKey:'one',hash:old}]));
 expect(reviewStateLabel({verdict:'approve',feedbackId:'F1',at:'2026-01-01',versionCount:1,versions:[{changeKey:'one',hash:old}]},[{changeKey:'one',hash:current}])).toBe('Approved earlier');
});

test('part grouping keeps a shared file once and Viewed follows content, not the commit',()=>{
 const rows=reviewFileRows([file('shared.ts',['T3','T2']),file('api.ts',['T2']),file('README.md',[])],'T1');
 const groups=groupReviewFiles(rows,[{id:'T2',title:'Hours API'},{id:'T3',title:'Hours page'}]);
 expect(groups.map(group=>[group.title,group.rows.length])).toEqual([['Hours API · Hours page',1],['Hours API',1],['On the task itself',1]]);
 const viewed=[{path:'shared.ts',contentHash:current}];
 expect(isFileViewed(rows[0]!,viewed)).toBe(true);
 expect(isFileViewed(reviewFileRows([file('shared.ts',['T2'],old)],'T1')[0]!,viewed)).toBe(false);
});

test('sent comments display on the exact reviewed side and keep removed quotes readable',()=>{
 const feedback={id:'F1',at:'2026-01-01',codeReview:{comments:[{number:1,state:'resolved',reply:'Updated.',path:'hours.ts',side:'after',startLine:1,endLine:1,quotedText:'original',contentHash:old,note:'Check this.'}]}} as BoardFeedback;
 const row=reviewFileRows([file('hours.ts',[])],'T1')[0]!;
 const source={kind:'task',taskId:'T1'} as const;
 expect(sentCommentsForFile([feedback],source,row,{before:{hash:old,text:'original'},after:{hash:current,text:'new'}})[0]).toMatchObject({anchor:{side:'before'},outdated:false,sent:{number:1,state:'resolved',reply:'Updated.'}});
 expect(sentCommentsForFile([feedback],source,row,{after:{hash:current,text:'new'}})[0]).toMatchObject({outdated:true,anchor:{quotedText:'original'},sent:{reply:'Updated.'}});
});

test('scope handles nested or archived parts and the start route is local, with feature fallback',()=>{
 const tasks=[{id:'T1',partsDigest:{parts:[{id:'T4'}]}},{id:'T2',parent:'T1'},{id:'T3',parent:'T2'}] as BoardTask[];
 expect(taskReviewScope('T3',tasks)).toEqual({kind:'part',taskId:'T1',partId:'T3'});
 expect(taskReviewScope('T4',tasks)).toEqual({kind:'part',taskId:'T1',partId:'T4'});
 const start=new URL(withChangesStart(new URL('https://example.test/b/demo/projects/bakery?task=T1&changes=working&root=project')),'https://example.test');
 expect(changesStartFromUrl(start)).toBe(true);expect(changesFromUrl(start)).toBeUndefined();expect(start.searchParams.get('root')).toBeNull();expect(start.searchParams.get('task')).toBe('T1');
 expect(taskReviewSupported(['task-change-sets','task-code-review'])).toBe(false);
 expect(taskReviewSupported(['task-change-sets','task-code-review','task-review-files'])).toBe(true);
});
