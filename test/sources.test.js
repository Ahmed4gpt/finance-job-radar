import test from 'node:test';
import assert from 'node:assert/strict';
import { linkedInSearchKeyword, buildLinkedInSearchUrl } from '../src/sources.js';
test('extracts LinkedIn search keyword and ignores selected job ID', () => {
  assert.equal(linkedInSearchKeyword('https://www.linkedin.com/jobs/search-results/?currentJobId=4497390884&keywords=finance%20director'), 'finance director');
  assert.equal(linkedInSearchKeyword('https://www.google.com/alerts/feeds/example'), null);
});
test('search enforces Riyadh and overlapping 24-hour window', () => {
  const url = new URL(buildLinkedInSearchUrl('Finance Director'));
  assert.equal(url.searchParams.get('geoId'), '101336206');
  assert.equal(url.searchParams.get('f_TPR'), 'r86400');
  assert.equal(url.searchParams.get('sortBy'), 'DD');
});

import {jobRegion} from '../public/job-region.js';
import {matchJob} from '../src/matcher.js';
test('country search excludes Riyadh and unknown locations while preserving title filters',()=>{
 const cfg={includeKeywords:['Finance Manager'],excludeKeywords:[],locationKeywords:['riyadh']};
 const job={title:'Finance Manager',searchRegion:'rest'};
 for(const location of ['Jeddah, Saudi Arabia','Dammam, Eastern, Saudi Arabia','Al Khobar','جدة، السعودية','Saudi Arabia','KSA','Kingdom of Saudi Arabia','السعودية','المملكة العربية السعودية']) {
  assert.equal(jobRegion({...job,location}),'rest');assert.equal(matchJob({...job,location},cfg).matched,true);
 }
 for(const location of ['Riyadh, Saudi Arabia','الرياض','','Remote','See posting']) assert.equal(matchJob({...job,location},cfg).matched,false);
 assert.equal(matchJob({...job,title:'Sales Manager',location:'Jeddah'},cfg).matched,false);
 const q=new URL(buildLinkedInSearchUrl('Finance Manager','rest'));assert.equal(q.searchParams.get('location'),'Saudi Arabia');assert.equal(q.searchParams.has('geoId'),false);
});

test('country-only locations belong to rest feed even on legacy or Riyadh-source records',()=>{
 const cfg={includeKeywords:['Finance Manager'],excludeKeywords:['FP&A'],locationKeywords:['riyadh']};
 for(const searchRegion of [undefined,'riyadh','rest']) {
  const job={title:'Finance Manager',location:'Saudi Arabia',searchRegion};
  assert.equal(jobRegion(job),'rest'); assert.equal(matchJob(job,cfg).matched,true);
  assert.equal(matchJob({...job,title:'Finance Manager FP&A'},cfg).matched,false);
 }
});

import {parsePublicJobDetails, publicJobDetailUrl} from '../src/sources.js';
test('extracts observed public job detail labels without assuming exact timestamps', () => {
  const html = '<span class="posted-time-ago__text posted-time-ago__text--new topcard__flavor--metadata">34 minutes ago</span><span class="num-applicants__caption topcard__flavor--metadata topcard__flavor--bullet">54 applicants</span>';
  assert.deepEqual(parsePublicJobDetails(html), {applicantCount:'54 applicants', postedLabel:'34 minutes ago'});
  assert.deepEqual(parsePublicJobDetails('<html>Sign in to LinkedIn</html>'), {applicantCount:null, postedLabel:null});
  assert.equal(parsePublicJobDetails('<span class="num-applicants__caption">Be among the first 25 applicants</span>').applicantCount,'Be among the first 25 applicants');
});
test('detail requests strip tracking and validate LinkedIn host and path', () => {
  assert.equal(publicJobDetailUrl('https://sa.linkedin.com/jobs/view/finance-manager-4501162552?trackingId=abc'),'https://sa.linkedin.com/jobs/view/finance-manager-4501162552');
  for (const url of ['https://www.linkedin.com.evil.com/jobs/view/123','https://www.linkedin.com/jobs/search/123','http://sa.linkedin.com/jobs/view/123','https://example.com/jobs/view/123','https://user@sa.linkedin.com/jobs/view/123']) assert.equal(publicJobDetailUrl(url),null);
});

import {collectJobsFromSources,fetchApplicantCount} from '../src/sources.js';
test('optional details use existing scan safety window and back off after HTTP 429', async () => {
  const realFetch = globalThis.fetch, realNow = Date.now;
  let now = realNow(), requests = [];
  Date.now = () => now;
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (requests.length === 1) return new Response('<li><a href="https://sa.linkedin.com/jobs/view/finance-manager-123">Job</a><h3 class="base-search-card__title">Finance Manager</h3><span class="job-search-card__location">Riyadh</span></li><li><a href="https://sa.linkedin.com/jobs/view/finance-manager-456">Job</a><h3 class="base-search-card__title">Finance Manager</h3><span class="job-search-card__location">Jeddah</span></li>');
    if (requests.length === 2) return new Response('<span class="posted-time-ago__text">34 minutes ago</span><span class="num-applicants__caption">54 applicants</span>');
    return new Response('',{status:429,headers:{'Retry-After':'600'}});
  };
  try {
    const cfg = {includeKeywords:['Finance Manager']};
    const scan = await collectJobsFromSources(cfg);
    assert.equal(requests.length,1);
    assert.equal(new URL(requests[0]).searchParams.get('location'),'Saudi Arabia');
    assert.deepEqual(scan.sourceBatches.map(b=>[b.sourceKey,b.jobs.map(j=>j.location)]),[['linkedin-riyadh',['Riyadh']],['linkedin-saudi-rest',['Jeddah']]]);
    const job = scan.sourceBatches[0].jobs[0];
    assert.equal((await fetchApplicantCount(job,{publicDetails:true})).status,'waiting');
    now += 61000;
    const result = await fetchApplicantCount(job,{publicDetails:true});
    assert.equal(result.label,'54 applicants');
    assert.equal(result.postedLabel,'34 minutes ago');
    assert.equal(requests[1],'https://sa.linkedin.com/jobs/view/finance-manager-123');
    now += 61000;
    assert.equal((await fetchApplicantCount(job,{publicDetails:true})).status,'rate-limited');
    assert.equal((await fetchApplicantCount(job,{publicDetails:true})).status,'waiting');
    assert.equal(requests.length,3);
  } finally { globalThis.fetch=realFetch; Date.now=realNow; }
});

import {restoreSchedule,searchSchedule} from '../src/sources.js';
test('restart honors prior 20 minute cooldown across both feeds',async()=>{
  restoreSchedule({searchSchedule:{}});
  const at = new Date().toISOString();
  restoreSchedule({restScanLog:[{at,message:'HTTP 429 (cooling down 20m)'}]});
  assert.equal(searchSchedule().until,Date.parse(at)+1200000);
  const result=await collectJobsFromSources({includeKeywords:['Finance Manager']});
  for(const key of ['linkedin-riyadh','linkedin-saudi-rest']) assert.equal(result.sourceStatus[key].cooldown,true);
  assert.equal(result.sourceBatches.length,0);
});
