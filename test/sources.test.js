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
