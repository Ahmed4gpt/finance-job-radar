import test from 'node:test';
import assert from 'node:assert/strict';
import {jobKey,restoreHistory,companyMatches} from '../src/history.js';
import {parseApplicantCount} from '../src/sources.js';
test('restore deduplicates LinkedIn IDs and preserves applied status',()=>{const s={jobs:[],seenIds:[]};const j={title:'Finance Manager',company:'Example',status:'applied',url:'https://sa.linkedin.com/jobs/view/finance-manager-123'};assert.equal(restoreHistory(s,[j]),1);assert.equal(restoreHistory(s,[j]),0);assert.equal(jobKey(s.jobs[0]),'linkedin:123');assert.equal(s.jobs[0].status,'applied');});
test('mute matching normalizes whitespace and casing',()=>assert.equal(companyMatches('EXAMPLE  LLC','example'),true));
test('applicant counts preserve qualified labels and unknowns',()=>{assert.equal(parseApplicantCount('<span class="num-applicants__caption">Over 200 applicants</span>'),'Over 200 applicants');assert.equal(parseApplicantCount('<html>no data</html>'),null);});
