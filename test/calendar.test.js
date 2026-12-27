import test from 'node:test';
import assert from 'node:assert/strict';

test('calendar aligns the day slider with saved dates including month ends and leap day',async t=>{
  const nodes={};
  const get=id=>nodes[id]??={value:'all',clientWidth:0,querySelectorAll:()=>[]};
  globalThis.document={getElementById:get};
  globalThis.window={addEventListener(){}};
  t.after(()=>{delete globalThis.document;delete globalThis.window;});
  const {drawAnalysis}=await import('../public/analysis.js');
  get('year').value='2026';
  drawAnalysis(['2026-12-26','2026-12-27','2026-12-27','2026-12-27',
    '2026-01-01','2026-01-31','2026-04-30','2024-02-29','2025-12-28'].map(date=>['riyadh',date,12,'posted']));
  function day(n){
    get('day').value=n;
    get('day').oninput();
    assert.doesNotMatch(get('months').innerHTML,/NaN/);
    return get('daily').textContent;
  }
  assert.match(day(26),/Dec 1$/);
  assert.match(day(27),/Dec 3$/);
  assert.match(day(28),/Dec 0$/);
  assert.match(day(1),/Jan 1 /);
  assert.match(day(31),/Jan 1 /);
  assert.match(day(30),/Apr 1 /);
  assert.doesNotMatch(day(31),/Apr/);
  assert.doesNotMatch(day(29),/Feb/);
  get('year').value='2024';get('year').onchange();
  assert.match(day(29),/Feb 1 /);
});
