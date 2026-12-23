import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {baseline,gistPatch,restoreScans,mainFile,scanFile,feedResponse} from '../src/bandwidth.js';

const initial = {jobs:[{id:'1',status:'new'}],alerts:[],subscriptions:[],config:{},stats:{checksCount:1},
  searchMeasurements:Array.from({length:3500},(_,i)=>({at:i+1,http:200,ok:true,cards:10,elapsedMs:300}))};
const base = baseline(initial,JSON.stringify(initial));
test('scan-only patch restores schedule and timing records after missed writes and restart',()=>{
  const current=structuredClone(initial);
  current.stats={checksCount:3,searchSchedule:{next:4500,until:6000}};
  current.searchMeasurements=current.searchMeasurements.slice(2).concat([{at:3501},{at:3502}]);
  const patch=gistPatch(current,base);
  assert.equal(patch.files[mainFile],undefined);
  assert.deepEqual(restoreScans(initial,base,patch.files[scanFile].content),current);
  assert.equal(restoreScans(initial,{id:'other'},patch.files[scanFile].content),initial);
  assert.ok(JSON.stringify(patch).length<JSON.stringify(current).length/10);
});
test('job edits, registration, notifications and configuration always preserve a full backup',()=>{
  for(const key of ['jobs','alerts','subscriptions','config','analysisLedger','seededSources','seenIds']){
    const changed={...initial,[key]:['new']};
    const patch=gistPatch(changed,base);
    assert.deepEqual(JSON.parse(patch.files[mainFile].content),changed);
    assert.equal(patch.files[scanFile].content,'{}');
  }
  assert.ok(gistPatch(initial).files[mainFile]);
  const rows=Array.from({length:129},(_,i)=>({at:3501+i}));
  assert.ok(gistPatch({...initial,searchMeasurements:rows},base).files[mainFile]);
});
test('unchanged feed has no body, changed feed is lossless with and without gzip',()=>{
  const {version,body}=feedResponse(initial,null,true);
  assert.deepEqual(JSON.parse(gunzipSync(body)),initial);
  assert.equal(feedResponse(initial,version,true).body,undefined);
  assert.equal(feedResponse(initial,null,false).body,JSON.stringify(initial));
  assert.ok(feedResponse({...initial,delivery:{alerts:[1]}},version,true).body);
});
