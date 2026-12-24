// Only expand a complete saved title. A scoped title such as Regional Finance
// Manager must never turn into a search for all managers by itself.
const families = [
  ['finance controller','financial controller','controller finance','controller of finance'],
  ['finance manager','financial manager','manager finance','manager of finance'],
  ['finance director','financial director','director finance','director of finance'],
  ['head of finance','head finance','finance head'],
  ['finance lead','finance leader','financial lead','financial leader'],
  // Keep spelling exceptions scoped to this role. Do not match arbitrary
  // partners or rely on LinkedIn correcting a quoted title.
  ['finance business partner','financial business partner','business partner finance',
   'business partner for finance','business finance partner',
   'finance bussines partner','finance bussiness partner','finance busines partner',
   'finance buisness partner','finance busienss partner'],
  ['chief financial officer','chief finance officer','cfo']
];
for (const area of ['commercial','corporate','group','regional','operations','business','country','strategic','project']) {
  families.push([area+' finance manager',area+' financial manager','finance manager '+area,'manager '+area+' finance']);
}
families.push(['commercial finance partner','commercial finance business partner','finance business partner commercial']);
families.push(['business finance lead','business finance leader','finance lead business']);
const aliases = new Map(families.flatMap(group=>group.map(name=>[name,group])));

export function titleForm(text) {
  return String(text || '').toLowerCase().replace(/\bc\.\s*f\.\s*o\b\.?/gi,'cfo')
    .replace(/[,،:|/\u2010-\u2015\u2212-]+/gu,' ').replace(/\s+/g,' ').trim();
}

export function titlePlan(titles, enabled=true) {
  const saved = new Set(titles.map(titleForm));
  const phrases = new Map();
  for (const original of titles) {
    const form = titleForm(original);
    const group = enabled && aliases.get(form);
    const names = group || [original];
    for (const name of names) {
      const key = enabled ? titleForm(name) : name.toLowerCase();
      if (key && !phrases.has(key)) phrases.set(key,group ? key : original);
    }
  }
  const all = [...phrases.values()];
  // Keep the narrower variants locally. A quoted contiguous subphrase
  // already covers the longer title in the single OR search.
  const search = enabled ? all.filter(name => !all.some(other =>
    other !== name && (' '+name.toLowerCase()+' ').includes(' '+other.toLowerCase()+' ')
  )) : all;
  return {all,search,added:all.filter(name=>!saved.has(titleForm(name)))};
}
