import {feedResponse} from './src/bandwidth.js';
import {enqueue, history, acknowledge, dispatch, registrationId} from './src/alerts.js';
import {remember,analysisRows} from './src/analysis.js';
import {report} from './src/timing.js';
import express from 'express';
import { jobRegion } from './public/job-region.js';
import path from 'node:path';
import webpush from 'web-push';
import { matchJob, normalizeJobTitles } from './src/matcher.js';
import { jobKey, companyMatches, restoreHistory } from './src/history.js';
import { nextSlot, restoreSchedule, searchSchedule, collectJobsFromSources, linkedInSearchKeyword, fetchApplicantCount } from './src/sources.js';
import { scanHealth, appendScanLog, classifyPing } from './src/monitor.js';
import { initStore, isGistPersistenceEnabled, loadState, saveState, getPersistenceStatus } from './src/store.js';

const PORT = Number(process.env.PORT || 3456);
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:alerts@example.com';

let state = loadState();
webpush.setVapidDetails(VAPID_SUBJECT, state.vapidKeys.publicKey, state.vapidKeys.privateKey);

const app = express();
app.use(express.json({ limit: '512kb' }));
app.use((req,res,next) => {
  const kind = classifyPing(req.method, req.path, req.get('user-agent'));
  if (kind) {
    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        const now = new Date().toISOString();
        state.stats.renderPing = {...state.stats.renderPing, lastPingAt:now, lastPingSource:kind};
        if (kind === 'cron') state.stats.renderPing.lastCronPingAt = now;
      }
    });
  }
  next();
});
// Always revalidate application HTML and scripts, including installed iPhone PWAs.
app.use((req,res,next) => {
  if (req.path === '/' || req.path === '/index.html' || req.path === '/settings' || req.path === '/analysis' || req.path === '/asher' || req.path.endsWith('.js') || req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control','no-store, max-age=0, must-revalidate');
  }
  next();
});
app.get(['/settings','/analysis','/asher'], (_req,res) => res.sendFile(path.resolve(process.cwd(),'public/index.html')));
app.use(express.static(path.resolve(process.cwd(), 'public'), {etag:false,lastModified:false,setHeaders(res,file) {
  if (/\.(html|js)$/.test(file)) res.setHeader('Cache-Control','no-store, max-age=0, must-revalidate');
}}));

let isChecking = false;
let pollTimer = null;


async function sendPushToAll(payloadObj) {
  if (!state.subscriptions.length) return { sent: 0, removed: 0 };
  const payload = JSON.stringify(payloadObj);
  const deadEndpoints = new Set();
  let sent = 0;

  await Promise.all(
    state.subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(sub, payload);
        sent += 1;
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) {
          deadEndpoints.add(sub.endpoint);
        } else {
          console.error('Push failed:', err.statusCode || err.message);
        }
      }
    })
  );

  if (deadEndpoints.size > 0) {
    state.subscriptions = state.subscriptions.filter((s) => !deadEndpoints.has(s.endpoint));
  }
  return { sent, removed: deadEndpoints.size };
}

