import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {enqueue,dispatch} from '../src/alerts.js';

function installation(support=true) {
  const records = new Map(), counts = [], notifications = [], urls = [];
  const caches = {open:async name => ({
    match:async key => records.get(name+key)?.clone(),
    put:async (key,value) => records.set(name+key,value),
    keys:async () => []
  })};
  function restart() {
    const listeners={};
    const self={
      navigator:{userAgent:'iPhone',...(support ? {setAppBadge:n=>counts.push(n),clearAppBadge:()=>counts.push(0)} : {})},
      registration:{showNotification:async (_,options)=>notifications.push(options)},
      clients:{matchAll:async()=>[],openWindow:async url=>urls.push(url)},
      addEventListener:(type,fn)=>(listeners[type] ||= []).push(fn)
    };
    vm.runInNewContext(readFileSync('public/sw.js','utf8'),{Response,self,caches,fetch:async()=>({ok:true})});
    return (type,event) => {
      const promises=[];
      for (const fn of listeners[type]) fn({...event,waitUntil:p=>promises.push(p)});
      return Promise.all(promises);
    };
  }
  return {restart,counts,notifications,urls};
}
const push = (run,key) => run('push',{data:{json:()=>({token:key,tag:key,badgeKey:key,url:'https://www.linkedin.com/jobs/view/'+key+'/'})}});
const feed = (run,active,closed=[],started=Date.now()) => run('message',{data:{type:'badge-feed',active,closed,started}});

test('concurrent alerts, duplicate after restart, direct LinkedIn handoff and final feed tap',async () => {
  const device=installation();
  let run=device.restart();
  await Promise.all([push(run,'101'),push(run,'102')]);
  assert.deepEqual(device.counts,[1,2]);
  run=device.restart();
  await push(run,'101');
  assert.equal(device.notifications.length,2);
  assert.equal(device.counts.at(-1),2);
  const note=device.notifications.find(n=>n.tag==='101');
  await run('notificationclick',{notification:{...note,close(){}}});
  assert.equal(device.counts.at(-1),1);
  assert.deepEqual(device.urls,['linkedin://jobs/view/101']);
  await feed(run,['101','102']);
  assert.equal(device.counts.at(-1),1);
  await run('message',{data:{type:'badge-open',key:'102'}});
  assert.equal(device.counts.at(-1),0);
  await push(device.restart(),'102');
  assert.equal(device.counts.at(-1),0);
});
test('feed recovers missing pushes, ignores stale snapshot, applied and silenced jobs stay cleared',async () => {
  const device=installation(), run=device.restart();
  await feed(run,['201','202']);
  await push(run,'203');
  await feed(run,['201','202'],[],0);
  assert.equal(device.counts.at(-1),3);
  await feed(run,['203'],['201','202']);
  assert.equal(device.counts.at(-1),1);
  await feed(run,['201','202','203']);
  assert.equal(device.counts.at(-1),1);
});
test('test pushes never count and unsupported badges do not block notifications',async () => {
  const device=installation(false), run=device.restart();
  await run('push',{data:{json:()=>({tag:'test-alert'})}});
  await push(run,'302');
  assert.equal(device.notifications.length,2);
  assert.deepEqual(device.counts,[]);
  const normal=installation();
  await normal.restart()('push',{data:{json:()=>({tag:'test-alert'})}});
  assert.deepEqual(normal.counts,[]);
});
test('only newly alerted jobs get matching feed and push identifiers across regions',async () => {
  const now=Date.now();
  const jobs=['Riyadh','Jeddah','Riyadh'].map((location,i)=>({location,status:'new',id:String(i),
    foundAt:new Date(now).toISOString(),url:'https://www.linkedin.com/jobs/view/'+(123+i)+'/'}));
  const state={jobs,subscriptions:[{endpoint:'phone'}]};
  enqueue(state,jobs.slice(0,2));
  const sent=[];
  await dispatch(state,async (_,payload)=>sent.push(JSON.parse(payload).badgeKey),()=>{},now);
  assert.deepEqual(sent.sort(),['linkedin:123','linkedin:124']);
  assert.equal(jobs[2].badgeKey,undefined);
  assert.deepEqual(jobs.slice(0,2).map(j=>j.badgeKey),sent);
});
