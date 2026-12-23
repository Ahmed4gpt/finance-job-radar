import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';

export const mainFile = 'finance-radar-state.json';
export const scanFile = 'finance-radar-scans.json';
const hash = text => createHash('sha256').update(text).digest('hex');

export function baseline(state,content) {
  const {stats,searchMeasurements,...durable} = state;
  return {id:hash(content), durable:hash(JSON.stringify(durable)), last:searchMeasurements?.at(-1)?.at || 0};
}

// Compare against the last successful full write. Each scan patch is self-contained
// relative to that version, even after retries or a restart.
export function gistPatch(state,base) {
  const {stats,searchMeasurements=[],...durable} = state;
  if (base && hash(JSON.stringify(durable)) === base.durable) {
    const rows = searchMeasurements.filter(r=>r.at>base.last);
    if (rows.length <= 128) {
      const data = gzipSync(JSON.stringify({stats,rows})).toString('base64');
      return {files:{[scanFile]:{content:JSON.stringify({base:base.id,data})}}};
    }
  }
  return {files:{[mainFile]:{content:JSON.stringify(state)},[scanFile]:{content:'{}'}}};
}

export function restoreScans(state,base,content) {
  if (!content) return state;
  const patch = JSON.parse(content);
  if (patch.base !== base.id) return state;
  const {stats,rows} = JSON.parse(gunzipSync(Buffer.from(patch.data,'base64')).toString());
  return {...state,stats,searchMeasurements:[...(state.searchMeasurements || []),...rows].slice(-3500)};
}

export function feedResponse(data,previous,gzip) {
  const json = JSON.stringify(data);
  const version = hash(json);
  if (version === previous) return {version};
  return {version,body:gzip ? gzipSync(json) : json};
}
