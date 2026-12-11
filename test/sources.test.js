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
