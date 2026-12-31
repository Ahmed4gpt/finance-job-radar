import {titlePlan} from './title-variants.js';
import {drawAnalysis} from './analysis.js?v=8';
import { jobRegion } from './job-region.js?v=19';
const $ = (id) => document.getElementById(id);

const HANDOFF_KEY = 'finance-radar-link-mode-v2';
let linkMode = 'native';
try { const saved = localStorage.getItem(HANDOFF_KEY); if (['native','safari','original'].includes(saved)) linkMode = saved; } catch {}
function isIphoneOrIpad() {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function jobLinkAttributes(value, mode, ios) {
  const raw = String(value || '');
  if (ios && /^https:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/jobs\/view\//i.test(raw)) {
    const id = raw.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d+)(?:[/?#]|$)/i)?.[1];
    if (mode === 'native' && id) return {href:'linkedin://jobs/view/' + id, target:'_self'};
    if (mode === 'safari') return {href:'x-safari-' + raw,target:'_self'};
  }
  return {href:raw,target:'_blank'};
}

// Fallback for platforms that reject a native scheme in notificationclick.
const notificationJob = new URLSearchParams(location.search).get('notificationJob');
if (notificationJob && /^\d+$/.test(notificationJob)) {
  const url = 'https://www.linkedin.com/jobs/view/' + notificationJob + '/';
  const attrs = jobLinkAttributes(url, 'native', isIphoneOrIpad());
  const link = $('notificationJobLink');
  link.href = attrs.href;
  link.target = attrs.target;
  $('notificationJobBanner').classList.remove('hidden');
  history.replaceState(null, '', location.pathname);
}

let swReg = null;
let currentFilter = 'new';
let currentRegion = 'riyadh';
let latestJobsData = { jobs: [], stats: {}, pollIntervalSeconds: 30, subscriptionCount: 0 };

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

function isIosBrowserTab() {
  const ua = navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  return isIos && !isStandalone;
}

function timeAgo(iso) {
  if (!iso) return 'never';
  const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  return `${hr}h ago`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const HISTORY_KEY = 'finance-radar-history-v1';
function readHistory() { try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch { return []; } }
function backupHistory(jobs) {
  try {
    const map = new Map(readHistory().map(j => [j.id,j]));
    for (const j of jobs) { if (['applied','applied_before','hidden'].includes(j.status)) map.set(j.id,j); else map.delete(j.id); }
    localStorage.setItem(HISTORY_KEY, JSON.stringify([...map.values()]));
  } catch {}
}
async function restoreHistoryRecords(jobs) {
  const res = await fetch('/api/history/restore',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jobs})});
  if (!res.ok) throw new Error('History restore failed');
  return res.json();
}

let badgeSnapshot;
function sendBadge(message) {
  const worker = navigator.serviceWorker?.controller || swReg?.active;
  if (worker && message) worker.postMessage(message);
}
function syncBadge(jobs,started) {
  const active = [], closed = [];
  for (const job of jobs) {
    if (!job.badgeKey) continue;
    if (job.status === 'new' && jobRegion(job) !== 'unknown') active.push(job.badgeKey);
    else closed.push(job.badgeKey);
  }
  badgeSnapshot = {type:'badge-feed',active,closed,started};
  sendBadge(badgeSnapshot);
}
let unseenKeys = new Set();
function showUnseen() {
  for (const label of document.querySelectorAll('[data-unseen]')) {
    label.hidden = !unseenKeys.has(label.dataset.unseen);
  }
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange',() => sendBadge(badgeSnapshot));
  navigator.serviceWorker.addEventListener('message',event => {
    if (event.data?.type !== 'badge-state') return;
    unseenKeys = new Set(event.data.keys);
    showUnseen();
  });
  document.addEventListener('visibilitychange',() => {
    if (document.visibilityState === 'visible') refreshJobs().catch(() => {});
  });
}

