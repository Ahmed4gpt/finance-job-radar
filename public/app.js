import { jobRegion } from './job-region.js?v=18';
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

function renderJobs(data) {
  latestJobsData = data;
  const { jobs: allJobs = [], stats = {}, pollIntervalSeconds = 30, subscriptionCount = 0 } = data;
  const jobs = allJobs.filter(j => jobRegion(j) === currentRegion);
  $('regionRiyadhCount').textContent = allJobs.filter(j => jobRegion(j) === 'riyadh' && (!j.status || j.status === 'new')).length;
  $('regionRestCount').textContent = allJobs.filter(j => jobRegion(j) === 'rest' && (!j.status || j.status === 'new')).length;
  $('feedHeading').textContent = currentRegion === 'rest' ? 'LinkedIn Rest of Saudi Arabia' : 'LinkedIn Riyadh';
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
  const linkedIn = stats.sourceStatus?.[currentRegion === 'rest' ? 'linkedin-saudi-rest' : 'linkedin-riyadh'];
  const wait = Math.ceil(((stats.searchSchedule?.until || 0) - Date.now())/60000);
  const scanStatus = linkedIn?.paused ? 'Monitoring paused' : wait > 0 ? 'Rate limited · retry in ' + wait + ' min' : linkedIn?.cooldown ? 'Waiting for next scan' : linkedIn?.ok ? 'LinkedIn · ' + linkedIn.count + ' found' : linkedIn ? 'LinkedIn error' : 'Connecting';
  const rss = sources.filter(([key]) => key.startsWith('rss:'));
  const rssErrors = rss.filter(([,value]) => !value.ok).length;
  $('statusLine').textContent = `Saudi search · ${(stats.searchSchedule?.intervalMs || 300000)/60000} min target · ${subscriptionCount} device(s)`;
  $('sourceSummary').textContent = scanStatus + (rss.length ? ` · RSS ${rss.length-rssErrors}/${rss.length}` : '');
  const health = (currentRegion === 'rest' ? stats.restScanHealth : stats.scanHealth) || {};
  const sync = data.storageSync || {};
  const ping = stats.renderPing || {};
  const storageLabel = sync.mode === 'local' ? 'Local only' : sync.error ? 'Gist error' : sync.pending ? 'Gist syncing' : sync.lastWriteAt ? 'Gist saved' : sync.ready ? 'Gist loaded' : 'Gist unverified';
  $('monitorSummary').textContent = (health.paused ? 'Scan paused' : 'Last success: ' + timeAgo(health.lastSuccessAt)) + ' · ' + storageLabel;
  $('scanLog').textContent = (currentRegion === 'rest' ? stats.restScanLog || [] : stats.scanLog || []).map(e => new Date(e.at).toLocaleString('en-GB',{timeZone:'Asia/Riyadh'}) + ' · ' + String(e.type).toUpperCase() + '\n' + e.message).join('\n\n') || 'No diagnostic events recorded yet.';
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
    const name = key === 'linkedin-riyadh' ? 'LinkedIn Riyadh' : key === 'linkedin-saudi-rest' ? 'LinkedIn Rest of Saudi Arabia' : 'RSS feed ' + (rss.findIndex(([k])=>k===key)+1);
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
          : `Watching ${currentRegion === 'rest' ? 'the rest of Saudi Arabia' : 'Riyadh'}. New matching roles appear here automatically.`;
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
        <a class="job-link" href="${escapeHtml(jobLinkAttributes(j.url, linkMode, isIphoneOrIpad()).href)}" target="${jobLinkAttributes(j.url, linkMode, isIphoneOrIpad()).target}" rel="noopener noreferrer">
          <div class="job-title">${escapeHtml(j.title)}</div>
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
}

