import {createHash, randomUUID} from 'node:crypto';
import {jobKey} from './history.js';

export const registrationId = sub => createHash('sha256').update(String(sub.endpoint)).digest('hex').slice(0,12);
const lifetime = 15 * 60000;

export function enqueue(state, jobs) {
  state.alerts ||= [];
  for (const job of jobs) {
    const key = jobKey(job);
    if (state.alerts.some(a => a.key === key)) continue;
    job.badgeKey = key;
    state.alerts.unshift({key, title:job.title, company:job.company, foundAt:job.foundAt,
      devices:[...new Set(state.subscriptions.map(registrationId))].map(id => ({
        id, token:randomUUID(), attempts:[], status:'queued'
      }))});
  }
  state.alerts = state.alerts.filter((a,i) => i < 80 || Date.now()-Date.parse(a.foundAt)<lifetime);
}

export function history(state) {
  return {
    registrations:state.subscriptions.map(s => ({id:registrationId(s), ready:!!s.receipts})),
    alerts:(state.alerts || []).slice(0,80).map(({title,company,foundAt,devices}) => ({
      title, company, foundAt, devices:devices.map(({id,attempts,status,ackAt}) => ({id,attempts,status,ackAt}))
    }))
  };
}

export function acknowledge(state, token) {
  if (typeof token !== 'string' || !token) return false;
  for (const a of state.alerts || []) {
    const d = a.devices.find(d => d.token === token);
    if (!d || d.ackAt || !d.attempts.length) continue;
    d.ackAt = new Date().toISOString();
    d.status = 'confirmed';
    return true;
  }
  return false;
}

// Reserve each attempt before yielding so overlapping scans and ticks cannot double-send.
export async function dispatch(state, send, save, now = Date.now()) {
  const work = [];
  let changed = false;
  for (const a of state.alerts || []) {
    for (const d of a.devices) {
      if (d.ackAt || d.attempts.length >= 2 || d.stopped) continue;
      const last = d.attempts.at(-1);
      if (last && now - Date.parse(last.sentAt) < 60000) continue;
      const sub = state.subscriptions.find(s => registrationId(s) === d.id);
      const job = state.jobs.find(j => jobKey(j) === a.key);
      const remaining = Math.floor((Date.parse(a.foundAt)+lifetime-now)/1000);
      changed = true;
      if (!sub || job?.status !== 'new' || !(remaining > 0) || (last && !sub.receipts && !last.error)) {
        d.stopped = true;
        d.status = !sub ? 'removed' : job?.status !== 'new' ? 'cancelled' : remaining <= 0 ? 'expired' : 'receipt unavailable';
        continue;
      }
      const attempt = {sentAt:new Date(now).toISOString()};
      d.attempts.push(attempt);
      d.status = 'sending';
      const payload = JSON.stringify({title:job.title,body:job.company+' • '+job.location+' ('+job.source+')',
        url:job.url,badgeKey:job.badgeKey,tag:a.key,token:d.token,retry:!!last});
      work.push(async () => {
        let status = 'unconfirmed';
        try {
          await send(sub,payload,{urgency:'high',TTL:remaining,timeout:15000});
          attempt.acceptedAt = new Date().toISOString();
        } catch (err) {
          attempt.error = Number(err.statusCode) || 'network';
          status = 'failed';
          if ([404,410].includes(err.statusCode)) {
            state.subscriptions = state.subscriptions.filter(s => s.endpoint !== sub.endpoint);
            status = 'removed';
            d.stopped = true;
          }
          if (err.statusCode === 429) d.stopped = true;
        }
        if (!d.ackAt) d.status = status;
      });
    }
  }
  if (changed) save(state);
  if (work.length) {
    await Promise.all(work.map(fn => fn()));
    save(state);
  }
}
