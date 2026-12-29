const $=id=>document.getElementById(id);
const names='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const colors='63d8ff ff9676 c49aff f8d15f 58d6ae ff7bb2 879fff c3e875 ffb94c 6fe2e2 e493ff ff656e'.split(' ').map(x=>'#'+x);
const today=()=>new Date(Date.now()+10800000).toISOString().slice(0,10);
let records=[], selected=-1, series=[], signature='';
const bins=n=>Array(n).fill(0);
const sum=a=>a.reduce((x,y)=>x+y,0);

function bars(values,labels,heat=false,max=Math.max(1,...values)){
  return '<div class="a-bars">'+values.map((n,i)=>{
    const ratio=n/max;
    const color=heat ? 'hsl('+Math.round(47*(1-ratio))+' 92% 64%)' : '#45d5ba';
    return '<div><b>'+n+'</b><i style="height:'+Math.round(68*ratio)+'px;background:'+color+'"></i><span>'+labels[i]+'</span></div>';
  }).join('')+'</div>';
}
function hourClock(hours,offset){
  const half=hours.slice(offset,offset+12);
  const period=offset?'PM':'AM';
  const max=Math.max(1,...hours);
  const point=(angle,r)=>{
    const a=angle*Math.PI/180;
    return [100+r*Math.sin(a),100-r*Math.cos(a)];
  };
  const description=half.map((n,i)=>(i||12)+' '+period+': '+n).join(', ');
  const sectors=half.map((n,i)=>{
    const a=i*30;
    const [hx,hy]=point(a,89),[cx,cy]=point(a,57);
    const fill=n?'hsl('+Math.round(47*(1-n/max))+' 92% 64%)':'#243c54';
    const path='M'+point(a-14,74)+' A74 74 0 0 1 '+point(a+14,74)+' L'+point(a+14,40)+' A40 40 0 0 0 '+point(a-14,40)+' Z';
    return `<g><title>${i||12} ${period} · ${n} jobs</title>
      <path fill="${fill}" d="${path}"/>
      <text x="${hx}" y="${hy}" fill="#d7e4f2" font-size="14">${i||12}</text>
      <text x="${cx}" y="${cy}" fill="${n?'#101b29':'#91a7bc'}" font-size="${n>99?10:14}" font-weight="700">${n}</text></g>`;
  }).join('');
  return `<svg viewBox="0 0 200 200" role="img" aria-label="${description}" text-anchor="middle" dominant-baseline="central">
    ${sectors}
    <text x="100" y="89" font-weight="700" fill="#fff" font-size="21">${period}</text>
    <text x="100" y="111" fill="#bdccdc" font-size="13">${sum(half)} jobs</text>
  </svg>`;
}

const weekdays='Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const weekdayOf=date=>new Date(date+'T00:00:00Z').getUTCDay();
let weekday=weekdayOf(today());
let byDay=[];

function showWeekday(){
  const rows=byDay[weekday], hours=bins(24);
  let found=0,estimated=0;
  for(const [,,h,k] of rows){
    if(!Number.isInteger(h)||h<0||h>23)continue;
    if(k==='detected'||k==='fallback'){
      if(!$('useFound').checked)continue;
      found++;
    }
    if(k==='estimated')estimated++;
    hours[h]++;
  }
  for(const button of $('week').querySelectorAll('button')){
    button.setAttribute('aria-pressed',String(+button.dataset.weekday===weekday));
  }
  const total=sum(hours);
  $('weekdayTitle').textContent=weekdays[weekday]+' · '+rows.length+(rows.length===1?' job':' jobs');
  $('weekdayClocks').innerHTML=hourClock(hours,0)+hourClock(hours,12);
  $('weekdayBasis').textContent=!rows.length?'No matches on this weekday.':
    !total?'No hours available with the current settings.':
    'Riyadh time · '+(total-found-estimated)+' reported · '+estimated+' estimated · '+found+' by detection · '+(rows.length-total)+' excluded';
}
$('week').onclick=event=>{
  const button=event.target.closest('button[data-weekday]');
  if(!button)return;
  weekday=+button.dataset.weekday;
  showWeekday();
};

