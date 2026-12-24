import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_INCLUDE_KEYWORDS,matchJob} from '../src/matcher.js';
import {collectJobsFromSources} from '../src/sources.js';
import {jobRegion} from '../public/job-region.js';
import {titlePlan} from '../public/title-variants.js';

const cfg={includeKeywords:DEFAULT_INCLUDE_KEYWORDS,locationKeywords:['riyadh','الرياض']};
const job={company:'Signify',title:'Finance Bussines Partner',location:'Riyadh, Riyadh, Saudi Arabia'};
test('Signify spelling survives one national query and lands in Riyadh',async t=>{
  const requests=[];
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(new URL(url));
    return new Response('<li><a href="https://sa.linkedin.com/jobs/view/123456">Role</a>'+
      '<h3 class="base-search-card__title">'+job.title+'</h3>'+
      '<h4 class="base-search-card__subtitle">Signify</h4>'+
      '<span class="job-search-card__location">'+job.location+'</span></li>');
  });
  const scan=await collectJobsFromSources(cfg);
  assert.equal(requests.length,1);
  const query=requests[0].searchParams.get('keywords');
  assert.ok(query.includes('"finance bussines partner"'));
  assert.ok(query.includes('"finance business partner"'));
  const result=scan.sourceBatches.find(b=>b.sourceKey==='linkedin-riyadh').jobs[0];
  assert.equal(result.company,'Signify');
  assert.equal(jobRegion(result),'riyadh');
  assert.equal(matchJob(result,cfg).matched,true);
});
test('partner spelling variants respect the user filters and both regions',()=>{
  for(const word of ['Bussines','Bussiness','Busines','Buisness','Busienss','Business']){
    const title='Finance '+word+' Partner';
    assert.ok(matchJob({...job,title},cfg).matched);
    assert.ok(matchJob({...job,title,searchRegion:'rest',location:'Jeddah, Saudi Arabia'},cfg).matched);
    assert.ok(titlePlan(cfg.includeKeywords).search.includes(title.toLowerCase()));
  }
  for(const options of [{titleVariants:false},{mutedCompanies:['Signify']},{includeKeywords:[]},{includeKeywords:['Finance Manager']}]){
    assert.equal(matchJob(job,{...cfg,...options}).matched,false);
  }
  for(const title of ['HR Bussines Partner','Finance Bussines Partner - FP&A','Bussines Partner','Finance Bussines Analyst']){
    assert.equal(matchJob({...job,title},cfg).matched,false);
  }
});
