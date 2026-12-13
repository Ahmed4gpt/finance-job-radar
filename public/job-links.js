export function jobOpenUrl(value) {
  try {
    const u = new URL(value);
    if (!['https:', 'http:'].includes(u.protocol)) return '#';
    if (/(^|\.)linkedin\.com$/i.test(u.hostname)) {
      const id = u.pathname.match(/^\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/i)?.[1];
      if (id) return 'https://www.linkedin.com/jobs/view/' + id + '/';
    }
    return u.href;
  } catch { return '#'; }
}
