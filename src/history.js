export function jobKey(job) {
  const m = String(job.url || job.id || '').match(/linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?(\d+)(?:[/?#]|$)/i);
  return m ? 'linkedin:' + m[1] : job.id;
}
export function companyMatches(company, target) {
  const norm = x => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return Boolean(norm(target)) && norm(company).includes(norm(target));
}
export function restoreHistory(state, records) {
  let restored = 0;
  for (const raw of records.slice(0, 500)) {
    if (!['applied','applied_before','hidden'].includes(raw.status) || !raw.title || !raw.company) continue;
    const key = jobKey(raw);
    if (!/^linkedin:\d+$/.test(key || '')) continue;
    const existing = state.jobs.find(j => jobKey(j) === key);
    const entry = { id: existing?.id || key, title: String(raw.title).slice(0,300), company: String(raw.company).slice(0,300), location: String(raw.location || 'Riyadh, Saudi Arabia').slice(0,200), url: 'https://www.linkedin.com/jobs/view/' + key.split(':')[1] + '/', source: 'LinkedIn', status: raw.status, matchedKeyword: String(raw.matchedKeyword || ''), foundAt: raw.foundAt || null, appliedAt: raw.appliedAt || null, appliedAtApproximate: Boolean(raw.appliedAtApproximate), updatedAt: raw.updatedAt || null };
    if (!existing?.publishedAt && typeof raw.publishedAt==='string' && /^\d{4}-\d{2}-\d{2}/.test(raw.publishedAt)) entry.publishedAt=raw.publishedAt.slice(0,35);
    if (['riyadh','rest','dubai'].includes(raw.searchRegion)) entry.searchRegion = raw.searchRegion;
    if (typeof raw.applicantCountAtApply === 'string') entry.applicantCountAtApply = raw.applicantCountAtApply.slice(0,100);
    if (raw.applicantCountAtApplyCheckedAt) entry.applicantCountAtApplyCheckedAt = raw.applicantCountAtApplyCheckedAt;
    if (existing) {
      if (existing.status === 'new' || (Date.parse(entry.updatedAt || '') > Date.parse(existing.updatedAt || ''))) { Object.assign(existing, entry); restored++; }
    } else { state.jobs.push(entry); restored++; }
    if (!state.seenIds.includes(entry.id)) state.seenIds.push(entry.id);
  }
  return restored;
}