let currentRegistration = '';
function syncAlerts() {
  (navigator.serviceWorker.controller || swReg?.active)?.postMessage({type:'register-alerts'});
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange',syncAlerts);
  navigator.serviceWorker.addEventListener('message',event => {
    if (event.data?.type === 'alert-registration') {
      currentRegistration = event.data.id;
      renderDelivery(latestJobsData.delivery);
    }
  });
}
function renderDelivery(delivery) {
  if (!delivery || !$('alertLog')) return;
  const label = id => (id === currentRegistration ? 'This device · ' : '') + id.slice(0,8);
  const time = at => new Date(at).toLocaleString('en-GB',{timeZone:'Asia/Riyadh'});
  const lines = delivery.registrations.map(r => label(r.id)+' · '+(r.ready ? 'Receipts enabled' : 'Awaiting app update'));
  if (!lines.length) lines.push('No active registrations');
  if (!delivery.alerts.length) lines.push('No new alerts recorded yet.');
  for (const a of delivery.alerts) {
    lines.push('',a.title+' · '+a.company,'Detected '+time(a.foundAt));
    if (!a.devices.length) lines.push('No registration at detection');
    for (const d of a.devices) {
      lines.push(label(d.id)+' · '+d.status);
      d.attempts.forEach((t,i) => lines.push((i ? 'Retry ' : 'Sent ')+time(t.sentAt)
        +(t.acceptedAt ? ' · Accepted '+time(t.acceptedAt) : t.error ? ' · Error '+t.error : '')));
      if (d.ackAt) lines.push('Display confirmed '+time(d.ackAt));
    }
  }
  $('alertLog').textContent = lines.join('\n');
}

