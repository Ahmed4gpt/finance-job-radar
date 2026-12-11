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
