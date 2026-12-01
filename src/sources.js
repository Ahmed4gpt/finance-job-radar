const FETCH_TIMEOUT_MS = 12000;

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
    const title = extractTag(item, 'title');
    let link = extractTag(item, 'link');
    if (!link) {
      const hrefMatch = item.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (hrefMatch) link = hrefMatch[1];
    }
    const guid = extractTag(item, 'guid') || extractTag(item, 'id') || link || `${feedUrl}#${idx}`;
    const pubDate = extractTag(item, 'pubDate') || extractTag(item, 'updated') || new Date().toISOString();
    return {
      id: `rss:${guid}`,
      title,
      company: extractTag(item, 'author') || new URL(feedUrl).hostname,
      location: 'See posting',
      url: link || feedUrl,
      source: `RSS (${new URL(feedUrl).hostname})`,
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

async function fetchSerpApi(cfg) {
  const { apiKey, location = '', query = '"Finance Manager" OR "Finance Business Partner" -"FP&A"' } = cfg;
  if (!apiKey) return [];
  const params = new URLSearchParams({
    engine: 'google_jobs',
    q: query,
    api_key: apiKey
  });
  if (location) params.set('location', location);
  const data = await fetchJson(`https://serpapi.com/search.json?${params.toString()}`);
  return (data.jobs_results || []).map((j) => ({
    id: `serpapi:${j.job_id || `${j.title}:${j.company_name}`}`,
    title: j.title,
    company: j.company_name || 'Unknown',
    location: j.location || location || 'Unspecified',
    url: j.apply_options?.[0]?.link || j.share_link || 'https://www.google.com/search?q=jobs',
    source: `Google Jobs (${j.via || 'SerpAPI'})`,
    publishedAt: new Date().toISOString()
  }));
}

export async function collectJobsFromSources(config) {
  const tasks = [];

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