function renderJobs(data) {
  renderDelivery(data.delivery);
  latestJobsData = data;
  if (!$('analysisView').classList.contains('hidden')) drawAnalysis(data.analysis);
  const { jobs: allJobs = [], stats = {}, pollIntervalSeconds = 30, subscriptionCount = 0 } = data;
  const jobs = allJobs.filter(j => jobRegion(j) === currentRegion);
  $('regionRiyadhCount').textContent = allJobs.filter(j => jobRegion(j) === 'riyadh' && (!j.status || j.status === 'new')).length;
  $('regionRestCount').textContent = allJobs.filter(j => jobRegion(j) === 'rest' && (!j.status || j.status === 'new')).length;
  $('regionDubaiCount').textContent = allJobs.filter(j => jobRegion(j) === 'dubai' && (!j.status || j.status === 'new')).length;
  const dubai = currentRegion === 'dubai';
  $('feedHeading').textContent = dubai ? 'LinkedIn Dubai' : currentRegion === 'rest' ? 'LinkedIn Rest of Saudi Arabia' : 'LinkedIn Riyadh';
  const newJobs = jobs.filter((j) => !j.status || j.status === 'new');
  const appliedJobs = jobs.filter((j) => j.status === 'applied');
  const beforeJobs = jobs.filter(j => j.status === 'applied_before');
  const hiddenJobs = jobs.filter((j) => j.status === 'hidden');

  $('countNew').textContent = String(newJobs.length);
  $('countApplied').textContent = String(appliedJobs.length);
  $('countBefore').textContent = String(beforeJobs.length);
  $('countHidden').textContent = String(hiddenJobs.length);
  $('jobCount').textContent = String(newJobs.length);

  const sources = Object.entries(stats.sourceStatus || {});
  const linkedIn = stats.sourceStatus?.[dubai ? 'linkedin-dubai' : currentRegion === 'rest' ? 'linkedin-saudi-rest' : 'linkedin-riyadh'];
  const wait = Math.ceil(((stats.searchSchedule?.until || 0) - Date.now())/60000);
  const scanStatus = linkedIn?.paused ? 'Monitoring paused' : wait > 0 ? 'Rate limited · retry in ' + wait + ' min' : linkedIn?.cooldown ? 'Waiting for next scan' : linkedIn?.ok ? 'LinkedIn · ' + linkedIn.count + ' found' : linkedIn ? 'LinkedIn error' : 'Connecting';
  const rss = sources.filter(([key]) => key.startsWith('rss:'));
  const rssErrors = rss.filter(([,value]) => !value.ok).length;
  $('statusLine').textContent = `${dubai ? 'Dubai' : 'Saudi'} search · ${(stats.searchSchedule?.intervalMs || 300000)/60000} min target · ${subscriptionCount} registration(s)`;
  $('sourceSummary').textContent = scanStatus + (rss.length ? ` · RSS ${rss.length-rssErrors}/${rss.length}` : '');
  const health = (dubai ? stats.dubaiScanHealth : currentRegion === 'rest' ? stats.restScanHealth : stats.scanHealth) || {};
  const sync = data.storageSync || {};
  const ping = stats.renderPing || {};
  const storageLabel = sync.mode === 'local' ? 'Local only' : sync.error ? 'Gist error' : sync.pending ? 'Gist syncing' : sync.lastWriteAt ? 'Gist saved' : sync.ready ? 'Gist loaded' : 'Gist unverified';
  $('monitorSummary').textContent = (health.paused ? 'Scan paused' : 'Last success: ' + timeAgo(health.lastSuccessAt)) + ' · ' + storageLabel;
  $('scanLog').textContent = (dubai ? stats.dubaiScanLog || [] : currentRegion === 'rest' ? stats.restScanLog || [] : stats.scanLog || []).map(e => new Date(e.at).toLocaleString('en-GB',{timeZone:'Asia/Riyadh'}) + ' · ' + String(e.type).toUpperCase() + '\n' + e.message).join('\n\n') || 'No diagnostic events recorded yet.';
  $('pingSummary').textContent = 'Last Render ping: ' + timeAgo(ping.lastPingAt) + (ping.lastPingSource ? ' (' + ping.lastPingSource + ')' : '');
  $('sourceDetails').textContent = [
    'Last successful scan: ' + (health.lastSuccessAt || 'Never'),
    'Last actual scan attempt: ' + (health.lastAttemptAt || 'Never'),
    'Last scan error: ' + (health.lastError || 'None recorded'),
    'Last Gist read: ' + (sync.lastReadAt || 'Never'),
    'Last Gist write: ' + (sync.lastWriteAt || 'Never'),
    'Gist status: ' + storageLabel,
    'Last Render ping: ' + (ping.lastPingAt || 'Never'),
    'Last identified cron-job.org ping: ' + (ping.lastCronPingAt || 'Never')
  ].join('\n') + '\n' + sources.map(([key,value],i) => {
    const name = key === 'linkedin-dubai' ? 'LinkedIn Dubai' : key === 'linkedin-riyadh' ? 'LinkedIn Riyadh' : key === 'linkedin-saudi-rest' ? 'LinkedIn Rest of Saudi Arabia' : 'RSS feed ' + (rss.findIndex(([k])=>k===key)+1);
    return name + ': ' + (value.paused ? 'Paused' : value.skipped ? 'Waiting for scan' : value.ok ? value.count + ' found' : String(value.error || 'Unavailable').replace(/https?:\/\/\S+/g,'[URL]').slice(0,160)) + (value.rejected ? ' · ' + Object.entries(value.rejected).map(([reason,count])=>reason+' '+count).join(', ') : '');
  }).join('\n');

  const filtered =
    currentFilter === 'applied' ? appliedJobs : currentFilter === 'applied_before' ? beforeJobs : currentFilter === 'hidden' ? hiddenJobs : newJobs;

  const list = $('jobsList');
  if (!filtered.length) {
    const emptyMsg =
      currentFilter === 'applied'
        ? 'No applied jobs yet. Tap "Mark Applied" on any role to track it here.'
        : currentFilter === 'applied_before'
          ? 'No previously applied reposts yet.'
          : currentFilter === 'hidden'
          ? 'No hidden/silenced jobs.'
          : `Watching ${dubai ? 'Dubai' : currentRegion === 'rest' ? 'the rest of Saudi Arabia' : 'Riyadh'}. New matching roles appear here automatically.`;
    list.innerHTML = `<div class="card muted">${emptyMsg}</div>`;
    return;
  }

  list.innerHTML = filtered
    .map((j) => {
      const isApplied = j.status === 'applied';
      const isBefore = j.status === 'applied_before';
      const isHidden = j.status === 'hidden';
      const publicDetails = data.publicJobDetails && j.source === 'LinkedIn' && !isHidden;
      const checkedText = j.applicantCountCheckedAt ? ' • checked ' + timeAgo(j.applicantCountCheckedAt) : '';
      return `
      <div class="job-card">
        <a class="job-link" data-badge-key="${escapeHtml(j.badgeKey)}" href="${escapeHtml(jobLinkAttributes(j.url, linkMode, isIphoneOrIpad()).href)}" target="${jobLinkAttributes(j.url, linkMode, isIphoneOrIpad()).target}" rel="noopener noreferrer">
          <div class="job-title"><small data-unseen="${escapeHtml(j.badgeKey)}" hidden style="color:#f35c67">● Unseen · </small>${escapeHtml(j.title)}</div>
          <div class="job-meta">
            <span>${escapeHtml(j.company)}</span>
            <span>• ${escapeHtml(j.location)}</span>
          </div>
          <div class="job-meta" style="margin-top:8px">
            <span class="tag">${escapeHtml(j.source)}</span>
            <span class="tag">Matched: ${escapeHtml(j.matchedKeyword || '')}</span>
            <span>${isApplied && j.appliedAt ? `Applied ${timeAgo(j.appliedAt)}` : timeAgo(j.foundAt || j.publishedAt)}</span>
          </div>
        </a>
        ${isApplied ? `<div class="job-meta" style="margin:8px 0">${j.applicantCountAtApply ? 'At application: '+escapeHtml(j.applicantCountAtApply)+'<br>' : ''}Latest: ${escapeHtml(j.applicantCountCurrent || 'Unavailable')}${j.applicantCountCheckedAt ? ' • ' + timeAgo(j.applicantCountCheckedAt) : ''}${j.applicantCountStatus && !['manual','available'].includes(j.applicantCountStatus) ? ' • ' + escapeHtml(j.applicantCountStatus) : ''}</div>` : ''}
        ${publicDetails && j.publicPostedLabel ? `<div class="job-meta">Posted: ${escapeHtml(j.publicPostedLabel)} (observed ${timeAgo(j.publicPostedCheckedAt)})</div>` : ''}
        ${publicDetails && !isApplied ? `<div class="job-meta">Applicants: ${escapeHtml(j.applicantCountCurrent || 'Not available yet')}${checkedText}${j.applicantCountStatus && !['manual','available'].includes(j.applicantCountStatus) ? ' • ' + escapeHtml(j.applicantCountStatus) : ''}</div>` : ''}
        <div class="job-actions">
          ${(isApplied || publicDetails) ? `<button type="button" class="action-btn" data-action="count" data-id="${escapeHtml(j.id)}">Refresh count</button>` : ''}
          <button type="button" class="action-btn ${isApplied ? 'is-applied' : ''}" data-action="status" data-status="${isApplied ? 'new' : 'applied'}" data-id="${escapeHtml(j.id)}">
            ${isApplied ? 'Applied ✓' : 'Mark Applied'}
          </button>
          ${!isApplied ? `<button type="button" class="action-btn ${isBefore ? 'is-applied' : ''}" data-action="status" data-status="${isBefore ? 'new' : 'applied_before'}" data-id="${escapeHtml(j.id)}">${isBefore ? 'Applied Before ✓' : 'Applied Before'}</button>` : ''}
          <button type="button" class="action-btn" data-action="status" data-status="${isHidden ? 'new' : 'hidden'}" data-id="${escapeHtml(j.id)}">
            ${isHidden ? 'Restore' : 'Silence'}
          </button>
          <button type="button" class="action-btn" data-action="mute" data-company="${escapeHtml(j.company)}">
            Mute Co.
          </button>
        </div>
      </div>`;
    })
    .join('');
  showUnseen();
}

