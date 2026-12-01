const FETCH_TIMEOUT_MS = 12000;
let linkedInBackoffUntil = 0;

function stripTags(html) {
  return decodeXml(String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim();
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'FinanceJobRadar/1.0' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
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

function extractTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? decodeXml(m[1]) : '';
}

async function fetchRemotive() {
  const data = await fetchJson('https://remotive.com/api/remote-jobs?category=finance-legal&limit=100');
  return (data.jobs || []).map((j) => ({
    id: `remotive:${j.id}`,
    title: j.title,
    company: j.company_name || 'Unknown',
    location: j.candidate_required_location || 'Remote',
    url: j.url,
    source: 'Remotive',
    publishedAt: j.publication_date || new Date().toISOString()
  }));
}

async function fetchArbeitnow() {
  const data = await fetchJson('https://www.arbeitnow.com/api/job-board-api');
  return (data.data || []).map((j) => ({
    id: `arbeitnow:${j.slug}`,
    title: j.title,
    company: j.company_name || 'Unknown',
    location: j.location || (j.remote ? 'Remote' : 'Unspecified'),
    url: j.url,
    source: 'Arbeitnow',
    publishedAt: j.created_at ? new Date(j.created_at * 1000).toISOString() : new Date().toISOString()
  }));
}

async function fetchGreenhouse(board) {
  const data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs`);
  return (data.jobs || []).map((j) => ({
    id: `greenhouse:${board}:${j.id}`,
    title: j.title,
    company: board,
    location: j.location?.name || 'Unspecified',
    url: j.absolute_url,
    source: `Greenhouse (${board})`,
    publishedAt: j.updated_at || new Date().toISOString()
  }));
}

async function fetchLever(company) {
  const jobs = await fetchJson(`https://api.lever.co/v0/postings/${encodeURIComponent(company)}?mode=json`);
  return (jobs || []).map((j) => ({
    id: `lever:${company}:${j.id}`,
    title: j.text,
    company,
    location: j.categories?.location || 'Unspecified',
    url: j.hostedUrl,
    source: `Lever (${company})`,
    publishedAt: j.createdAt ? new Date(j.createdAt).toISOString() : new Date().toISOString()
  }));
}

async function fetchAshby(board) {
  const data = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}`);
  return (data.jobs || []).map((j) => ({
    id: `ashby:${board}:${j.id}`,
    title: j.title,
    company: board,
    location: j.location || (j.isRemote ? 'Remote' : 'Unspecified'),
    url: j.jobUrl || j.applyUrl,
    source: `Ashby (${board})`,
    publishedAt: j.publishedAt || new Date().toISOString()
  }));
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
    // Unwrap Google Alerts redirect URLs (?url=https://...)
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

async function fetchAdzuna(cfg) {
  const { country = 'gb', appId, appKey } = cfg;
  if (!appId || !appKey) return [];
  const q = encodeURIComponent('finance manager finance business partner');
  const url = `https://api.adzuna.com/v1/api/jobs/${encodeURIComponent(country)}/search/1?app_id=${encodeURIComponent(appId)}&app_key=${encodeURIComponent(appKey)}&results_per_page=50&what_or=${q}&sort_by=date`;
  const data = await fetchJson(url);
  return (data.results || []).map((j) => ({
    id: `adzuna:${j.id}`,
    title: j.title,
    company: j.company?.display_name || 'Unknown',
    location: j.location?.display_name || country.toUpperCase(),
    url: j.redirect_url,
    source: `Adzuna (${country.toUpperCase()})`,
    publishedAt: j.created || new Date().toISOString()
  }));
}