async function refreshJobs() {
  const res = await fetch('/api/jobs');
  if (!res.ok) return;
  const data = await res.json();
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
    $('alertStateTitle').textContent = 'Alerts Active';
    $('alertStateSub').textContent = 'Lock-screen push notifications enabled.';
    $('enableAlertsBtn').textContent = 'Re-sync';
    $('testAlertBtn').classList.remove('hidden');
  } else {
    $('alertStateTitle').textContent = 'Alerts Not Enabled';
    $('alertStateSub').textContent = 'Tap Enable Alerts to receive Riyadh LinkedIn pushes.';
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

async function loadSettings() {
  const response = await fetch('/api/config', {cache:'no-store'});
  if (!response.ok) throw new Error('Could not load settings');
  const cfg = await response.json();
  $('pollIntervalSeconds').value = cfg.pollIntervalSeconds ?? 30;
  $('publicJobDetails').checked = cfg.publicJobDetails === true;
  $('mutedCompanies').value = (cfg.mutedCompanies || []).join(', ');
  $('jobTitles').value = (cfg.includeKeywords || []).join('\n');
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
  $('alertStateSub').textContent = res.ok ? `Test sent to ${data.sent} device(s).` : data.error;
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
  $('asherView').classList.add('hidden');
  $('navAsher').classList.remove('active');
  $('feedView').classList.remove('hidden');
  $('settingsView').classList.add('hidden');
  $('navFeed').classList.add('active');
  $('navSettings').classList.remove('active');
});

function showSettings() {
  $('asherView').classList.add('hidden');
  $('navAsher').classList.remove('active');
  $('settingsView').classList.remove('hidden');
  $('feedView').classList.add('hidden');
  $('navSettings').classList.add('active');
  $('navFeed').classList.remove('active');
}
$('navSettings').addEventListener('click', showSettings);
if (location.pathname === '/settings') showSettings();

let asherLoaded = false;
let xWidgetPromise;
function loadXWidget() {
  if (window.twttr?.widgets?.createTimeline) return Promise.resolve(window.twttr);
  if (!xWidgetPromise) xWidgetPromise = new Promise((resolve,reject) => {
    const script = document.createElement('script');
    script.src = 'https://platform.twitter.com/widgets.js';
    script.async = true;
    const timeout = setTimeout(() => reject(new Error('X widget unavailable')), 15000);
    script.onerror = () => {clearTimeout(timeout);reject(new Error('X widget unavailable'));};
    script.onload = () => {
      if (window.twttr?.ready) window.twttr.ready(api => {clearTimeout(timeout);resolve(api);});
      else {clearTimeout(timeout);reject(new Error('X widget unavailable'));}
    };
    document.head.appendChild(script);
  }).catch(err => {xWidgetPromise = null;throw err;});
  return xWidgetPromise;
}
async function refreshAsher() {
  const status = $('asherXStatus');
  const target = $('asherTimeline');
  $('asherRefresh').disabled = true;
  status.textContent = 'Loading official X timeline…';
  try {
    const api = await loadXWidget();
    target.replaceChildren();
    const widget = await api.widgets.createTimeline({sourceType:'profile',screenName:'aalshirian'},target,{theme:'dark',height:650,dnt:true});
    if (!widget) throw new Error('Timeline unavailable');
    status.textContent = 'X timeline widget loaded; content availability is controlled by X.';
    asherLoaded = true;
  } catch {
    target.textContent = 'X timeline unavailable. Use the original profile link below.';
    status.textContent = 'Could not load the X widget.';
    asherLoaded = false;
  } finally {$('asherRefresh').disabled = false;}
}
function showAsher() {
  $('feedView').classList.add('hidden');
  $('settingsView').classList.add('hidden');
  $('asherView').classList.remove('hidden');
  $('navFeed').classList.remove('active');
  $('navSettings').classList.remove('active');
  $('navAsher').classList.add('active');
  if (!asherLoaded && !$('asherRefresh').disabled) refreshAsher();
}
$('navAsher').addEventListener('click',showAsher);
$('asherRefresh').addEventListener('click',refreshAsher);
if (location.pathname === '/asher') showAsher();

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
setInterval(refreshJobs, 15000);