let feedVersion = 0;
let feedToken = '';
async function refreshJobs() {
  const version = ++feedVersion;
  const started = Date.now();
  const res = await fetch('/api/jobs' + (feedToken ? '?since='+encodeURIComponent(feedToken) : ''));
  if (res.status === 204) {
    if (version === feedVersion) {
      syncBadge(latestJobsData.jobs,started);
      renderJobs(latestJobsData);
    }
    return;
  }
  if (!res.ok) return;
  const data = await res.json();
  if (version !== feedVersion) return;
  feedToken = res.headers.get('X-Feed-Version') || '';
  syncBadge(data.jobs || [],started);
  backupHistory(data.jobs || []);
  renderJobs(data);
}

async function updatePushUi() {
  if (isIosBrowserTab()) {
    $('iosInstallBanner').classList.remove('hidden');
  }

  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    $('alertStateTitle').textContent = 'Push Unavailable Here';
    $('alertStateSub').textContent = isIosBrowserTab()
      ? 'Add to Home Screen over HTTPS first to unlock iPhone alerts.'
      : 'Requires HTTPS (or localhost) in a supported browser.';
    $('enableAlertsBtn').disabled = true;
    return;
  }

  swReg = await navigator.serviceWorker.register('/sw.js');
  const existing = await swReg.pushManager.getSubscription();
  if (existing) {
    syncAlerts();
    $('alertStateTitle').textContent = 'Alerts Active';
    $('alertStateSub').textContent = 'Lock-screen push notifications enabled.';
    $('enableAlertsBtn').textContent = 'Re-sync';
    $('testAlertBtn').classList.remove('hidden');
  } else {
    $('alertStateTitle').textContent = 'Alerts Not Enabled';
    $('alertStateSub').textContent = 'Tap Enable Alerts to receive LinkedIn job alerts.';
  }
}

