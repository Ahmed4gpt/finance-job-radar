import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {enqueue, dispatch, acknowledge, history} from '../src/alerts.js';

const now = Date.now();
function fixture() {
  const jobs = ['Insurance','Hilton'].map((company,i) => ({company,title:'Finance Manager',id:String(i),
    status:'new',url:'https://www.linkedin.com/jobs/view/'+(100+i)+'/',foundAt:new Date(now).toISOString()}));
  const state = {jobs,subscriptions:['phone','desktop'].map(endpoint => ({endpoint,receipts:true}))};
  enqueue(state,jobs);
  return state;
}
const save = () => {};
test('two matches sent separately with own links, retry only unconfirmed registration once across restart',async () => {
  let state = fixture();
  enqueue(state,state.jobs);
  const sent = [];
  const send = async (sub,payload,options) => sent.push({endpoint:sub.endpoint,...JSON.parse(payload),options});
  await Promise.all([dispatch(state,send,save,now),dispatch(state,send,save,now)]);
  assert.equal(sent.length,4);
  assert.equal(new Set(sent.map(x => x.token)).size,4);
  assert.equal(new Set(sent.map(x => x.tag)).size,2);
  assert.deepEqual(sent.filter(x=>x.endpoint==='phone').map(x=>x.url).sort(),state.jobs.map(j=>j.url));
  assert.ok(sent.every(x => x.options.urgency==='high'));
  for (const p of sent.slice(1)) assert.ok(acknowledge(state,p.token));
  assert.equal(acknowledge(state,'missing'),false);
  state = JSON.parse(JSON.stringify(state));
  await dispatch(state,send,save,now+59999);
  assert.equal(sent.length,4);
  await dispatch(state,send,save,now+60000);
  await dispatch(state,send,save,now+120000);
  assert.equal(sent.length,5);
  assert.equal(sent[4].token,sent[0].token);
  assert.equal(sent[4].endpoint,sent[0].endpoint);
  assert.ok(sent[4].retry);
  assert.doesNotMatch(JSON.stringify(history(state)),/token|endpoint|desktop|phone/);
});
test('expired subscription removed and early confirmation survives provider response',async () => {
  const s=fixture();
  await dispatch(s,async (sub,payload) => {
    if (sub.endpoint==='desktop') throw {statusCode:410};
    acknowledge(s,JSON.parse(payload).token);
  },save,now);
  assert.equal(s.subscriptions.length,1);
  assert.deepEqual(s.alerts[0].devices.map(d=>d.status),['confirmed','removed']);
});
test('legacy, applied, hidden and unsubscribed registrations do not get a second alert', async () => {
  for (const kind of ['legacy','applied','hidden','unsubscribed']) {
    const s=fixture();
    let n=0;
    const send = async () => n++;
    await dispatch(s,send,save,now);
    if (kind==='legacy') s.subscriptions.forEach(x=>delete x.receipts);
    else if (kind==='unsubscribed') s.subscriptions=[];
    else s.jobs.forEach(j=>j.status=kind);
    await dispatch(s,send,save,now+61000);
    assert.equal(n,4);
  }
});
test('worker displays once even after lost acknowledgement and restart, click retains iOS route',async () => {
  const cache=new Map(), shown=[], urls=[], events={};
  let acks=0;
  function load() {
    vm.runInNewContext(readFileSync('public/sw.js','utf8'),{Response,
      caches:{open:async()=>({match:async k=>cache.get(k),put:async(k,v)=>cache.set(k,v),keys:async()=>[...cache.keys()]})},
      fetch:async()=>{if (++acks===1) throw Error('offline')},
      self:{navigator:{userAgent:'iPhone'},clients:{openWindow:async url=>urls.push(url)},
        registration:{showNotification:async(t,o)=>shown.push(o)},addEventListener:(name,fn)=>events[name]=fn}});
  }
  function push() {
    return events.push({data:{json:()=>({token:'abc',url:fixture().jobs[0].url,tag:'linkedin:100'})},waitUntil:p=>p});
  }
  load();
  await Promise.all([push(),push()]);
  load();
  await push();
  assert.equal(acks,2);
  assert.equal(shown.length,1);
  let click;
  events.notificationclick({notification:{...shown[0],close(){}},waitUntil:p=>click=p});
  await click;
  assert.deepEqual(urls,['linkedin://jobs/view/100']);
});