async function fetchLinkedInGuest(location = 'Riyadh, Saudi Arabia') {
  if (Date.now() < linkedInBackoffUntil) {
    const mins = Math.ceil((linkedInBackoffUntil - Date.now()) / 60000);
    throw new Error(`Rate-limited (cooling down ${mins}m)`);
  }

  const queries = ['Finance Business Partner', 'Finance Manager'];
  const jobs = [];
  const seen = new Set();

  for (const kw of queries) {
    const params = new URLSearchParams({
      keywords: kw,
      location,
      f_TPR: 'r86400',
      sortBy: 'DD'
    });
    const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${params.toString()}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept-Language': 'en-US,en;q=0.9'
        }
      });
      if (res.status === 429 || res.status === 999) {
        linkedInBackoffUntil = Date.now() + 10 * 60 * 1000;
        throw new Error(`HTTP ${res.status} (cooling down 10m)`);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      const cards = html.match(/<li[\s\S]*?<\/li>/gi) || [];
      for (const card of cards) {
        const hrefMatch = card.match(/href=["'](https:\/\/[^"']*linkedin\.com\/jobs\/view\/[^"'?]+)[^"']*["']/i);
        const titleMatch = card.match(/class=["'][^"']*base-search-card__title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i);
        const companyMatch = card.match(/class=["'][^"']*base-search-card__subtitle[^"']*["'][^>]*>([\s\S]*?)<\/h4>/i);
        const locMatch = card.match(/class=["'][^"']*job-search-card__location[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
        const timeMatch = card.match(/<time[^>]*datetime=["']([^"']+)["']/i);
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
          publishedAt: timeMatch?.[1] || new Date().toISOString()
        });
      }
    } finally {
      clearTimeout(timer);
    }
  }
  return jobs;
}

async function fetchSerpApi(cfg) {
  const {
    apiKey,
    location = 'Riyadh, Saudi Arabia',
    query = '"Finance Manager" OR "Finance Business Partner" -"FP&A"',
    onlyLinkedIn = true
  } = cfg;
  if (!apiKey) return [];
  const params = new URLSearchParams({
    engine: 'google_jobs',
    q: query,
    api_key: apiKey
  });
  if (location) params.set('location', location);
  const data = await fetchJson(`https://serpapi.com/search.json?${params.toString()}`);
  let rows = data.jobs_results || [];
  if (onlyLinkedIn) {
    rows = rows.filter(
      (j) =>
        /linkedin/i.test(j.via || '') ||
        (j.apply_options || []).some((opt) => /linkedin/i.test(opt.title || opt.link || ''))
    );
  }
  return rows.map((j) => {
    const linkedInOpt = (j.apply_options || []).find((opt) => /linkedin/i.test(opt.title || opt.link || ''));
    return {
      id: `serpapi:${j.job_id || `${j.title}:${j.company_name}`}`,
      title: j.title,
      company: j.company_name || 'Unknown',
      location: j.location || location || 'Unspecified',
      url: linkedInOpt?.link || j.apply_options?.[0]?.link || j.share_link || 'https://www.google.com/search?q=jobs',
      source: `LinkedIn (${j.via || 'Google Jobs'})`,
      publishedAt: new Date().toISOString()
    };
  });
}

export async function collectJobsFromSources(config) {
  const tasks = [];

  if (config.enableLinkedInGuest) {
    tasks.push({
      key: 'linkedin-guest',
      run: () => fetchLinkedInGuest(config.linkedInLocation || 'Riyadh, Saudi Arabia')
    });
  }
  if (config.enableRemotive) {
    tasks.push({ key: 'remotive', run: fetchRemotive });
  }
  if (config.enableArbeitnow) {
    tasks.push({ key: 'arbeitnow', run: fetchArbeitnow });
  }
  for (const board of config.greenhouseBoards || []) {
    if (board.trim()) tasks.push({ key: `greenhouse:${board.trim()}`, run: () => fetchGreenhouse(board.trim()) });
  }
  for (const slug of config.leverBoards || []) {
    if (slug.trim()) tasks.push({ key: `lever:${slug.trim()}`, run: () => fetchLever(slug.trim()) });
  }
  for (const slug of config.ashbyBoards || []) {
    if (slug.trim()) tasks.push({ key: `ashby:${slug.trim()}`, run: () => fetchAshby(slug.trim()) });
  }
  for (const url of config.rssFeeds || []) {
    if (url.trim()) tasks.push({ key: `rss:${url.trim()}`, run: () => fetchRss(url.trim()) });
  }
  if (config.adzuna?.enabled) {
    tasks.push({ key: 'adzuna', run: () => fetchAdzuna(config.adzuna) });
  }
  if (config.serpapi?.enabled) {
    tasks.push({ key: 'serpapi', run: () => fetchSerpApi(config.serpapi) });
  }

  const results = await Promise.allSettled(tasks.map((t) => t.run()));
  const sourceStatus = {};
  const sourceBatches = [];

  results.forEach((res, idx) => {
    const key = tasks[idx].key;
    if (res.status === 'fulfilled') {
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

  return { sourceStatus, sourceBatches };
}
