import {titlePlan} from '../public/title-variants.js';
const FETCH_TIMEOUT_MS = 12000;
let linkedInBackoffUntil = 0;
let linkedInNextCheck = 0;
let dubaiNext = 0;
const dubaiKey = 'linkedin-dubai';

// Dubai gets one midpoint slot per Saudi cycle. Skip late slots instead
// of delaying the Saudi search. Both markets share the same cooldown.
export function nextSlot(enabled, now=Date.now()) {
  const saudi = Math.max(linkedInNextCheck,linkedInBackoffUntil);
  if (enabled && dubaiNext && linkedInBackoffUntil <= now &&
      Math.max(now,dubaiNext,lastLinkedInRequest+60000) <= linkedInNextCheck-60000) {
    return {region:'dubai',at:Math.max(dubaiNext,lastLinkedInRequest+60000)};
  }
  return {region:'rest',at:saudi};
}
import { jobRegion } from '../public/job-region.js';
let linkedInFailures = 0;
let healthyScans = 0;
const intervalMs = () => healthyScans >= 12 ? 180000 : 300000;
let lastLinkedInRequest = 0;
let countInFlight = false;
let searchInFlight = false;
let lastSearchSuccessAt = null;
import { countWindowOpen } from './monitor.js';

import { DEFAULT_INCLUDE_KEYWORDS, normalizeJobTitles } from './matcher.js';

export function linkedInSearchKeyword(value) {
  try {
    const u = new URL(value);
    if (!/(^|\.)linkedin\.com$/i.test(u.hostname) || !/^\/jobs\/search(?:-results)?\/?$/.test(u.pathname)) return null;
    return (u.searchParams.get('keywords') || '').trim() || null;
  } catch { return null; }
}

export function buildLinkedInSearchUrl(keywords, region = 'riyadh') {
  const params = new URLSearchParams({ keywords, location: region === 'dubai' ? 'Dubai, United Arab Emirates' : region === 'rest' ? 'Saudi Arabia' : 'Riyadh, Saudi Arabia', f_TPR: 'r86400', sortBy: 'DD' });
  if (region === 'riyadh') params.set('geoId', '101336206');
  return `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${params}`;
}

