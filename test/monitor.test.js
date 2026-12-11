import test from 'node:test';
import assert from 'node:assert/strict';
import {scanHealth,warningDue,countWindowOpen,classifyPing,STALE_MS} from '../src/monitor.js';
test('skips and cooldowns do not reset scan success',()=>{const now=Date.parse('2026-01-01T00:00:00Z');const initial=scanHealth({}, {ok:true,count:0},false,now);const later=scanHealth(initial,{ok:true,skipped:true},false,now+STALE_MS);assert.equal(later.lastSuccessAt,initial.lastSuccessAt);assert.equal(warningDue(later,now+STALE_MS),true);assert.equal(scanHealth(later,{ok:true,count:2},false,now+STALE_MS+1).stale,false);});
test('pause does not alert',()=>assert.equal(warningDue(scanHealth({},null,true)),false));
test('count requests yield near next scan and during failures',()=>{const now=Date.parse('2026-01-01T00:05:00Z');const x={now,lastRequest:now-60000,nextScan:now+120000,backoffUntil:0,busy:false,lastSuccessAt:new Date(now-60000).toISOString()};assert.equal(countWindowOpen(x),true);assert.equal(countWindowOpen({...x,nextScan:now+30000}),false);assert.equal(countWindowOpen({...x,busy:true}),false);});
test('recognizes cron and health checks separately from app browsing',()=>{assert.equal(classifyPing('GET','/','cron-job.org'), 'cron');assert.equal(classifyPing('GET','/health','Render'), 'health');assert.equal(classifyPing('GET','/api/jobs','Safari'),null);});

import { appendScanLog } from '../src/monitor.js';
test('silent log records failure, delay and recovery without repeating delay on skipped scans',()=>{
 const now=Date.parse('2026-01-01T00:00:00Z');
 const initial=scanHealth({}, {ok:true,count:0},false,now);
 const delayed=scanHealth(initial,{ok:false,error:'HTTP 429'},false,now+STALE_MS);
 const log=appendScanLog([],initial,delayed,{ok:false,error:'HTTP 429'},now+STALE_MS);
 assert.equal(log.length,2);
 const skipped=scanHealth(delayed,{ok:true,skipped:true},false,now+STALE_MS+1000);
 assert.equal(appendScanLog(log,delayed,skipped,{ok:true,skipped:true}).length,2);
 const recovered=scanHealth(skipped,{ok:true,count:1},false,now+STALE_MS+2000);
 assert.equal(appendScanLog(log,skipped,recovered,{ok:true,count:1})[0].type,'recovered');
});
