import {titleForm,titlePlan} from '../public/title-variants.js';
import { jobRegion } from '../public/job-region.js';

export const DEFAULT_INCLUDE_KEYWORDS = [
  'finance business partner',
  'financial business partner',
  'commercial finance partner',
  'business finance partner',
  'finance partner',
  'finance manager',
  'financial manager',
  'commercial finance manager',
  'corporate finance manager',
  'group finance manager',
  'regional finance manager',
  'operations finance manager',
  'business finance manager',
  'country finance manager',
  'strategic finance manager',
  'project finance manager',
  'manager, finance',
  'manager - finance',
  'manager of finance',
  'finance lead',
  'business finance lead',
  'head of finance',
  'finance director',
  'financial director',
  'director of finance',
  'director, finance',
  'director - finance',
  'finance leader',
  'financial controller',
  'chief financial officer',
  'cfo'
];

// Normalize settings without silently restoring removed titles.
export function normalizeJobTitles(values) {
  if (!Array.isArray(values)) return [];
  const unique = new Map();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const title = value.trim().replace(/\s+/g, ' ');
    if (title && title.length <= 150 && !unique.has(title.toLowerCase())) unique.set(title.toLowerCase(), title);
  }
  return [...unique.values()];
}

export const DEFAULT_EXCLUDE_KEYWORDS = [
  'fp&a',
  'fp & a',
  'fpna',
  'fp/a',
  'financial planning & analysis',
  'financial planning and analysis',
  'financial planning'
];

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsPhrase(haystack, phrase) {
  const clean = normalize(phrase);
  if (!clean) return false;
  // Use word boundaries for alphanumeric edges so e.g. "fp&a" still matches cleanly
  const startBound = /^[a-z0-9]/.test(clean) ? '\\b' : '';
  const endBound = /[a-z0-9]$/.test(clean) ? '\\b' : '';
  const re = new RegExp(`${startBound}${escapeRegex(clean)}${endBound}`, 'i');
  return re.test(haystack);
}

/**
 * Returns { matched: boolean, reason?: string } for a job listing.
 */
export function matchJob(job, config) {
  const title = normalize(job.title);
  if (!title) return { matched: false, reason: 'empty-title' };

  const excludes = Array.isArray(config.excludeKeywords)
    ? config.excludeKeywords
    : DEFAULT_EXCLUDE_KEYWORDS;

  for (const bad of excludes) {
    const equivalent = config.titleVariants !== false && (
      (normalize(bad) === 'fp&a' && /\bf\s*p\s*(&|and|\/)\s*a\b/i.test(title)) ||
      (titleForm(bad) && containsPhrase(titleForm(title), titleForm(bad)))
    );
    if (containsPhrase(title, bad) || equivalent) {
      return { matched: false, reason: `excluded:${bad}` };
    }
  }

  const company = normalize(job.company);
  const muted = (config.mutedCompanies || []).map(normalize).filter(Boolean);
  if (company && muted.some((m) => company === m || company.includes(m))) {
    return { matched: false, reason: `muted-company:${company}` };
  }

  const includes = Array.isArray(config.includeKeywords)
    ? config.includeKeywords
    : DEFAULT_INCLUDE_KEYWORDS;

  let matchedKeyword = includes.find((kw) => containsPhrase(title, kw));
  if (!matchedKeyword && config.titleVariants !== false) {
    const form = titleForm(title);
    matchedKeyword = titlePlan(includes).all.find(kw => {
      const variant = titleForm(kw);
      return variant && containsPhrase(form, variant);
    });
  }
  if (!matchedKeyword) {
    return { matched: false, reason: 'no-title-match' };
  }

  if (job.searchRegion === 'dubai') {
    return jobRegion(job) === 'dubai' ? {matched:true,matchedKeyword} : {matched:false,reason:'location-mismatch'};
  }
  if (job.searchRegion === 'rest' || (/^(?:saudi arabia|kingdom of saudi arabia|ksa|السعودية|المملكة العربية السعودية)$/i.test(String(job.location || '').trim()))) {
    if (jobRegion(job) !== 'rest') return {matched:false,reason:'location-mismatch'};
    return {matched:true,matchedKeyword};
  }

  const locFilters = (config.locationKeywords || [])
    .map(normalize)
    .filter(Boolean);

  if (locFilters.length > 0) {
    const locBlob = normalize(job.location);
    const locOk = locFilters.some((loc) => locBlob.includes(loc));
    if (!locOk) {
      return { matched: false, reason: 'location-mismatch' };
    }
  }

  return { matched: true, matchedKeyword };
}