export async function runCheck({ notify = true } = {}) {
  if (isChecking) return { skipped: true };
  isChecking = true;
  try {
    const { sourceStatus, sourceBatches, measurement, dubaiMeasurement } = await collectJobsFromSources(state.config);
    if (measurement) state.searchMeasurements = [...(state.searchMeasurements || []),measurement].slice(-3500);
    const seenSet = new Set(state.seenIds);
    const existingKeys = new Set(state.jobs.map(jobKey));
    const seededSet = new Set(state.seededSources);
    const newlyMatched = [];

    for (const batch of sourceBatches) {
      const isFirstSeed = !seededSet.has(batch.sourceKey);
      for (const job of batch.jobs) {
        if (!job.id || seenSet.has(job.id) || existingKeys.has(jobKey(job))) continue;
        const res = matchJob(job, state.config);
        if (!res.matched) {
          const status = sourceStatus[batch.sourceKey];
          status.rejected ||= {};
          const reason = res.reason.split(':')[0];
          status.rejected[reason] = (status.rejected[reason] || 0) + 1;
          continue;
        }
        seenSet.add(job.id);
        state.seenIds.push(job.id);

        const entry = {
          ...job,
          status: 'new',
          matchedKeyword: res.matchedKeyword,
          foundAt: new Date().toISOString()
        };
        remember(state,[entry]);
        state.jobs.unshift(entry);
        existingKeys.add(jobKey(entry));
        // Only push-alert for jobs discovered after a source's initial baseline seed
        if (!isFirstSeed) {
          newlyMatched.push(entry);
        }
      }
      if (isFirstSeed) {
        seededSet.add(batch.sourceKey);
        state.seededSources.push(batch.sourceKey);
      }
    }

    // Re-sort stored jobs newest first and deduplicate by id (keep all applied jobs)
    const uniqueJobs = [];
    const jobIds = new Set();
    for (const j of state.jobs) {
      if (!jobIds.has(j.id)) {
        jobIds.add(j.id);
        uniqueJobs.push(j);
      }
    }
    const appliedJobs = uniqueJobs.filter((j) => ['applied','applied_before'].includes(j.status));
    const pending = uniqueJobs.filter(j => !['applied','applied_before'].includes(j.status));
    const nonAppliedJobs = ['riyadh','rest','dubai','unknown'].flatMap(region => pending.filter(j => jobRegion(j) === region).slice(0,250));
    state.jobs = [...appliedJobs, ...nonAppliedJobs];
    const previousHealth = state.stats.scanHealth || {};
    const previousRestHealth = state.stats.restScanHealth || {};
    const restHealth = scanHealth(previousRestHealth, sourceStatus['linkedin-saudi-rest'], state.config.includeKeywords?.length === 0);
    const restLog = appendScanLog(state.stats.restScanLog, previousRestHealth, restHealth, sourceStatus['linkedin-saudi-rest']);
    const health = scanHealth(previousHealth, sourceStatus['linkedin-riyadh'], state.config.includeKeywords?.length === 0);
    const previousDubai = state.stats.dubaiScanHealth || {};
    const dubaiStatus = sourceStatus['linkedin-dubai'];
    const dubaiHealth = scanHealth(previousDubai,dubaiStatus,!state.config.dubaiEnabled || !state.config.includeKeywords?.length);
    const idle = !dubaiMeasurement && !measurement && !sourceBatches.length &&
      Object.values(sourceStatus).every(s => s.skipped || s.cooldown);
    if (idle && dubaiHealth.paused === previousDubai.paused && dubaiHealth.stale === previousDubai.stale &&
        health.stale === previousHealth.stale && health.paused === previousHealth.paused &&
        restHealth.stale === previousRestHealth.stale && restHealth.paused === previousRestHealth.paused) {
      return {skipped:true,newMatches:0,totalJobs:state.jobs.length,stats:state.stats};
    }
    state.stats = {
      ...state.stats,
      searchSchedule: searchSchedule(),
      scanHealth: health,
      restScanHealth: restHealth,
      restScanLog: restLog,
      dubaiScanHealth: dubaiHealth,
      dubaiScanLog: appendScanLog(state.stats.dubaiScanLog,previousDubai,dubaiHealth,dubaiStatus),
      dubaiMeasurement: dubaiMeasurement || state.stats.dubaiMeasurement,
      scanLog: appendScanLog(state.stats.scanLog, previousHealth, health, sourceStatus['linkedin-riyadh']),
      lastCheckAt: new Date().toISOString(),
      checksCount: (state.stats.checksCount || 0) + 1,
      lastNewCount: newlyMatched.length,
      sourceStatus: {...state.stats.sourceStatus, ...Object.fromEntries(Object.entries(sourceStatus).filter(([key,value]) => !value.skipped || value.paused || !state.stats.sourceStatus?.[key]))}
    };

    if (notify && newlyMatched.length) {
      enqueue(state,newlyMatched);
      saveState(state);
      flushAlerts();
    } else saveState(state);
    return {
      skipped: false,
      newMatches: newlyMatched.length,
      totalJobs: state.jobs.length,
      stats: state.stats
    };
  } finally {
    isChecking = false;
  }
}

function scheduleNextPoll() {
  if (pollTimer) clearTimeout(pollTimer);
  const seconds = Math.max(15, Number(state.config.pollIntervalSeconds || 30));
  const remaining = nextSlot(state.config.dubaiEnabled).at - Date.now();
  const delay = remaining > 0 && state.config.includeKeywords?.length
    ? Math.min(seconds * 1000, remaining) : seconds * 1000;
  pollTimer = setTimeout(async () => {
    try {
      await runCheck({ notify: true });
    } catch (err) {
      console.error('Poll loop error:', err);
    } finally {
      scheduleNextPoll();
    }
  }, delay);
}

app.get('/health', (_req, res) => {
  res.status(200).json({ ok: true });
});

app.get('/api/search-timing', (_req,res) => {
  const {until,next} = searchSchedule();
  res.json({...report(state.searchMeasurements || []),scheduledAfter:new Date(Math.max(until,next,Date.now())).toISOString()});
});

