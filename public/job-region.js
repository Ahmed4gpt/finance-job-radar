export function jobRegion(job) {
  const loc = String(job.location || '').trim();
  if (/riyadh|الرياض|ar[- ]riyad/i.test(loc)) return 'riyadh';
  if (job.searchRegion === 'rest') {
    if (!loc || /^(?:saudi arabia|ksa|السعودية|المملكة العربية السعودية|remote|see posting)$/i.test(loc)) return 'unknown';
    return 'rest';
  }
  if (/saudi arabia|السعودية|\bksa\b/i.test(loc) && !/^(?:saudi arabia|ksa|السعودية|المملكة العربية السعودية)$/i.test(loc)) return 'rest';
  return 'riyadh';
}
