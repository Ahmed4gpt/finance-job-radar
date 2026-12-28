import {jobKey} from './history.js';
import {jobRegion} from '../public/job-region.js';

const saudi = ms => new Date(ms + 10800000).toISOString();
const stamp = s => typeof s==='string' && /T\d\d:\d\d/.test(s) && Number.isFinite(Date.parse(s)) && Date.parse(s)>0 && Date.parse(s)<253402290000000 ? saudi(Date.parse(s)) : '';
const validDay = s => typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;

export function observation(j) {
  const found=stamp(j.foundAt);
  const posted=j.publishedAt;
  const date=validDay(posted) ? posted : '';
  const exact=stamp(posted);
  // Older LinkedIn records sometimes used ingestion time as publishedAt.
  if (exact && (j.hasPostingTime || !/^LinkedIn/.test(j.source || ''))) return [exact.slice(0,10),Number(exact.slice(11,13)),'posted'];
  const age=String(j.publicPostedLabel || '').trim().match(/^(?:(\d+|a|an|one) (second|minute|hour)s? ago|just now)$/i);
  if(age && stamp(j.publicPostedCheckedAt)){
    const n=age[1] ? Number(age[1]) || 1 : 0;
    const scale={second:1000,minute:60000,hour:3600000}[age[2]?.toLowerCase()] || 0;
    if(n*scale<86400000){
      const estimate=saudi(Date.parse(j.publicPostedCheckedAt)-n*scale);
      if(!date || date===estimate.slice(0,10)) return [estimate.slice(0,10),Number(estimate.slice(11,13)),'estimated'];
    }
  }
  return [date || found.slice(0,10),found ? Number(found.slice(11,13)) : null,date?'detected':'fallback'];
}

// Compact ledger survives feed trimming. Status changes never count twice.
export function remember(state,jobs) {
  const ledger=state.analysisLedger ||= {};
  for(const j of jobs){
    const key=jobKey(j), region=jobRegion(j);
    if(!key || region==='unknown') continue;
    const id='j:'+key, old=ledger[id];
    if(old && !j.publicPostedLabel && !j.hasPostingTime && old[1]) continue;
    const obs=observation(j);
    if(!old || !old[1] || (['detected','fallback'].includes(old[3]) && ['estimated','posted'].includes(obs[2]))) ledger[id]=[region,...obs];
  }
}

// Join current application status by the same canonical ID used by remember().
// Status changes and restores should never rewrite the original posting time.
export function analysisRows(state) {
  const applied = new Set(state.jobs
    .filter(j => j.status === 'applied' || j.status === 'applied_before')
    .map(j => 'j:' + jobKey(j)));
  return Object.entries(state.analysisLedger || {}).map(([key,row]) => [...row,applied.has(key)]);
}
