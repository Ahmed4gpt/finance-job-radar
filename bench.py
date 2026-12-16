"""Run the full suite, then benchmark real source code with offline HTTP fixtures."""
import hashlib, pathlib, subprocess, time
def hashes():
    return {str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in pathlib.Path('test').rglob('*') if p.is_file()}
before=hashes()
start=time.perf_counter()
subprocess.run(['node','--test'],check=True)
print('suite wall seconds',round(time.perf_counter()-start,3),flush=True)
subprocess.run(['node','--input-type=module','-'],input=r"""
import {collectJobsFromSources,searchSchedule} from './src/sources.js';
import {matchJob} from './src/matcher.js';
import assert from 'node:assert/strict';
const cfg={includeKeywords:['Finance Manager'],locationKeywords:['riyadh'],excludeKeywords:[]};
const page=Array.from({length:25},(_,i)=>`<li><a href="https://sa.linkedin.com/jobs/view/finance-manager-${1000+i}">Job</a><h3 class="base-search-card__title">Finance Manager</h3><span class="job-search-card__location">${i%2?'Riyadh':'Jeddah'}</span></li>`).join('');
let clock=Date.now(),calls=0,limited=false;
Date.now=()=>clock;
globalThis.fetch=async()=>{calls++;return limited?new Response('',{status:429,headers:{'Retry-After':'1200'}}):new Response(page)};
let samples=[],gaps=[];
for(let i=0;i<1050;i++){
  const t=performance.now();
  const scan=await collectJobsFromSources(cfg);
  const jobs=scan.sourceBatches.flatMap(b=>b.jobs).filter(j=>matchJob(j,cfg).matched);
  const elapsed=performance.now()-t;
  assert.equal(jobs.length,25);
  assert.equal(calls,i+1);
  if(i>=50)samples.push(elapsed);
  const delay=searchSchedule().next-clock;
  assert(delay>0);
  gaps.push(delay);
  clock+=delay;
}
limited=true;
await collectJobsFromSources(cfg);
clock+=1199999;
await collectJobsFromSources(cfg);
assert.equal(calls,1051);
clock+=1;
await collectJobsFromSources(cfg);
assert.equal(calls,1052);
samples.sort((a,b)=>a-b);
console.log({fixture:'25 cards, 1000 measured batches',medianMs:samples[500],p95Ms:samples[949],initialGapSec:gaps[0]/1000,minGapSec:Math.min(...gaps)/1000,retryAfterRespected:true});
""",text=True,check=True)
assert hashes()==before
print('Unchanged test files:',len(before))