async function enableAlerts() {
  try {
    if (!swReg) swReg = await navigator.serviceWorker.register('/sw.js');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      $('alertStateSub').textContent = 'Notification permission denied in iPhone Settings.';
      return;
    }
    const { publicKey } = await (await fetch('/api/vapid-public-key')).json();
    const sub = await swReg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
    await fetch('/api/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sub.toJSON())
    });
    await updatePushUi();
    await refreshJobs();
  } catch (err) {
    $('alertStateSub').textContent = `Could not enable: ${err.message}`;
  }
}

function previewVariants() {
  const titles = $('jobTitles').value.split('\n').map(t=>t.trim()).filter(Boolean);
  const {added} = titlePlan(titles,$('titleVariants').checked);
  $('variantPreview').textContent = added.join('\n') || 'No additional titles';
}
$('jobTitles').addEventListener('input',previewVariants);
$('titleVariants').addEventListener('change',previewVariants);

let dubaiActive = false;
function syncDubai(enabled) {
  dubaiActive = enabled;
  $('dubaiToggle').checked = $('dubaiEnabled').checked = enabled;
  $('dubaiToggle').disabled = $('dubaiEnabled').disabled = false;
  $('dubaiTab').disabled = !enabled;
  if (!enabled && currentRegion === 'dubai') document.querySelector('[data-region="riyadh"]').click();
}

$('dubaiToggle').addEventListener('change', async () => {
  const enabled = $('dubaiToggle').checked;
  $('dubaiToggle').disabled = $('dubaiEnabled').disabled = true;
  $('dubaiMessage').textContent = 'Saving…';
  try {
    const res = await fetch('/api/config', {
      method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({dubaiEnabled:enabled})
    });
    if (!res.ok || (await res.json()).config?.dubaiEnabled !== enabled) throw Error('Save failed');
    syncDubai(enabled);
    $('dubaiMessage').textContent = enabled ? 'Dubai searches enabled.' : 'Dubai paused. History saved.';
    refreshJobs().catch(()=>{});
  } catch {
    syncDubai(dubaiActive);
    $('dubaiMessage').textContent = 'Could not confirm the change. Refresh to check Dubai status.';
  }
});

async function loadSettings() {
  const response = await fetch('/api/config', {cache:'no-store'});
  if (!response.ok) throw new Error('Could not load settings');
  const cfg = await response.json();
  $('pollIntervalSeconds').value = cfg.pollIntervalSeconds ?? 30;
  $('publicJobDetails').checked = cfg.publicJobDetails === true;
  $('mutedCompanies').value = (cfg.mutedCompanies || []).join(', ');
  $('jobTitles').value = (cfg.includeKeywords || []).join('\n');
  syncDubai(cfg.dubaiEnabled !== false);
  $('titleVariants').checked = cfg.titleVariants !== false;
  previewVariants();
  $('excludeTitles').value = (cfg.excludeKeywords || []).join('\n');
  $('rssFeeds').value = (cfg.rssFeeds || []).join('\n');
}

