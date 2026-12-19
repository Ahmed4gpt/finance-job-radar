import test from 'node:test';
import assert from 'node:assert/strict';
import {observation,remember} from '../src/analysis.js';
import {restoreHistory} from '../src/history.js';
const example={id:'linkedin:11',source:'LinkedIn',location:'Saudi Arabia',title:'Finance Manager',company:'Test',publishedAt:'2024-02-29',foundAt:'2024-02-29T22:15:00Z'};
test('source dates survive Saudi midnight, detection hours are labeled',()=>{
 assert.deepEqual(observation(example),['2024-02-29',1,'detected']);
 assert.deepEqual(observation({...example,hasPostingTime:true,publishedAt:example.foundAt}),['2024-03-01',1,'posted']);
 assert.deepEqual(observation({...example,publicPostedLabel:'2 hours ago',publicPostedCheckedAt:example.foundAt}),['2024-02-29',23,'estimated']);
});
test('archived job survives trim, restore and status changes without duplication',()=>{
 const state={jobs:[],seenIds:[]};
 restoreHistory(state,[{...example,status:'applied'}]);
 remember(state,state.jobs);
 state.jobs=[];
 remember(state,[{...example,url:'https://sa.linkedin.com/jobs/view/manager-11',status:'hidden'},{...example,id:'linkedin:12',location:'Riyadh'}]);
 assert.deepEqual(Object.values(state.analysisLedger),[['rest','2024-02-29',1,'detected'],['riyadh','2024-02-29',1,'detected']]);
});
