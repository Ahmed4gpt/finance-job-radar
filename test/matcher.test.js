import assert from 'node:assert/strict';
import test from 'node:test';
import { matchJob } from '../src/matcher.js';

const baseConfig = {
  locationKeywords: []
};

test('matches Finance Business Partner and Finance Manager synonyms', () => {
  const positives = [
    'Finance Business Partner',
    'Senior Finance Business Partner - Commercial',
    'Commercial Finance Manager',
    'Regional Finance Manager',
    'Finance Manager',
    'Business Finance Partner',
    'Group Finance Manager',
    'Head of Finance'
  ];

  for (const title of positives) {
    const res = matchJob({ title, location: 'Remote' }, baseConfig);
    assert.equal(res.matched, true, `Expected "${title}" to match`);
  }
});

test('strictly excludes FP&A roles even if combined with Manager or Business Partner', () => {
  const negatives = [
    'FP&A Manager',
    'Senior FP&A Manager',
    'FP&A Business Partner',
    'Finance Manager - FP&A',
    'Financial Planning & Analysis Manager',
    'Financial Planning and Analysis Business Partner',
    'FPNA Manager'
  ];

  for (const title of negatives) {
    const res = matchJob({ title, location: 'Remote' }, baseConfig);
    assert.equal(res.matched, false, `Expected "${title}" to be excluded`);
  }
});

test('respects location filter when configured', () => {
  const cfg = { locationKeywords: ['dubai', 'remote'] };
  assert.equal(matchJob({ title: 'Finance Manager', location: 'Dubai, UAE' }, cfg).matched, true);
  assert.equal(matchJob({ title: 'Finance Manager', location: 'London, UK' }, cfg).matched, false);
});

test('excludes muted companies', () => {
  const cfg = { mutedCompanies: ['Acme Recruiting'] };
  assert.equal(matchJob({ title: 'Finance Manager', company: 'Acme Recruiting LLC', location: 'Remote' }, cfg).matched, false);
  assert.equal(matchJob({ title: 'Finance Manager', company: 'Stripe', location: 'Remote' }, cfg).matched, true);
});


test('Kudu finance director and Riyadh location variants', () => {
  const cfg = { locationKeywords: ['riyadh', 'الرياض'] };
  for (const location of ['Riyadh, Saudi Arabia', 'Riyadh, Riyadh, Saudi Arabia', 'Riyadh Region', 'الرياض']) {
    for (const title of ['Finance Director', 'Director of Finance', 'Finance Leader', 'Financial Controller', 'Chief Financial Officer']) {
      assert.equal(matchJob({ title, location, company: 'Kudu' }, cfg).matched, true);
    }
  }
  assert.equal(matchJob({ title: 'Finance Director', location: 'Jeddah, Saudi Arabia' }, cfg).matched, false);
  assert.equal(matchJob({ title: 'Finance Director - FP&A', location: 'Riyadh' }, cfg).matched, false);
});


test('editable title list replaces default titles, supports Arabic, and can be empty', () => {
  const cfg = {includeKeywords:['Treasury Director','مدير مالي'],locationKeywords:['riyadh','الرياض']};
  assert.equal(matchJob({title:'Senior Treasury Director',location:'Riyadh'},cfg).matched,true);
  assert.equal(matchJob({title:'Finance Manager',location:'Riyadh'},cfg).matched,false);
  assert.equal(matchJob({title:'مدير مالي',location:'الرياض'},cfg).matched,true);
  assert.equal(matchJob({title:'Finance Manager',location:'Riyadh'},{...cfg,includeKeywords:[]}).matched,false);
});


test('editable exclusions override inclusion, are case insensitive and may be cleared', () => {
 const cfg={includeKeywords:['Finance Manager'],excludeKeywords:['Treasury'],locationKeywords:['riyadh']};
 const job={title:'Senior Finance Manager - TREASURY',location:'Riyadh'};
 assert.equal(matchJob(job,cfg).matched,false);
 assert.equal(matchJob(job,{...cfg,excludeKeywords:[]}).matched,true);
 assert.equal(matchJob({title:'Finance Manager - FP&A',location:'Riyadh'},cfg).matched,true);
 assert.equal(matchJob({title:'Finance Manager - FP&A',location:'Riyadh'},{...cfg,excludeKeywords:['fp&a']}).matched,false);
});
