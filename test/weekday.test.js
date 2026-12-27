import test from 'node:test';
import assert from 'node:assert/strict';

test('weekday clocks use all years, preserve selection on refresh and respect region and detection settings',async t=>{
  const nodes={};
  const buttons=Array.from({length:7},(_,weekday)=>({dataset:{weekday},setAttribute(k,v){this[k]=v;}}));
  const get=id=>nodes[id]??={value:'all',clientWidth:0,querySelectorAll:()=>buttons};
  globalThis.document={getElementById:get};
  globalThis.window={addEventListener(){}};
  t.after(()=>{delete globalThis.document;delete globalThis.window;});
  get('useFound').checked=true;
  const {drawAnalysis}=await import('../public/analysis.js');
  drawAnalysis([['riyadh','2026-12-21',0,'posted'],['rest','2025-12-22',12,'estimated'],
    ['riyadh','2026-12-14',16,'detected'],['rest','2026-12-15',9,'posted']]);
  function select(i){
    get('week').onclick({target:{closest:()=>buttons[i]}});
    assert.equal(buttons[i]['aria-pressed'],'true');
    assert.equal(buttons.filter(b=>b['aria-pressed']==='true').length,1);
  }
  function check(am,pm){
    const svg=get('weekdayClocks').innerHTML;
    assert.deepEqual([...svg.matchAll(/>(\d+) jobs<\/text>/g)].map(m=>+m[1]),[am,pm]);
  }
  for(let i=0;i<7;i++)select(i);
  select(1);check(1,2);
  assert.match(get('weekdayClocks').innerHTML,/12 AM: 1/);
  assert.match(get('weekdayClocks').innerHTML,/12 PM: 1/);
  get('hourPeriod').value='today';get('hourPeriod').onchange();check(1,2);
  get('area').value='rest';get('area').onchange();check(0,1);
  get('area').value='riyadh';get('area').onchange();check(1,1);
  get('useFound').checked=false;get('useFound').onchange();check(1,0);
  select(2);check(0,0);
  get('area').value='all';get('area').onchange();check(1,0);
  drawAnalysis([['rest','2026-12-15',17,'posted']]);check(0,1);
});
