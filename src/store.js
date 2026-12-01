import fs from 'node:fs';
import path from 'node:path';
import webpush from 'web-push';
import { DEFAULT_EXCLUDE_KEYWORDS, DEFAULT_INCLUDE_KEYWORDS } from './matcher.js';

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
const STATE_PATH = path.join(DATA_DIR, 'state.json');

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
      locationKeywords: [],
      mutedCompanies: [],
      enableRemotive: true,
      enableArbeitnow: true,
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
        location: '',
        query: '"Finance Manager" OR "Finance Business Partner" -"FP&A"'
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

export function loadState() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STATE_PATH)) {
    const initial = createDefaultState();
    saveState(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(STATE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    const defaults = createDefaultState();
    const envVapid = getEnvVapidKeys();
    return {
      ...defaults,
      ...parsed,
      vapidKeys: envVapid || (parsed.vapidKeys?.publicKey ? parsed.vapidKeys : defaults.vapidKeys),
      config: {
        ...defaults.config,
        ...(parsed.config || {}),
        adzuna: { ...defaults.config.adzuna, ...(parsed.config?.adzuna || {}) },
        serpapi: { ...defaults.config.serpapi, ...(parsed.config?.serpapi || {}) }
      },
      stats: { ...defaults.stats, ...(parsed.stats || {}) }
    };
  } catch {
    const fresh = createDefaultState();
    saveState(fresh);
    return fresh;
  }
}

export function saveState(state) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const applied = state.jobs.filter((j) => j.status === 'applied');
  const others = state.jobs.filter((j) => j.status !== 'applied').slice(0, 250);
  const trimmed = {
    ...state,
    seenIds: state.seenIds.slice(-5000),
    jobs: [...applied, ...others]
  };
  const tmpPath = `${STATE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(trimmed, null, 2), 'utf8');
  fs.renameSync(tmpPath, STATE_PATH);
}
