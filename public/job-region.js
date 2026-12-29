export function jobRegion(job) {
  const loc = String(job.location || '').trim();
  if (/\bdubai\b|دبي/i.test(loc)) return 'dubai';
  if (job.searchRegion === 'dubai' || /united arab emirates|\buae\b|الإمارات/i.test(loc)) return 'unknown';
  if (/riyadh|الرياض|ar[- ]riyad/i.test(loc)) return 'riyadh';
  // Country-only listings belong in the national feed, unless Riyadh is explicitly named.
  if (/^(?:saudi arabia|kingdom of saudi arabia|ksa|السعودية|المملكة العربية السعودية)$/i.test(loc)) return 'rest';
  if (job.searchRegion === 'rest') {
    if (!loc || /^(?:remote|see posting)$/i.test(loc)) return 'unknown';
    return 'rest';
  }
  if (/saudi arabia|السعودية|\bksa\b/i.test(loc) && !/^(?:saudi arabia|ksa|السعودية|المملكة العربية السعودية)$/i.test(loc)) return 'rest';
  return 'riyadh';
}