function splitCsv(val) {
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

$('enableAlertsBtn').addEventListener('click', enableAlerts);
$('testAlertBtn').addEventListener('click', async () => {
  const res = await fetch('/api/test-push', { method: 'POST' });
  const data = await res.json();
  $('alertStateSub').textContent = res.ok ? `Test sent to ${data.sent} registration(s).` : data.error;
});

$('checkNowBtn').addEventListener('click', async () => {
  $('checkNowBtn').disabled = true;
  $('checkNowBtn').textContent = 'Checking...';
  try {
    await fetch('/api/check-now', { method: 'POST' });
    await refreshJobs();
  } finally {
    $('checkNowBtn').disabled = false;
    $('checkNowBtn').textContent = 'Check Now';
  }
});

$('navFeed').addEventListener('click', () => {
  $('analysisView').classList.add('hidden');
  $('navAnalysis').classList.remove('active');
  $('feedView').classList.remove('hidden');
  $('settingsView').classList.add('hidden');
  $('navFeed').classList.add('active');
  $('navSettings').classList.remove('active');
});

function showSettings() {
  $('analysisView').classList.add('hidden');
  $('navAnalysis').classList.remove('active');
  $('settingsView').classList.remove('hidden');
  $('feedView').classList.add('hidden');
  $('navSettings').classList.add('active');
  $('navFeed').classList.remove('active');
}
$('navSettings').addEventListener('click', showSettings);
if (location.pathname === '/settings') showSettings();

function showAnalysis() {
  window.scrollTo(0,0);
  $('feedView').classList.add('hidden');
  $('settingsView').classList.add('hidden');
  $('analysisView').classList.remove('hidden');
  $('navFeed').classList.remove('active');
  $('navSettings').classList.remove('active');
  $('navAnalysis').classList.add('active');
  drawAnalysis(latestJobsData.analysis);
}
$('navAnalysis').addEventListener('click',showAnalysis);
if (['/analysis','/asher'].includes(location.pathname)) showAnalysis();

$('linkMode').value = linkMode;
$('linkMode').addEventListener('change', () => {
  linkMode = $('linkMode').value;
  try { localStorage.setItem(HANDOFF_KEY, linkMode); } catch {}
  renderJobs(latestJobsData);
});
$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    pollIntervalSeconds: Number($('pollIntervalSeconds').value) || 30,
    ...($('dubaiEnabled').disabled ? {} : {dubaiEnabled:$('dubaiEnabled').checked}),
    titleVariants: $('titleVariants').checked,
    publicJobDetails: $('publicJobDetails').checked,
    mutedCompanies: splitCsv($('mutedCompanies').value),
    includeKeywords: $('jobTitles').value.split('\n').map(s => s.trim()).filter(Boolean),
    excludeKeywords: $('excludeTitles').value.split('\n').map(s => s.trim()).filter(Boolean),
    rssFeeds: $('rssFeeds').value
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
  };
  const res = await fetch('/api/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  $('saveStatus').textContent = res.ok ? 'Saved! Running check...' : 'Failed to save';
  if (res.ok) {
    syncDubai((await res.json()).config.dubaiEnabled !== false);
    $('dubaiMessage').textContent = '';
    await fetch('/api/check-now', { method: 'POST' });
    await refreshJobs();
    $('saveStatus').textContent = 'Saved and scanned!';
  }
});

document.querySelectorAll('[data-region]').forEach(tab => tab.addEventListener('click', () => {
  currentRegion = tab.dataset.region;
  document.querySelectorAll('[data-region]').forEach(t => {t.classList.toggle('active', t === tab); t.setAttribute('aria-pressed', String(t === tab));});
  renderJobs(latestJobsData);
}));

document.querySelectorAll('[data-filter]').forEach((tab) => {
  tab.addEventListener('click', () => {
    currentFilter = tab.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach((t) => t.classList.toggle('active', t === tab));
    renderJobs(latestJobsData);
  });
});

$('jobsList').addEventListener('click', async (e) => {
  const key = e.target.closest('a[data-badge-key]')?.dataset.badgeKey;
  if (key) sendBadge({type:'badge-open',key});
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  btn.disabled = true;
  try {
    if (btn.dataset.action === 'status') {
      const response = await fetch(`/api/jobs/${encodeURIComponent(btn.dataset.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: btn.dataset.status })
      });
      if (!response.ok) throw new Error('Job update failed: ' + response.status);
    } else if (btn.dataset.action === 'count') {
      const response = await fetch(`/api/jobs/${encodeURIComponent(btn.dataset.id)}/applicant-count`, {method:'POST'});
      if (!response.ok) throw new Error('Count refresh failed');
    } else if (btn.dataset.action === 'mute') {
      const response = await fetch('/api/mute-company', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company: btn.dataset.company })
      });
      if (!response.ok) throw new Error('Mute failed: ' + response.status);
      await loadSettings();
    }
    await refreshJobs();
  } catch(err) { alert(err.message); } finally {
    btn.disabled = false;
  }
});

$('restoreHistoryBtn').addEventListener('click', async () => {
  try {
    const raw = $('historyImport').value.trim();
    const records = raw ? JSON.parse(raw) : readHistory();
    const result = await restoreHistoryRecords(records);
    $('historyStatus').textContent = `Restored ${result.restored} jobs.`;
    await refreshJobs();
  } catch(err) { $('historyStatus').textContent = err.message; }
});
$('exportHistoryBtn').addEventListener('click', () => { $('historyImport').value = JSON.stringify(readHistory(),null,2); });
try { const records = readHistory(); if (records.length) await restoreHistoryRecords(records); } catch {}
await Promise.allSettled([updatePushUi(), loadSettings(), refreshJobs()]);
setInterval(() => {
  if (document.visibilityState === 'visible') refreshJobs().catch(() => {});
}, 15000);
