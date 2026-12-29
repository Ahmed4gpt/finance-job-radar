import test from 'node:test';
import assert from 'node:assert/strict';
import {collectJobsFromSources,restoreSchedule,searchSchedule,nextSlot} from '../src/sources.js';
import {jobRegion} from '../public/job-region.js';
import {matchJob} from '../src/matcher.js';
import {remember,analysisRows} from '../src/analysis.js';
import {restoreHistory} from '../src/history.js';
import {enqueue,dispatch} from '../src/alerts.js';

const cfg={dubaiEnabled:true,includeKeywords:['Finance Manager'],locationKeywords:['riyadh']};
const job={id:'linkedin:123',title:'Finance Manager',company:'Example',searchRegion:'dubai',location:'Dubai, United Arab Emirates',url:'https://ae.linkedin.com/jobs/view/123',foundAt:new Date().toISOString(),status:'new'};
test('Dubai requires a city match, respects exclusions, survives history restore and sends per-job alerts',async()=>{
  for(const location of ['Dubai','Dubai, Dubai, United Arab Emirates','دبي','Dubai Metropolitan Area']){
    assert.equal(jobRegion({...job,location}),'dubai');
    assert.ok(matchJob({...job,location},cfg).matched);
  }
  for(const location of ['Abu Dhabi','United Arab Emirates','Remote','Riyadh','Jeddah','']){
    assert.equal(matchJob({...job,location},cfg).matched,false);
  }
  assert.equal(matchJob({...job,searchRegion:'rest'},cfg).matched,false);
  assert.equal(matchJob({...job,title:'Finance Manager - FP&A'},cfg).matched,false);
  assert.equal(matchJob(job,{...cfg,mutedCompanies:['example']}).matched,false);
  const state={jobs:[],seenIds:[],subscriptions:[{endpoint:'phone'}]};
  restoreHistory(state,[{...job,status:'applied_before'}]);
  assert.equal(state.jobs[0].searchRegion,'dubai');
  remember(state,state.jobs);
  assert.equal(analysisRows(state)[0][0],'dubai');
  assert.equal(analysisRows(state)[0][4],true);
  state.jobs=[job];enqueue(state,[job]);
  const sent=[];
  await dispatch(state,async(_,p)=>sent.push(JSON.parse(p)),()=>{});
  assert.equal(sent[0].url,job.url);
  assert.match(sent[0].body,/Dubai/);
});
test('staggered scans use separate locations, retain Saudi priority and share cooldown after restart',async t=>{
  let now=Date.now(),limited=false;
  const requests=[];
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch',async url=>{
    const params=new URL(url).searchParams;
    requests.push(params.get('location'));
    assert.equal(params.has('geoId'),false);
    if(limited)return new Response('',{status:429,headers:{'Retry-After':'1200'}});
    return new Response('<li><a href="https://ae.linkedin.com/jobs/view/123">Job</a><h3 class="base-search-card__title">Finance Manager</h3><span class="job-search-card__location">Dubai</span></li>');
  });
  restoreSchedule({searchSchedule:{healthyScans:12}});
  await collectJobsFromSources(cfg);
  const saved=searchSchedule();
  assert.equal(saved.next-now,180000);
  assert.equal(nextSlot(true).at-now,90000);
  assert.equal(nextSlot(false).at,saved.next);
  restoreSchedule({searchSchedule:saved});
  now+=89999;await collectJobsFromSources(cfg);assert.equal(requests.length,1);
  now++;const dubai=await collectJobsFromSources(cfg);
  assert.equal(dubai.sourceBatches[0].sourceKey,'linkedin-dubai');
  assert.equal(dubai.measurement,null);
  assert.equal(dubai.dubaiMeasurement.cards,1);
  assert.equal(searchSchedule().next,saved.next);
  now+=90000;await collectJobsFromSources(cfg);
  assert.deepEqual(requests,['Saudi Arabia','Dubai, United Arab Emirates','Saudi Arabia']);
  now+=90000;limited=true;await collectJobsFromSources(cfg);
  restoreSchedule({searchSchedule:searchSchedule()});
  now+=1199999;await collectJobsFromSources(cfg);assert.equal(requests.length,4);
  limited=false;now++;await collectJobsFromSources(cfg);
  assert.equal(requests[4],'Saudi Arabia');
  assert.equal(nextSlot(true).at-now,150000);
  now+=270000;await collectJobsFromSources(cfg);
  assert.equal(requests.length,5);
});
test('all Saudi charts exclude Dubai and applied-only filter works in Dubai',async t=>{
  const nodes={};
  const get=id=>nodes[id]??={value:'all',clientWidth:0,querySelectorAll:()=>[]};
  globalThis.document={getElementById:get};globalThis.window={addEventListener(){}};
  t.after(()=>{delete globalThis.document;delete globalThis.window;});
  const {drawAnalysis}=await import('../public/analysis.js');
  drawAnalysis(['riyadh','rest','dubai','dubai','dubai'].map((region,i)=>[region,'2026-12-27',10,'posted',i===2]));
  assert.match(get('summary').textContent,/2 matches/);
  get('area').value='dubai';get('area').onchange();
  assert.match(get('summary').textContent,/3 matches/);
  get('appliedOnly').checked=true;get('appliedOnly').onchange();
  assert.match(get('summary').textContent,/1 match /);
});
