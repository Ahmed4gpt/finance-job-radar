const FETCH_TIMEOUT_MS = 12000;
let linkedInBackoffUntil = 0;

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

async function fetchLinkedInRiyadh() {
  if (Date.now() < linkedInBackoffUntil) {
    const mins = Math.ceil((linkedInBackoffUntil - Date.now()) / 60000);
    throw new Error(`Rate-limited (cooling down ${mins}m)`);
  }

  const location = 'Riyadh, Saudi Arabia';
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
  const tasks = [{ key: 'linkedin-riyadh', run: fetchLinkedInRiyadh }];

  for (const url of config.rssFeeds || []) {
    if (url.trim()) tasks.push({ key: `rss:${url.trim()}`, run: () => fetchRss(url.trim()) });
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
