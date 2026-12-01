import fs from 'node:fs';
import path from 'node:path';
import webpush from 'web-push';
import { DEFAULT_EXCLUDE_KEYWORDS, DEFAULT_INCLUDE_KEYWORDS } from './matcher.js';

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

export function createDefaultState() {
  const vapidKeys = getEnvVapidKeys() || webpush.generateVAPIDKeys();
  return {
    vapidKeys,
    subscriptions: [],
    config: {
      pollIntervalSeconds: 30,
      includeKeywords: DEFAULT_INCLUDE_KEYWORDS,
      excludeKeywords: DEFAULT_EXCLUDE_KEYWORDS,
      locationKeywords: ['riyadh', 'saudi', 'ksa', 'الرياض'],
      mutedCompanies: [],
      enableLinkedInGuest: true,
      linkedInLocation: 'Riyadh, Saudi Arabia',
      enableRemotive: false,
      enableArbeitnow: false,
      greenhouseBoards: [],
      leverBoards: [],
      ashbyBoards: [],
      rssFeeds: [],
      adzuna: {
        enabled: false,
        country: 'gb',
        appId: '',
        appKey: ''
      },
      serpapi: {
        enabled: false,
        apiKey: '',
        location: 'Riyadh, Saudi Arabia',
        query: '"Finance Manager" OR "Finance Business Partner" -"FP&A"',
        onlyLinkedIn: true
      }
    },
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
      ...defaults.config,
      ...(parsed?.config || {}),
      adzuna: { ...defaults.config.adzuna, ...(parsed?.config?.adzuna || {}) },
      serpapi: { ...defaults.config.serpapi, ...(parsed?.config?.serpapi || {}) }
    },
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
      console.log('Loaded state from GitHub Gist.');
      return merged;
    }
    // Seed new/empty Gist with initial state
    await pushToGist(local, gist);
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
  if (!gist) return;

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