app.get('/api/status', (_req, res) => {
  res.json({
    ok: true,
    persistence: isGistPersistenceEnabled() ? 'gist' : 'local',
    storageSync: getPersistenceStatus(),
    pollIntervalSeconds: state.config.pollIntervalSeconds,
    subscriptionCount: state.subscriptions.length,
    jobsCount: state.jobs.length,
    stats: state.stats
  });
});

app.get('/api/jobs', (req, res) => {
  const gzip = req.acceptsEncodings('gzip','identity') === 'gzip';
  const {version,body} = feedResponse({
    delivery: history(state),
    jobs: state.jobs,
    analysis: analysisRows(state),
    publicJobDetails: state.config.publicJobDetails === true,
    storageSync: getPersistenceStatus(),
    mutedCompanies: state.config.mutedCompanies || [],
    stats: state.stats,
    pollIntervalSeconds: state.config.pollIntervalSeconds,
    subscriptionCount: state.subscriptions.length
  },req.query.since,gzip);
  res.vary('Accept-Encoding');
  res.set('X-Feed-Version',version);
  if (!body) return res.status(204).end();
  if (gzip) res.set('Content-Encoding','gzip');
  res.type('json').send(body);
});

async function updateApplicantCount(job, atApply) {
  const result = await fetchApplicantCount(job, {publicDetails:state.config.publicJobDetails === true});
  if (result.postedLabel) {
    job.publicPostedLabel = result.postedLabel;
    job.publicPostedCheckedAt = result.postedCheckedAt;
    remember(state,[job]);
  }
  state.stats.searchSchedule = searchSchedule();
  job.applicantCountStatus = result.status;
  if (result.status !== 'waiting') job.applicantCountAttemptAt = new Date().toISOString();
  if (result.status === 'available') {
    job.applicantCountCurrent = result.label;
    job.applicantCountCheckedAt = result.checkedAt;
    if (atApply && job.status === 'applied') {
      job.applicantCountAtApply = result.label;
      job.applicantCountAtApplyCheckedAt = result.checkedAt;
    }
  }
  return result;
}

