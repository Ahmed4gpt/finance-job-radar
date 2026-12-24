import test from 'node:test';
import assert from 'node:assert/strict';
import {titlePlan,titleForm} from '../public/title-variants.js';
import {matchJob,DEFAULT_INCLUDE_KEYWORDS as saved} from '../src/matcher.js';
import {collectJobsFromSources} from '../src/sources.js';
const bd='Finance Controller, META - Connected Care';
const job={company:'BD',location:'Riyadh, Saudi Arabia',title:bd};
const cfg={includeKeywords:saved,locationKeywords:['riyadh']};
const plan=titlePlan(saved);

test('all 31 saved titles and their variants survive both matching and query compaction',()=>{
  assert.equal(saved.length,31);
  for(const title of [...saved,...plan.all]){
    assert.equal(matchJob({...job,title},cfg).matched,true,title);
    assert.ok(plan.search.some(q=>(' '+titleForm(title)+' ').includes(' '+titleForm(q)+' ')),title);
  }
  for(const original of saved){
    assert.ok(matchJob({...job,title:original},{...cfg,includeKeywords:[original]}).matched,original);
  }
});
test('positive variations across both feeds and original BD posting',()=>{
  for(const title of [bd,'Financial Controller','Controller – Finance','Head, Finance','Finance Head',
      'Senior Manager – Finance','Director: Finance','Manager – Corporate Finance','Chief Finance Officer',
      'C.F.O.','Business Partner – Finance','Senior Regional Financial Manager','Financial Leader']){
    for(const location of ['Riyadh','Jeddah, Saudi Arabia','Saudi Arabia']){
      const searchRegion=location==='Riyadh'?'riyadh':'rest';
      assert.ok(matchJob({...job,title,location,searchRegion},cfg).matched,title);
    }
  }
});
test('exclusions, muted firms, region, empty lists, scoped titles and literal fallback',()=>{
  for(const title of ['Finance Controller FP&A','Finance Controller - FP &A','Finance Controller - FPNA',
    'Finance Controller - Financial Planning and Analysis','Finance Controller - Financial-Planning','Financial Analyst',
    'Cost Controller','Document Controller','Sales Manager','Finance Controllership','Finance Managerial','IT Business Partner']){
    assert.equal(matchJob({...job,title},cfg).matched,false,title);
  }
  assert.equal(matchJob(job,{...cfg,mutedCompanies:['bd']}).matched,false);
  assert.equal(matchJob({...job,location:'London'},cfg).matched,false);
  for(const includeKeywords of [[],['Treasury Manager'],['Regional Finance Manager']]){
    assert.equal(matchJob(job,{...cfg,includeKeywords}).matched,false);
  }
  assert.equal(matchJob({...job,title:'Finance Manager'},{...cfg,includeKeywords:['Regional Finance Manager']}).matched,false);
  assert.equal(matchJob(job,{...cfg,titleVariants:false}).reason,'no-title-match');
  assert.deepEqual(titlePlan(saved,false).search,saved);
  assert.equal(matchJob({...job,title:'Finance Controller FP&A'},{...cfg,excludeKeywords:[]}).matched,true);
});
test('one national request includes both controller phrases and parses the BD fixture',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(new URL(url));
    return new Response('<li><a href="https://sa.linkedin.com/jobs/view/12345">BD</a><h3 class="base-search-card__title">'+bd+'</h3><h4 class="base-search-card__subtitle">BD</h4><span class="job-search-card__location">Riyadh, Saudi Arabia</span></li>');
  });
  const scan=await collectJobsFromSources(cfg);
  assert.equal(calls.length,1);
  const q=calls[0].searchParams;
  assert.equal(q.get('location'),'Saudi Arabia');
  for(const phrase of ['finance controller','financial controller']) assert.ok(q.get('keywords').includes('"'+phrase+'"'));
  const result=scan.sourceBatches.find(b=>b.sourceKey==='linkedin-riyadh').jobs[0];
  assert.equal(matchJob(result,cfg).matchedKeyword,'finance controller');
});
