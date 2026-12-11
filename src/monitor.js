export const STALE_MS = 20 * 60 * 1000;
export const REMINDER_MS = 60 * 60 * 1000;
export function scanHealth(previous = {}, status, paused, now = Date.now()) {
  const iso = new Date(now).toISOString();
  const next = {...previous, monitoringSince: previous.monitoringSince || iso, paused: Boolean(paused)};
  if (paused) return {...next, monitoringSince: iso, stale: false, warningSentAt: null};
  if (previous.paused) { next.monitoringSince = iso; next.lastSuccessAt = null; next.warningSentAt = null; }
  if (status && !status.skipped && !status.paused && !status.cooldown) {
    next.lastAttemptAt = iso;
    if (status.ok) { next.lastSuccessAt = iso; next.lastCount = status.count; next.lastError = null; }
    else next.lastError = status.error || 'Scan failed';
  }
  const baseline = Date.parse(next.lastSuccessAt || next.monitoringSince);
  next.stale = now - baseline >= STALE_MS;
  return next;
}
export function warningDue(health, now = Date.now()) {
  return health.stale && !health.paused && (!health.warningSentAt || now - Date.parse(health.warningSentAt) >= REMINDER_MS);
}
export function countWindowOpen({now, lastRequest, nextScan, backoffUntil, busy, lastSuccessAt}) {
  return !busy && now >= backoffUntil && now-lastRequest >= 60000 && nextScan-now >= 90000 && Boolean(lastSuccessAt) && now-Date.parse(lastSuccessAt) < STALE_MS;
}
export function classifyPing(method, path, userAgent) {
  if (!['GET','HEAD'].includes(method)) return null;
  if (/cron-job\.org/i.test(userAgent || '')) return 'cron';
  if (path === '/health') return 'health';
  return null;
}

// Bounded, persistent diagnostic history. Never sends push notifications.
export function appendScanLog(log, previous = {}, health, status, now = Date.now()) {
  const entries = Array.isArray(log) ? log : [];
  const added = [];
  const at = new Date(now).toISOString();
  const record = (type, message) => added.push({at,type,message});
  if (health.paused !== Boolean(previous.paused)) {
    record(health.paused ? 'paused' : 'resumed', health.paused ? 'LinkedIn monitoring paused.' : 'LinkedIn monitoring resumed.');
  }
  if (!health.paused) {
    if (status && !status.ok && !status.skipped && !status.cooldown && !status.paused) {
      record('error', String(status.error || 'LinkedIn scan failed').slice(0,240));
    }
    if (health.stale && !previous.stale) record('delayed', 'No successful LinkedIn scan for at least 20 minutes.');
    if (previous.stale && !health.stale && status?.ok && !status.skipped && !status.paused) record('recovered', 'LinkedIn scans recovered.');
  }
  return [...added.reverse(), ...entries].slice(0,200);
}