function render(){
  const appliedOnly=$('appliedOnly').checked, region=$('area').value;
  const rows=records.filter(([area,,,,applied])=>
    (!appliedOnly || applied) && (region==='all' ? area==='riyadh'||area==='rest' : area===region));
  byDay=Array.from({length:7},()=>[]);
  const hours=bins(24),years=new Set([today().slice(0,4)]);
  const localDay=today(), todayOnly=$('hourPeriod').value==='today';
  let inPeriod=0;
  let estimated=0,found=0,dateFallback=0;
  for(const row of rows){
    const [,d,h,k]=row;
    if(d){
      byDay[weekdayOf(d)].push(row);
      years.add(d.slice(0,4));
      if(k==='fallback')dateFallback++;
    }
    if(todayOnly && d!==localDay) continue;
    inPeriod++;
    if(h==null) continue;
    if(k==='detected'||k==='fallback'){
      if(!$('useFound').checked) continue;
      found++;
    }
    if(k==='estimated')estimated++;
    hours[h]++;
  }
  const week=byDay.map(group=>group.length);
  $('hourTotal').textContent=(todayOnly?'Today':'All time')+' · '+inPeriod+(inPeriod===1?' match':' matches')+' · Riyadh time (UTC+3)';
  $('summary').textContent='All time · '+rows.length+(rows.length===1?' match':' matches')+' · '+(appliedOnly?'Applied only':'All statuses')+' · '+sum(week)+' dated'+(dateFallback?' ('+dateFallback+' by detection date)':'');
  const labels=hours.map((_,i)=>String(i).padStart(2,'0'));
  $('hours').innerHTML=[0,12].map(i=>bars(hours.slice(i,i+12),labels.slice(i,i+12),true,Math.max(1,...hours))).join('');
  $('hourClocks').innerHTML=hourClock(hours,0)+hourClock(hours,12);
  $('basis').textContent=(sum(hours)-found-estimated)+' reported · '+estimated+' estimated from listing age · '+found+' by detection · '+(inPeriod-sum(hours))+' excluded';
  const maxWeek=Math.max(1,...week);
  $('week').innerHTML='<div class="a-bars">'+week.map((n,i)=>
    `<button type="button" data-weekday="${i}" aria-controls="weekdayDetail" aria-label="${weekdays[i]}, ${n} jobs">
      <b>${n}</b><i style="height:${Math.round(68*n/maxWeek)}px"></i><span>${weekdays[i].slice(0,3)}</span>
    </button>`).join('')+'</div>';
  showWeekday();
  const previous=$('year').value;
  $('year').innerHTML=[...years].sort().reverse().map(y=>'<option>'+y+'</option>').join('');
  $('year').value=years.has(previous)?previous:localDay.slice(0,4);
  const year=$('year').value;
  series=names.map((_,i)=>bins(new Date(Date.UTC(+year,i+1,0)).getUTCDate()));
  for(const [,d] of rows) if(d.startsWith(year+'-')) series[+d.slice(5,7)-1][+d.slice(8)-1]++;
  plot();
}
function plot(){
  if(!series.length)return;
  const day=+$('day').value;
  $('dayLabel').textContent='Day '+day;
  const active=i=>selected<0||selected===i;
  $('months').innerHTML=names.map((m,i)=>'<button style="--ink:'+colors[i]+'" aria-pressed="'+active(i)+'" data-month="'+i+'">'+m+' <b>'+sum(series[i])+'</b></button>').join('');
  $('daily').textContent=names.map((m,i)=>active(i)&&series[i][day-1]!=null?m+' '+series[i][day-1]:'').filter(Boolean).join('  ·  ') || 'No such date';
  const canvas=$('trend'),w=canvas.clientWidth,h=212;
  if(!w)return;
  const scale=window.devicePixelRatio||1;
  canvas.width=w*scale;canvas.height=h*scale;
  const c=canvas.getContext('2d');c.scale(scale,scale);
  const peak=Math.max(1,...series.filter((_,i)=>active(i)).flat()),step=Math.ceil(peak/4),max=step*Math.ceil(peak/step);
  const x=i=>28+(w-40)*i/30,y=n=>182-159*n/max;
  c.font='11px system-ui';c.fillStyle='#b6c8dc';c.textAlign='right';
  for(let n=0;n<=max;n+=step){
    c.fillText(n,21,y(n)+4);c.fillStyle='#29415b';c.fillRect(28,y(n),w-40,1);c.fillStyle='#b6c8dc';
  }
  c.textAlign='center';
  for(let i=0;i<=30;i+=w<450?3:2)c.fillText(i+1,x(i),202);
  c.fillStyle='#7390a9';c.fillRect(x(day-1),15,1,170);
  for(const [m,a] of series.entries()){
    if(!active(m)||(!sum(a)&&selected<0))continue;
    c.beginPath();c.moveTo(x(0),y(a[0]));
    for(let i=1;i<a.length;i++){
      const mid=(x(i-1)+x(i))/2;
      c.bezierCurveTo(mid,y(a[i-1]),mid,y(a[i]),x(i),y(a[i]));
    }
    c.strokeStyle=c.fillStyle=colors[m];c.lineWidth=2;c.stroke();
    a.forEach((v,i)=>{if(v||day===i+1){c.beginPath();c.arc(x(i),y(v),day===i+1?4:2.5,0,Math.PI*2);c.fill();}});
  }
  if(!series.some((a,i)=>active(i)&&sum(a))){c.fillStyle='#c8d5e4';c.fillText('No matches in this period',w/2,94);}
}
$('day').value=+today().slice(8);
$('day').oninput=plot;
$('trend').onclick=e=>{$('day').value=1+Math.round((e.offsetX-28)*30/(e.currentTarget.clientWidth-40));plot();};
$('months').onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  const i=+b.dataset.month;selected=selected===i?-1:i;plot();
  $('months').children[i].focus({preventScroll:true});
};
for(const id of ['area','year','useFound','hourPeriod','appliedOnly']) $(id).onchange=render;
window.addEventListener('resize',plot);
export function drawAnalysis(rows){
  if(!Array.isArray(rows))return;
  const key=today()+JSON.stringify(rows);
  if(signature===key){if($('trend').width!==Math.floor($('trend').clientWidth*(window.devicePixelRatio||1)))plot();return;}
  signature=key;records=rows;render();
}