app.patch('/api/jobs/:id', async (req, res) => {
  const id = req.params.id;
  const { status } = req.body || {};
  if (!['new', 'applied', 'applied_before', 'hidden'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  const job = state.jobs.find((j) => j.id === id);
  if (!job) {
    return res.status(404).json({ error: 'Job not found' });
  }
  const wasApplied = job.status === 'applied';
  job.status = status;
  job.updatedAt = new Date().toISOString();
  if (status === 'applied' && !wasApplied) {
    job.appliedAt = job.updatedAt;
    job.appliedAtApproximate = false;
    job.applicantCountAtApply = null;
    job.applicantCountAtApplyCheckedAt = null;
    saveState(state);
    job.applicantCountStatus = 'manual';
  }
  saveState(state);
  res.json({ ok: true, job });
});

app.post('/api/mute-company', (req, res) => {
  const company = String(req.body?.company || '').trim();
  if (!company) return res.status(400).json({ error: 'Company required' });
  const list = state.config.mutedCompanies || [];
  if (!list.some((c) => c.toLowerCase() === company.toLowerCase())) {
    list.push(company);
    state.config.mutedCompanies = list;
  }
  const target = company.toLowerCase();
  for (const j of state.jobs) {
    if (companyMatches(j.company, target) && !['applied','applied_before'].includes(j.status)) {
      j.status = 'hidden';
      j.updatedAt = new Date().toISOString();
    }
  }
  saveState(state);
  res.json({ ok: true, mutedCompanies: state.config.mutedCompanies });
});

app.post('/api/history/restore', (req, res) => {
  if (!Array.isArray(req.body?.jobs)) return res.status(400).json({error:'Jobs array required'});
  const restored = restoreHistory(state, req.body.jobs);
  if (restored) { remember(state,state.jobs); saveState(state); }
  res.json({ok:true, restored});
});

app.post('/api/jobs/:id/applicant-count', async (req,res) => {
  const job = state.jobs.find(j => j.id === req.params.id);
  if (!job) return res.status(404).json({error:'Job not found'});
  if (job.status !== 'applied' && !state.config.publicJobDetails) return res.status(400).json({error:'Experimental public details disabled'});
  const result = await updateApplicantCount(job, false);
  saveState(state);
  res.json({ok:true, ...result});
});

app.get('/api/vapid-public-key', (_req, res) => {
  res.json({ publicKey: state.vapidKeys.publicKey });
});

app.post('/api/subscribe', (req, res) => {
  const sub = req.body;
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
    return res.status(400).json({ error: 'Invalid push subscription object' });
  }
  const exists = state.subscriptions.some((s) => s.endpoint === sub.endpoint);
  if (!exists) {
    state.subscriptions.push(sub);
    saveState(state);
  }
  res.json({ ok: true, subscriptionCount: state.subscriptions.length });
});

app.post('/api/unsubscribe', (req, res) => {
  const { endpoint } = req.body || {};
  if (endpoint) {
    state.subscriptions = state.subscriptions.filter((s) => s.endpoint !== endpoint);
    saveState(state);
  }
  res.json({ ok: true, subscriptionCount: state.subscriptions.length });
});

app.post('/api/test-push', async (_req, res) => {
  if (!state.subscriptions.length) {
    return res.status(400).json({ error: 'No iPhone/browser subscription registered yet.' });
  }
  const result = await sendPushToAll({
    title: 'Finance Business Partner — Test Alert',
    body: 'Push notifications are active.',
    url: '/',
    tag: 'test-alert'
  });
  saveState(state);
  res.json({ ok: true, ...result });
});

app.get('/api/config', (_req, res) => {
  res.json(state.config);
});

app.put('/api/config', async (req, res) => {
  const next = req.body || {};
  if (next.includeKeywords !== undefined && (!Array.isArray(next.includeKeywords) || next.includeKeywords.some(v => typeof v !== 'string' || v.trim().length > 150))) return res.status(400).json({error:'Each job title must be a line of up to 150 characters.'});
  if (next.excludeKeywords !== undefined && (!Array.isArray(next.excludeKeywords) || next.excludeKeywords.some(v => typeof v !== 'string' || v.trim().length > 150))) return res.status(400).json({error:'Each exclusion must be a line of up to 150 characters.'});
  state.config = {
    ...state.config,
    dubaiEnabled: typeof next.dubaiEnabled === 'boolean' ? next.dubaiEnabled : state.config.dubaiEnabled,
    titleVariants: typeof next.titleVariants === 'boolean' ? next.titleVariants : state.config.titleVariants !== false,
    publicJobDetails: typeof next.publicJobDetails === 'boolean' ? next.publicJobDetails : state.config.publicJobDetails,
    excludeKeywords: Array.isArray(next.excludeKeywords) ? normalizeJobTitles(next.excludeKeywords) : state.config.excludeKeywords,
    includeKeywords: Array.isArray(next.includeKeywords) ? normalizeJobTitles(next.includeKeywords) : state.config.includeKeywords,
    pollIntervalSeconds: Math.max(15, Number(next.pollIntervalSeconds || state.config.pollIntervalSeconds || 30)),
    mutedCompanies: Array.isArray(next.mutedCompanies) ? next.mutedCompanies : state.config.mutedCompanies,
    rssFeeds: Array.isArray(next.rssFeeds) ? next.rssFeeds.filter(u => typeof u === 'string' && !linkedInSearchKeyword(u)) : state.config.rssFeeds,
    linkedInSearchUrls: Array.isArray(next.linkedInSearchUrls) ? next.linkedInSearchUrls.filter(u => typeof u === 'string' && linkedInSearchKeyword(u)) : state.config.linkedInSearchUrls
  };
  saveState(state);
  scheduleNextPoll();
  res.json({ ok: true, config: state.config });
});

app.post('/api/check-now', async (_req, res) => {
  const result = await runCheck({ notify: true });
  res.json(result);
});

function flushAlerts() {
  dispatch(state,(...args) => webpush.sendNotification(...args),saveState)
    .catch(() => console.error('Alert dispatch failed'));
}

app.post('/api/alerts/register', (req,res) => {
  const sub = state.subscriptions.find(s => s.endpoint === req.body?.endpoint);
  if (!sub) return res.sendStatus(404);
  if (!sub.receipts) {
    sub.receipts = true;
    saveState(state);
  }
  res.json({id:registrationId(sub)});
});

app.post('/api/alerts/ack', (req,res) => {
  if (acknowledge(state,req.body?.token)) saveState(state);
  res.sendStatus(204);
});

async function start() {
  state = await initStore();
  remember(state,state.jobs);
  restoreSchedule(state.stats);
  webpush.setVapidDetails(VAPID_SUBJECT, state.vapidKeys.publicKey, state.vapidKeys.privateKey);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Finance Radar listening on http://0.0.0.0:${PORT} (persistence=${isGistPersistenceEnabled() ? 'gist' : 'local'})`);
    flushAlerts();
    setInterval(flushAlerts, 5000);
    runCheck({ notify: true })
      .catch((e) => console.error('Initial check error:', e))
      .finally(() => scheduleNextPoll());
  });
}

start();
