import test from 'node:test';
import assert from 'node:assert/strict';
import {analysisRows,remember} from '../src/analysis.js';

test('one applied filter controls every chart and follows status changes without moving dates',async t=>{
  const nodes={};
  const get=id=>nodes[id]??={value:'all',clientWidth:0,querySelectorAll:()=>[]};
  globalThis.document={getElementById:get};
  globalThis.window={addEventListener(){}};
  t.after(()=>{delete globalThis.document;delete globalThis.window;});
  const {drawAnalysis}=await import('../public/analysis.js');
  const state={jobs:['applied','applied_before','hidden','new'].map((status,i)=>({
    id:'linkedin:'+i,url:'https://sa.linkedin.com/jobs/view/example-'+i,
    location:i===1?'Jeddah, Saudi Arabia':'Riyadh',status,hasPostingTime:true,
    publishedAt:i===1?'2026-12-21T12:00:00Z':'2026-12-21T06:00:00Z',appliedAt:'2026-12-25T12:00:00Z'
  }))};
  remember(state,state.jobs);
  get('year').value='2026';
  drawAnalysis(analysisRows(state));
  get('day').value=21;
  get('week').onclick({target:{closest:()=>({dataset:{weekday:'1'}})}});
  function check(am,pm){
    const count=am+pm;
    assert.match(get('hourTotal').textContent,new RegExp('· '+count+' match'));
    assert.match(get('week').innerHTML,new RegExp('Monday, '+count+' jobs'));
    assert.equal(get('hours').innerHTML.split('<b>').slice(1).reduce((n,x)=>n+parseInt(x),0),count);
    for(const id of ['hourClocks','weekdayClocks']){
      assert.deepEqual([...get(id).innerHTML.matchAll(/>(\d+) jobs<\/text>/g)].map(m=>+m[1]),[am,pm]);
    }
    assert.ok(get('daily').textContent.endsWith('Dec '+count));
    assert.ok(get('months').innerHTML.includes('Dec <b>'+count+'</b>'));
  }
  get('day').oninput();check(3,1);
  get('appliedOnly').checked=true;get('appliedOnly').onchange();check(1,1);
  get('area').value='rest';get('area').onchange();check(0,1);
  state.jobs[1].status='new';drawAnalysis(analysisRows(state));check(0,0);
  get('area').value='all';get('area').onchange();check(1,0);
  state.jobs[3].status='applied';drawAnalysis(analysisRows(state));check(2,0);
  get('appliedOnly').checked=false;get('appliedOnly').onchange();check(3,1);
});
