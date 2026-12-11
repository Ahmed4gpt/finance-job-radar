import fs from 'node:fs';
import path from 'node:path';
import webpush from 'web-push';
import { linkedInSearchKeyword } from './sources.js';
import { DEFAULT_EXCLUDE_KEYWORDS, DEFAULT_INCLUDE_KEYWORDS, normalizeJobTitles } from './matcher.js';

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
const STATE_PATH = path.join(DATA_DIR, 'state.json');
const GIST_FILENAME = 'finance-radar-state.json';

function getGistConfig() {
  const token = process.env.GITHUB_TOKEN?.trim();
  const gistId = process.env.GIST_ID?.trim();
  return token && gistId ? { token, gistId } : null;
}

export function isGistPersistenceEnabled() {
  return Boolean(getGistConfig());
}

function getEnvVapidKeys() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return {
      publicKey: process.env.VAPID_PUBLIC_KEY.trim(),
      privateKey: process.env.VAPID_PRIVATE_KEY.trim()
    };
  }
  return null;
}

export const STATIC_RIYADH_CONFIG = {
  includeKeywords: DEFAULT_INCLUDE_KEYWORDS,
  excludeKeywords: DEFAULT_EXCLUDE_KEYWORDS,
  locationKeywords: ['riyadh', 'الرياض'],
  linkedInLocation: 'Riyadh, Saudi Arabia'
};

export function createDefaultState() {
  const vapidKeys = getEnvVapidKeys() || webpush.generateVAPIDKeys();
  return {
    vapidKeys,
    subscriptions: [],
    config: {
      pollIntervalSeconds: 30,
      ...STATIC_RIYADH_CONFIG,
      mutedCompanies: [],
      rssFeeds: [],
      linkedInSearchUrls: []
    },
    jobTitlesVersion: 1,
    matcherVersion: 2,
    seenIds: [],
    seededSources: [],
    jobs: [],
    stats: {
      lastCheckAt: null,
      checksCount: 0,
      lastNewCount: 0,
      sourceStatus: {}
    }
  };
}

function mergeWithDefaults(parsed) {
  const defaults = createDefaultState();
  const envVapid = getEnvVapidKeys();
  return {
    ...defaults,
    ...parsed,
    vapidKeys: envVapid || (parsed?.vapidKeys?.publicKey ? parsed.vapidKeys : defaults.vapidKeys),
    config: {
      pollIntervalSeconds: parsed?.config?.pollIntervalSeconds || 30,
      ...STATIC_RIYADH_CONFIG,
      // First migration retains the expanded finance roles even if an older Gist contains the original defaults.
      includeKeywords: parsed?.jobTitlesVersion === 1
        ? normalizeJobTitles(parsed?.config?.includeKeywords ?? DEFAULT_INCLUDE_KEYWORDS)
        : normalizeJobTitles([...DEFAULT_INCLUDE_KEYWORDS, ...(Array.isArray(parsed?.config?.includeKeywords) ? parsed.config.includeKeywords : []), ...(Array.isArray(parsed?.config?.linkedInSearchUrls) ? parsed.config.linkedInSearchUrls.map(linkedInSearchKeyword) : []), ...(Array.isArray(parsed?.config?.rssFeeds) ? parsed.config.rssFeeds.map(linkedInSearchKeyword) : [])]),
      mutedCompanies: Array.isArray(parsed?.config?.mutedCompanies) ? parsed.config.mutedCompanies : [],
      rssFeeds: (Array.isArray(parsed?.config?.rssFeeds) ? parsed.config.rssFeeds : []).filter(u => !linkedInSearchKeyword(u)),
      linkedInSearchUrls: [...new Set([...(Array.isArray(parsed?.config?.linkedInSearchUrls) ? parsed.config.linkedInSearchUrls : []), ...(Array.isArray(parsed?.config?.rssFeeds) ? parsed.config.rssFeeds.filter(linkedInSearchKeyword) : [])])]
    },
    // Re-evaluate previously rejected IDs once; keep every retained job and its status.
    seenIds: parsed?.matcherVersion === 2 ? (parsed.seenIds || []) : (parsed?.jobs || []).map(j => j.id),
    jobTitlesVersion: 1,
    matcherVersion: 2,
    stats: { ...defaults.stats, ...(parsed?.stats || {}) }
  };
}

export function loadState() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STATE_PATH)) {
    const initial = createDefaultState();
    writeLocalState(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(STATE_PATH, 'utf8');
    return mergeWithDefaults(JSON.parse(raw));
  } catch {
    const fresh = createDefaultState();
    try { fs.copyFileSync(STATE_PATH, STATE_PATH + '.corrupt-' + Date.now()); } catch {}
    writeLocalState(fresh);
    return fresh;
  }
}

export async function initStore() {
  const local = loadState();
  const gist = getGistConfig();
  if (!gist) return local;

  try {
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gist.gistId)}`, {
      headers: {
        Authorization: `Bearer ${gist.token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'FinanceJobRadar/1.0'
      }
    });
    if (!res.ok) throw new Error(`GitHub Gist HTTP ${res.status}`);
    const data = await res.json();
    const content = data.files?.[GIST_FILENAME]?.content;
    if (content) {
      const merged = mergeWithDefaults(JSON.parse(content));
      writeLocalState(merged);
      gistReady = true;
      console.log('Loaded state from GitHub Gist.');
      return merged;
    }
    await pushToGist(local, gist);
    gistReady = true;
    console.log('Initialized GitHub Gist with initial state.');
    return local;
  } catch (err) {
    console.error('Gist load failed, using local state:', err.message);
    return local;
  }
}

function trimState(state) {
  const applied = (state.jobs || []).filter((j) => j.status === 'applied');
  const others = (state.jobs || []).filter((j) => j.status !== 'applied').slice(0, 250);
  return {
    ...state,
    seenIds: (state.seenIds || []).slice(-5000),
    jobs: [...applied, ...others]
  };
}

function writeLocalState(trimmed) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${STATE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(trimmed, null, 2), 'utf8');
  fs.renameSync(tmpPath, STATE_PATH);
}

let gistSyncTimer = null;
let gistReady = false;
let pendingGistState = null;

async function pushToGist(trimmed, gist) {
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gist.gistId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${gist.token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'FinanceJobRadar/1.0'
    },
    body: JSON.stringify({
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(trimmed)
        }
      }
    })
  });
  if (!res.ok) throw new Error(`GitHub Gist PATCH HTTP ${res.status}`);
}

export function saveState(state) {
  const trimmed = trimState(state);
  writeLocalState(trimmed);

  const gist = getGistConfig();
  if (!gist || !gistReady) return;

  pendingGistState = trimmed;
  if (gistSyncTimer) return;
  gistSyncTimer = setTimeout(async () => {
    const latest = pendingGistState;
    pendingGistState = null;
    gistSyncTimer = null;
    try {
      await pushToGist(latest, gist);
    } catch (err) {
      console.error('Gist save failed:', err.message);
    }
  }, 1500);
}