function decodeXml(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function stripTags(html) {
  return decodeXml(String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim();
}

function extractTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? decodeXml(m[1]) : '';
}

async function fetchText(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'FinanceJobRadar/1.0' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLinkedInSearch(config, region, timing) {
  const phrases = normalizeJobTitles(Array.isArray(config.includeKeywords) ? config.includeKeywords : DEFAULT_INCLUDE_KEYWORDS);
  if (!phrases.length) return {paused:true};
  if (Date.now() < linkedInBackoffUntil) {
    const mins = Math.ceil((linkedInBackoffUntil - Date.now()) / 60000);
    return {cooldown:true,error:`Rate-limited (cooling down ${mins}m)`};
  }

  const dubai = region === 'dubai';
  if (Date.now() < (dubai ? dubaiNext : linkedInNextCheck) || searchInFlight || countInFlight || Date.now() - lastLinkedInRequest < 60000) return null;
  const started = Date.now();
  dubaiNext = 0;
  if (!dubai) linkedInNextCheck = started + 300000;

  const location = region === 'riyadh' ? 'Riyadh, Saudi Arabia' : '';
  // One Boolean query reduces request volume; the local matcher validates titles.
  const queries = [titlePlan(phrases,config.titleVariants !== false).search.map(s => `"${s.replace(/"/g, '')}"`).join(' OR ')];
  const jobs = [];
  const seen = new Set();

  for (const kw of queries) {
    const url = buildLinkedInSearchUrl(kw, region);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      searchInFlight = true;
      lastLinkedInRequest = Date.now();
      timing.at = lastLinkedInRequest;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept-Language': 'en-US,en;q=0.9'
        }
      });
      timing.http = res.status;
      if (res.status === 429 || res.status === 999) {
        linkedInFailures += 1;
        const retryAfter = res.headers.get('retry-after');
        timing.retryAfter = retryAfter?.slice(0,64) ?? null;
        const requested = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Math.max(0, Date.parse(retryAfter || '') - Date.now()) || 0;
        const delay = Math.max(requested, Math.min(60 * 60 * 1000, 10 * 60 * 1000 * 2 ** Math.min(linkedInFailures - 1, 3)));
        timing.cooldownMs = delay;
        linkedInBackoffUntil = Date.now() + delay;
        throw new Error(`HTTP ${res.status} (cooling down ${Math.ceil(delay / 60000)}m)`);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);


      const html = await res.text();
      if (/<(?:html|form)\b/i.test(html) && !/base-search-card__title/i.test(html)) throw new Error('Unexpected LinkedIn page; scan not verified');
      const cards = html.match(/<li[\s\S]*?<\/li>/gi) || [];
      for (const card of cards) {
        const hrefMatch = card.match(/href=["'](https:\/\/[^"']*linkedin\.com\/jobs\/view\/[^"'?]+)[^"']*["']/i);
        const titleMatch = card.match(/class=["'][^"']*base-search-card__title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i);
        const companyMatch = card.match(/class=["'][^"']*base-search-card__subtitle[^"']*["'][^>]*>([\s\S]*?)<\/h4>/i);
        const locMatch = card.match(/class=["'][^"']*job-search-card__location[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
        const timeMatch = card.match(/<time[^>]*datetime=["']([^"']+)["']/i);
        const age = stripTags(card.match(/<time\b[^>]*>([\s\S]*?)<\/time>/i)?.[1]);
        const jobUrl = hrefMatch?.[1];
        const title = stripTags(titleMatch?.[1]);
        if (!jobUrl || !title || seen.has(jobUrl)) continue;
        seen.add(jobUrl);
        jobs.push({
          id: `linkedin:${jobUrl}`,
          title,
          company: stripTags(companyMatch?.[1]) || 'LinkedIn Employer',
          location: stripTags(locMatch?.[1]) || location,
          url: jobUrl,
          source: 'LinkedIn',
          searchRegion: region,
          ...(age ? {publicPostedLabel:age.slice(0,60),publicPostedCheckedAt:new Date().toISOString()} : {}),
          hasPostingTime: Boolean(timeMatch?.[1]?.includes('T')),
          publishedAt: timeMatch?.[1] || new Date().toISOString()
        });
      }
    } catch (error) {
      healthyScans = 0;
      throw error;
    } finally {
      timing.elapsedMs = Date.now() - timing.at;
      searchInFlight = false;
      clearTimeout(timer);
    }
  }
  if (dubai) return jobs;
  linkedInFailures = 0;
  healthyScans = Math.min(12, healthyScans + 1);
  linkedInNextCheck = started + intervalMs();
  if (config.dubaiEnabled) dubaiNext = started + intervalMs()/2;
  lastSearchSuccessAt = new Date().toISOString();
  return jobs;
}

async function fetchRss(feedUrl) {
  const xml = await fetchText(feedUrl);
  const items = xml.match(/<(item|entry)[\s\S]*?<\/\1>/gi) || [];
  return items.map((item, idx) => {
    const title = stripTags(extractTag(item, 'title'));
    let link = extractTag(item, 'link');
    if (!link) {
      const hrefMatch = item.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (hrefMatch) link = decodeXml(hrefMatch[1]);
    }
    try {
      const parsed = new URL(link);
      const inner = parsed.searchParams.get('url');
      if (inner) link = inner;
    } catch {}
    const bodyText = stripTags(extractTag(item, 'content') || extractTag(item, 'description') || '');
    const guid = extractTag(item, 'guid') || extractTag(item, 'id') || link || `${feedUrl}#${idx}`;
    const pubDate = extractTag(item, 'pubDate') || extractTag(item, 'updated') || new Date().toISOString();
    const locHint = /riyadh|saudi|ksa|الرياض/i.test(`${title} ${bodyText}`) ? 'Riyadh, Saudi Arabia' : 'See posting';
    return {
      id: `rss:${guid}`,
      title,
      company: stripTags(extractTag(item, 'author')) || new URL(feedUrl).hostname,
      location: locHint,
      url: link || feedUrl,
      source: /linkedin\.com/i.test(link) ? 'LinkedIn (RSS)' : `RSS (${new URL(feedUrl).hostname})`,
      publishedAt: pubDate
    };
  });
}

export async function collectJobsFromSources(config) {
  const timing = {};
  const slot = nextSlot(config.dubaiEnabled);
  const region = slot.region === 'dubai' && Date.now() >= slot.at ? 'dubai' : 'rest';
  const tasks = [{ key: region === 'dubai' ? dubaiKey : 'linkedin-saudi-rest', run: () => fetchLinkedInSearch(config, region, timing) }];

  for (const url of config.rssFeeds || []) {
    if (url.trim() && !linkedInSearchKeyword(url)) tasks.push({ key: `rss:${url.trim()}`, run: () => fetchRss(url.trim()) });
  }

  const results = await Promise.allSettled(tasks.map((t) => t.run()));
  const sourceStatus = {};
  const sourceBatches = [];

  results.forEach((res, idx) => {
    const key = tasks[idx].key;
    if (res.status === 'fulfilled') {
      if (res.value?.paused) { sourceStatus[key] = {ok:true,paused:true,skipped:true}; return; }
      if (res.value?.cooldown) { sourceStatus[key] = {ok:false,cooldown:true,error:res.value.error}; return; }
      if (res.value === null) { sourceStatus[key] = { ok: true, skipped: true, count: 0 }; return; }
      sourceStatus[key] = { ok: true, count: res.value.length, updatedAt: new Date().toISOString() };
      sourceBatches.push({ sourceKey: key, jobs: res.value });
    } else {
      sourceStatus[key] = {
        ok: false,
        error: res.reason?.message || 'Fetch failed',
        updatedAt: new Date().toISOString()
      };
    }
  });

  // One national result page, two existing feed keys for history and notifications.
  if (region === 'dubai') {
    const batch = sourceBatches.find(b=>b.sourceKey===dubaiKey);
    const dubaiMeasurement = timing.at ? {...timing,ok:sourceStatus[dubaiKey].ok,cards:batch?.jobs.length || 0} : null;
    return {sourceStatus,sourceBatches,measurement:null,dubaiMeasurement};
  }
  if (!config.dubaiEnabled || !config.includeKeywords?.length) {
    sourceStatus[dubaiKey]={ok:true,paused:true,skipped:true};
  }
  const national = sourceStatus['linkedin-saudi-rest'];
  sourceStatus['linkedin-riyadh'] = {...national};
  const batch = sourceBatches.find(b => b.sourceKey === 'linkedin-saudi-rest');
  if (batch) {
    const city = [], rest = [];
    for (const job of batch.jobs) {
      if (jobRegion(job) === 'riyadh') city.push({...job, searchRegion:'riyadh'});
      else rest.push(job);
    }
    batch.jobs = rest;
    national.count = rest.length;
    sourceStatus['linkedin-riyadh'].count = city.length;
    sourceBatches.unshift({sourceKey:'linkedin-riyadh', jobs:city});
  }
  const measurement = timing.at ? {...timing,ok:national.ok,cards:batch ? batch.jobs.length + sourceStatus['linkedin-riyadh'].count : 0} : null;
  return { sourceStatus, sourceBatches, measurement };
}

export function parseApplicantCount(html) {
  const match = String(html).match(/<(?:span|div)[^>]*class=["'][^"']*num-applicants__caption[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|div)>/i);
  if (!match) return null;
  const label = stripTags(match[1]);
  return /\d/.test(label) && /applicant|applied|apply/i.test(label) ? label.slice(0,100) : null;
}

// Guest-only metadata observed on LinkedIn's public listing, no cookies or credentials.
export function parsePublicJobDetails(html) {
  const posted = String(html).match(/<span[^>]*class=["'][^"']*posted-time-ago__text[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
  const label = stripTags(posted?.[1]);
  return {
    applicantCount: parseApplicantCount(html),
    postedLabel: /^(?:(?:\d+|a|an|one)\s+(?:second|minute|hour|day|week|month|year)s?\s+ago|just now)$/i.test(label) ? label : null
  };
}
export function publicJobDetailUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !/^(?:www|[a-z]{2})\.linkedin\.com$/i.test(url.hostname) ||
        url.username || url.password || url.port || !/^\/jobs\/view\/(?:[^/]+-)?\d+\/?$/.test(url.pathname)) return null;
    return url.origin + url.pathname;
  } catch { return null; }
}
export async function fetchApplicantCount(job, {publicDetails = false} = {}) {
  const id = String(job.url || '').match(/linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?(\d+)(?:[/?#]|$)/i)?.[1];
  if (!id) return {status:'unavailable'};
  if (!countWindowOpen({now:Date.now(),lastRequest:lastLinkedInRequest,nextScan:nextSlot(true).at,backoffUntil:linkedInBackoffUntil,busy:countInFlight || searchInFlight,lastSuccessAt:lastSearchSuccessAt})) return { status: 'waiting' };
  countInFlight = true;
  lastLinkedInRequest = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const url = (publicDetails && publicJobDetailUrl(job.url)) || 'https://www.linkedin.com/jobs/view/' + id + '/';
    const res = await fetch(url, {signal: controller.signal, headers: {'Accept-Language':'en-US,en;q=0.9'}});
    if ([429,999].includes(res.status)) {
      healthyScans = 0;
      linkedInFailures++;
      const retry = res.headers.get('retry-after');
      const delay = Math.max(/^\d+$/.test(retry || '') ? Number(retry)*1000 : Math.max(0, Date.parse(retry || '') - Date.now()) || 0, Math.min(3600000,600000 * 2 ** Math.min(linkedInFailures-1,3)));
      linkedInBackoffUntil = Date.now()+delay;
      return {status:'rate-limited'};
    }
    if (!res.ok) return {status:'unavailable'};
    const html = await res.text();
    const details = publicDetails ? parsePublicJobDetails(html) : {applicantCount:parseApplicantCount(html)};
    const label = details.applicantCount;
    const checkedAt = new Date().toISOString();
    return {...(label ? {status:'available',label,checkedAt} : {status:'unavailable'}), ...(details.postedLabel ? {postedLabel:details.postedLabel,postedCheckedAt:checkedAt} : {})};
  } catch { return {status:'unavailable'}; }
  finally { clearTimeout(timer); countInFlight=false; }
}

export function searchSchedule() {
  return { next:linkedInNextCheck, dubaiNext, lastRequest:lastLinkedInRequest, until:linkedInBackoffUntil, failures:linkedInFailures, healthyScans, intervalMs:intervalMs() };
}
export function restoreSchedule(stats = {}) {
  const saved = stats.searchSchedule;
  if (saved) {
    dubaiNext = Number(saved.dubaiNext) || 0;
    lastLinkedInRequest = Number(saved.lastRequest) || 0;
    linkedInNextCheck = Number(saved.next) || 0;
    linkedInBackoffUntil = Number(saved.until) || 0;
    healthyScans = Number(saved.healthyScans) || 0;
    linkedInFailures = Number(saved.failures) || 0;
    return;
  }
  // Upgrade from the old per-region logs without clearing an active cooldown.
  for (const entry of [...(stats.scanLog || []), ...(stats.restScanLog || [])]) {
    const minutes = Number(entry.message?.match(/cooling down (\d+)m/i)?.[1]);
    const until = Date.parse(entry.at) + minutes * 60000;
    if (until > Date.now() && until > linkedInBackoffUntil) {
      linkedInBackoffUntil = until;
      linkedInFailures = Math.min(4, 1 + Math.floor(Math.log2(Math.max(1, minutes/10))));
    }
  }
}
