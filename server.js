import express from 'express';
import path from 'node:path';
import webpush from 'web-push';
import { matchJob } from './src/matcher.js';
import { collectJobsFromSources } from './src/sources.js';
import { initStore, isGistPersistenceEnabled, loadState, saveState } from './src/store.js';

const PORT = Number(process.env.PORT || 3456);
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:alerts@example.com';

let state = loadState();
webpush.setVapidDetails(VAPID_SUBJECT, state.vapidKeys.publicKey, state.vapidKeys.privateKey);

const app = express();
app.use(express.json({ limit: '512kb' }));
app.use(express.static(path.resolve(process.cwd(), 'public')));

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
    const { sourceStatus, sourceBatches } = await collectJobsFromSources(state.config);
    const seenSet = new Set(state.seenIds);
    const seededSet = new Set(state.seededSources);
    const newlyMatched = [];

    for (const batch of sourceBatches) {
      const isFirstSeed = !seededSet.has(batch.sourceKey);
      for (const job of batch.jobs) {
        if (!job.id || seenSet.has(job.id)) continue;
        seenSet.add(job.id);
        state.seenIds.push(job.id);

        const res = matchJob(job, state.config);
        if (!res.matched) continue;

        const entry = {
          ...job,
          status: 'new',
          matchedKeyword: res.matchedKeyword,
          foundAt: new Date().toISOString()
        };
        state.jobs.unshift(entry);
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
    const appliedJobs = uniqueJobs.filter((j) => j.status === 'applied');
    const nonAppliedJobs = uniqueJobs.filter((j) => j.status !== 'applied').slice(0, 250);
    state.jobs = [...appliedJobs, ...nonAppliedJobs];
    state.stats = {
      lastCheckAt: new Date().toISOString(),
      checksCount: (state.stats.checksCount || 0) + 1,
      lastNewCount: newlyMatched.length,
      sourceStatus
    };

    if (notify && newlyMatched.length > 0) {
      if (newlyMatched.length === 1) {
        const j = newlyMatched[0];
        await sendPushToAll({
          title: `${j.title}`,
          body: `${j.company} • ${j.location} (${j.source})`,
          url: j.url,
          tag: j.id
        });
      } else {
        const first = newlyMatched[0];
        await sendPushToAll({
          title: `${newlyMatched.length} New Finance Roles`,
          body: `${first.title} at ${first.company} + ${newlyMatched.length - 1} more`,
          url: '/',
          tag: `batch-${Date.now()}`
        });
      }
    }

    saveState(state);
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
  pollTimer = setTimeout(async () => {
    try {
      await runCheck({ notify: true });
    } catch (err) {
      console.error('Poll loop error:', err);
    } finally {
      scheduleNextPoll();
    }
  }, seconds * 1000);
}

app.get('/health', (_req, res) => {
  res.status(200).json({ ok: true });
});

app.get('/api/status', (_req, res) => {
  res.json({
    ok: true,
    persistence: isGistPersistenceEnabled() ? 'gist' : 'local',
    pollIntervalSeconds: state.config.pollIntervalSeconds,
    subscriptionCount: state.subscriptions.length,
    jobsCount: state.jobs.length,
    stats: state.stats
  });
});

app.get('/api/jobs', (_req, res) => {
  res.json({
    jobs: state.jobs,
    mutedCompanies: state.config.mutedCompanies || [],
    stats: state.stats,
    pollIntervalSeconds: state.config.pollIntervalSeconds,
    subscriptionCount: state.subscriptions.length
  });
});

app.patch('/api/jobs/:id', (req, res) => {
  const id = decodeURIComponent(req.params.id);
  const { status } = req.body || {};
  if (!['new', 'applied', 'hidden'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  const job = state.jobs.find((j) => j.id === id);
  if (!job) {
    return res.status(404).json({ error: 'Job not found' });
  }
  job.status = status;
  job.updatedAt = new Date().toISOString();
  if (status === 'applied') job.appliedAt = job.updatedAt;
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
    if ((j.company || '').toLowerCase() === target && j.status !== 'applied') {
      j.status = 'hidden';
      j.updatedAt = new Date().toISOString();
    }
  }
  saveState(state);
  res.json({ ok: true, mutedCompanies: state.config.mutedCompanies });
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
    body: 'Instant 30s push alerts are active on your iPhone.',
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
  state.config = {
    ...state.config,
    pollIntervalSeconds: Math.max(15, Number(next.pollIntervalSeconds || state.config.pollIntervalSeconds || 30)),
    includeKeywords: Array.isArray(next.includeKeywords) ? next.includeKeywords : state.config.includeKeywords,
    excludeKeywords: Array.isArray(next.excludeKeywords) ? next.excludeKeywords : state.config.excludeKeywords,
    locationKeywords: Array.isArray(next.locationKeywords) ? next.locationKeywords : state.config.locationKeywords,
    mutedCompanies: Array.isArray(next.mutedCompanies) ? next.mutedCompanies : state.config.mutedCompanies,
    enableLinkedInGuest:
      typeof next.enableLinkedInGuest === 'boolean' ? next.enableLinkedInGuest : state.config.enableLinkedInGuest,
    linkedInLocation:
      typeof next.linkedInLocation === 'string' && next.linkedInLocation.trim()
        ? next.linkedInLocation.trim()
        : state.config.linkedInLocation,
    enableRemotive: typeof next.enableRemotive === 'boolean' ? next.enableRemotive : state.config.enableRemotive,
    enableArbeitnow: typeof next.enableArbeitnow === 'boolean' ? next.enableArbeitnow : state.config.enableArbeitnow,
    greenhouseBoards: Array.isArray(next.greenhouseBoards) ? next.greenhouseBoards : state.config.greenhouseBoards,
    leverBoards: Array.isArray(next.leverBoards) ? next.leverBoards : state.config.leverBoards,
    ashbyBoards: Array.isArray(next.ashbyBoards) ? next.ashbyBoards : state.config.ashbyBoards,
    rssFeeds: Array.isArray(next.rssFeeds) ? next.rssFeeds : state.config.rssFeeds,
    adzuna: next.adzuna ? { ...state.config.adzuna, ...next.adzuna } : state.config.adzuna,
    serpapi: next.serpapi ? { ...state.config.serpapi, ...next.serpapi } : state.config.serpapi
  };
  saveState(state);
  scheduleNextPoll();
  res.json({ ok: true, config: state.config });
});

app.post('/api/check-now', async (_req, res) => {
  const result = await runCheck({ notify: true });
  res.json(result);
});

async function start() {
  state = await initStore();
  webpush.setVapidDetails(VAPID_SUBJECT, state.vapidKeys.publicKey, state.vapidKeys.privateKey);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Finance Radar listening on http://0.0.0.0:${PORT} (persistence=${isGistPersistenceEnabled() ? 'gist' : 'local'})`);
    runCheck({ notify: false })
      .catch((e) => console.error('Initial check error:', e))
      .finally(() => scheduleNextPoll());
  });
}

start();
