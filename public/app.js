const $ = (id) => document.getElementById(id);

let swReg = null;
let currentFilter = 'new';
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

function renderJobs(data) {
  latestJobsData = data;
  const { jobs = [], stats = {}, pollIntervalSeconds = 30, subscriptionCount = 0 } = data;
  const newJobs = jobs.filter((j) => !j.status || j.status === 'new');
  const appliedJobs = jobs.filter((j) => j.status === 'applied');
  const hiddenJobs = jobs.filter((j) => j.status === 'hidden');

  $('countNew').textContent = String(newJobs.length);
  $('countApplied').textContent = String(appliedJobs.length);
  $('countHidden').textContent = String(hiddenJobs.length);
  $('jobCount').textContent = String(newJobs.length);
  const sourceNote = Object.entries(stats.sourceStatus || {})
    .map(([k, v]) => (v.ok ? `${k}: ${v.count}` : `${k}: ${v.error}`))
    .join(' | ');
  $('statusLine').textContent = `Every ${pollIntervalSeconds}s • Last check ${timeAgo(stats.lastCheckAt)} • ${subscriptionCount} device(s)${sourceNote ? ` • ${sourceNote}` : ''}`;

  const filtered =
    currentFilter === 'applied' ? appliedJobs : currentFilter === 'hidden' ? hiddenJobs : newJobs;

  const list = $('jobsList');
  if (!filtered.length) {
    const emptyMsg =
      currentFilter === 'applied'
        ? 'No applied jobs yet. Tap "Mark Applied" on any role to track it here.'
        : currentFilter === 'hidden'
          ? 'No hidden/silenced jobs.'
          : `No new matching jobs yet. Add company slugs or regional APIs in Filters & Sources, or wait for the next ${pollIntervalSeconds}s scan.`;
    list.innerHTML = `<div class="card muted">${emptyMsg}</div>`;
    return;
  }

  list.innerHTML = filtered
    .map((j) => {
      const isApplied = j.status === 'applied';
      const isHidden = j.status === 'hidden';
      return `
      <div class="job-card">
        <a class="job-link" href="${escapeHtml(j.url)}" target="_blank" rel="noopener noreferrer">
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
        <div class="job-actions">
          <button type="button" class="action-btn ${isApplied ? 'is-applied' : ''}" data-action="status" data-status="${isApplied ? 'new' : 'applied'}" data-id="${escapeHtml(j.id)}">
            ${isApplied ? 'Applied ✓' : 'Mark Applied'}
          </button>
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
  renderJobs(await res.json());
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
    $('alertStateSub').textContent = 'Tap Enable Alerts to receive 30s job pushes.';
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
  const cfg = await (await fetch('/api/config')).json();
  $('pollIntervalSeconds').value = cfg.pollIntervalSeconds ?? 30;
  $('locationKeywords').value = (cfg.locationKeywords || []).join(', ');
  $('includeKeywords').value = (cfg.includeKeywords || []).join(', ');
  $('excludeKeywords').value = (cfg.excludeKeywords || []).join(', ');
  $('mutedCompanies').value = (cfg.mutedCompanies || []).join(', ');
  $('enableLinkedInGuest').checked = Boolean(cfg.enableLinkedInGuest);
  $('linkedInLocation').value = cfg.linkedInLocation || 'Riyadh, Saudi Arabia';
  $('enableRemotive').checked = Boolean(cfg.enableRemotive);
  $('enableArbeitnow').checked = Boolean(cfg.enableArbeitnow);
  $('greenhouseBoards').value = (cfg.greenhouseBoards || []).join(', ');
  $('leverBoards').value = (cfg.leverBoards || []).join(', ');
  $('ashbyBoards').value = (cfg.ashbyBoards || []).join(', ');
  $('rssFeeds').value = (cfg.rssFeeds || []).join('\n');
  $('adzunaEnabled').checked = Boolean(cfg.adzuna?.enabled);
  $('adzunaCountry').value = cfg.adzuna?.country || 'gb';
  $('adzunaAppId').value = cfg.adzuna?.appId || '';
  $('adzunaAppKey').value = cfg.adzuna?.appKey || '';
  $('serpapiEnabled').checked = Boolean(cfg.serpapi?.enabled);
  $('serpapiOnlyLinkedIn').checked = cfg.serpapi?.onlyLinkedIn !== false;
  $('serpapiLocation').value = cfg.serpapi?.location || 'Riyadh, Saudi Arabia';
  $('serpapiQuery').value = cfg.serpapi?.query || '';
  $('serpapiApiKey').value = cfg.serpapi?.apiKey || '';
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
  $('feedView').classList.remove('hidden');
  $('settingsView').classList.add('hidden');
  $('navFeed').classList.add('active');
  $('navSettings').classList.remove('active');
});

$('navSettings').addEventListener('click', () => {
  $('settingsView').classList.remove('hidden');
  $('feedView').classList.add('hidden');
  $('navSettings').classList.add('active');
  $('navFeed').classList.remove('active');
});

$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    pollIntervalSeconds: Number($('pollIntervalSeconds').value) || 30,
    locationKeywords: splitCsv($('locationKeywords').value),
    includeKeywords: splitCsv($('includeKeywords').value),
    excludeKeywords: splitCsv($('excludeKeywords').value),
    mutedCompanies: splitCsv($('mutedCompanies').value),
    enableLinkedInGuest: $('enableLinkedInGuest').checked,
    linkedInLocation: $('linkedInLocation').value.trim() || 'Riyadh, Saudi Arabia',
    enableRemotive: $('enableRemotive').checked,
    enableArbeitnow: $('enableArbeitnow').checked,
    greenhouseBoards: splitCsv($('greenhouseBoards').value),
    leverBoards: splitCsv($('leverBoards').value),
    ashbyBoards: splitCsv($('ashbyBoards').value),
    rssFeeds: $('rssFeeds').value
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    adzuna: {
      enabled: $('adzunaEnabled').checked,
      country: $('adzunaCountry').value.trim() || 'gb',
      appId: $('adzunaAppId').value.trim(),
      appKey: $('adzunaAppKey').value.trim()
    },
    serpapi: {
      enabled: $('serpapiEnabled').checked,
      onlyLinkedIn: $('serpapiOnlyLinkedIn').checked,
      location: $('serpapiLocation').value.trim(),
      query: $('serpapiQuery').value.trim(),
      apiKey: $('serpapiApiKey').value.trim()
    }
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

document.querySelectorAll('.filter-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    currentFilter = tab.dataset.filter;
    document.querySelectorAll('.filter-tab').forEach((t) => t.classList.toggle('active', t === tab));
    renderJobs(latestJobsData);
  });
});

$('jobsList').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  btn.disabled = true;
  try {
    if (btn.dataset.action === 'status') {
      await fetch(`/api/jobs/${encodeURIComponent(btn.dataset.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: btn.dataset.status })
      });
    } else if (btn.dataset.action === 'mute') {
      await fetch('/api/mute-company', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company: btn.dataset.company })
      });
      await loadSettings();
    }
    await refreshJobs();
  } finally {
    btn.disabled = false;
  }
});

await Promise.all([updatePushUi(), loadSettings(), refreshJobs()]);
setInterval(refreshJobs, 15000);
