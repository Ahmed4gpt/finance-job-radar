// Records contain only outbound national searches, never timer ticks or region copies.
// An empty page is inconclusive. Require parsed listings for a verified result.
export function report(rows, now = Date.now()) {
  const day = 86400000;
  const recent = rows.filter(r => r.at >= now - 7*day);
  let best = null, start = 0, queue = [];
  for (let i=0; i<recent.length; i++) {
    const r = recent[i];
    if (!r.ok || !r.cards) { start=i+1; queue=[]; continue; }
    if (i === start) continue;
    const gap = r.at-recent[i-1].at;
    while (queue.length && queue.at(-1).gap <= gap) queue.pop();
    queue.push({i,gap});
    while (start<i && r.at-recent[start+1].at >= day) start++;
    while (queue.length && queue[0].i<=start) queue.shift();
    if (r.at-recent[start].at>=day && (!best || queue[0].gap<best.maxGapMs)) {
      best={from:new Date(recent[start].at).toISOString(),to:new Date(r.at).toISOString(),scans:i-start+1,maxGapMs:queue[0].gap};
    }
  }
  return {criterion:'Smallest maximum gap between verified search starts over a continuous 24h run in the last 7 days. Errors and empty results break the run.',
    attempts:recent.length,verified:recent.filter(r=>r.ok && r.cards).length,
    best24h:best,latest:recent.slice(-20).reverse().map(r=>({...r,at:new Date(r.at).toISOString()}))};
}
