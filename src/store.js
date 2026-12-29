import {mainFile,scanFile,baseline,gistPatch,restoreScans} from './bandwidth.js';
import fs from 'node:fs';
import { jobRegion } from '../public/job-region.js';
import path from 'node:path';
import webpush from 'web-push';
import { linkedInSearchKeyword } from './sources.js';
import { DEFAULT_EXCLUDE_KEYWORDS, DEFAULT_INCLUDE_KEYWORDS, normalizeJobTitles } from './matcher.js';

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
const STATE_PATH = path.join(DATA_DIR, 'state.json');
let savedBase;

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
      dubaiEnabled: true,
      publicJobDetails: false,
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
      dubaiEnabled: parsed?.config?.dubaiEnabled !== false,
      publicJobDetails: parsed?.config?.publicJobDetails === true,
      ...STATIC_RIYADH_CONFIG,
      excludeKeywords: normalizeJobTitles(Array.isArray(parsed?.config?.excludeKeywords) ? parsed.config.excludeKeywords : DEFAULT_EXCLUDE_KEYWORDS),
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
    const content = data.files?.[mainFile]?.content;
    if (content) {
      const original = JSON.parse(content);
      savedBase = baseline(original,content);
      let restored = original;
      try { restored = restoreScans(original,savedBase,data.files?.[scanFile]?.content); }
      catch { console.error('Invalid scan checkpoint, using full backup'); }
      const merged = mergeWithDefaults(restored);
      writeLocalState(merged);
      gistReady = true;
      syncStatus.lastReadAt = new Date().toISOString();
      console.log('Loaded state from GitHub Gist.');
      return merged;
    }
    await pushToGist(local, gist);
    gistReady = true;
    syncStatus.lastReadAt = new Date().toISOString();
    console.log('Initialized GitHub Gist with initial state.');
    return local;
  } catch (err) {
    syncStatus.error = err.message;
    console.error('Gist load failed, using local state:', err.message);
    return local;
  }
}

function trimState(state) {
  const applied = (state.jobs || []).filter((j) => ['applied','applied_before'].includes(j.status));
  const pending = (state.jobs || []).filter(j => !['applied','applied_before'].includes(j.status));
  const others = ['riyadh','rest','dubai','unknown'].flatMap(region => pending.filter(j => jobRegion(j) === region).slice(0,250));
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
let gistWriting = false;
let syncStatus = {lastReadAt:null,lastWriteAt:null,error:null};
export function getPersistenceStatus() {
  return {...syncStatus, mode:getGistConfig() ? 'gist' : 'local', ready:gistReady, pending:Boolean(pendingGistState || gistWriting || gistSyncTimer)};
}

async function pushToGist(trimmed, gist) {
  const patch = gistPatch(trimmed,savedBase);
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gist.gistId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${gist.token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'FinanceJobRadar/1.0'
    },
    body: JSON.stringify(patch)
  });
  if (!res.ok) throw new Error(`GitHub Gist PATCH HTTP ${res.status}`);
  if (patch.files[mainFile]) savedBase = baseline(trimmed,patch.files[mainFile].content);
  syncStatus.lastWriteAt = new Date().toISOString();
  syncStatus.error = null;
  console.log('Gist state saved successfully.');
}

export function saveState(state) {
  const trimmed = trimState(state);
  writeLocalState(trimmed);

  const gist = getGistConfig();
  if (!gist || !gistReady) return;

  pendingGistState = JSON.parse(JSON.stringify(trimmed));
  scheduleGistWrite(gist);
}
function scheduleGistWrite(gist, delay = 1500) {
  if (gistSyncTimer || gistWriting || !pendingGistState) return;
  gistSyncTimer = setTimeout(async () => {
    gistSyncTimer = null;
    gistWriting = true;
    const latest = pendingGistState;
    pendingGistState = null;
    let retryDelay = 1500;
    try { await pushToGist(latest, gist); }
    catch (err) {
      syncStatus.error = err.message;
      console.error('Gist save failed:', err.message);
      pendingGistState ||= latest;
      retryDelay = 60000;
    } finally {
      gistWriting = false;
      scheduleGistWrite(gist, retryDelay);
    }
  }, delay);
}
