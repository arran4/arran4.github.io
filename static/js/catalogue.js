(() => {
  'use strict';
  const root = document.querySelector('[data-catalogue]');
  if (!root) return;
  const form = root.querySelector('[data-catalogue-filters]');
  const grid = root.querySelector('[data-catalogue-results]');
  if (!form || !grid) return;
  const owned = root.dataset.catalogue === 'repos';
  const fields = form.elements;
  const pageSize = 48;
  const cards = [...grid.querySelectorAll('[data-repo-card]')].map(el => ({
    el, name: el.dataset.name, language: el.dataset.language,
    topics: JSON.parse(el.dataset.topics || '[]'),
    lists: JSON.parse(el.dataset.starLists || '[]'),
    score: Number(el.dataset.stars) + Number(el.dataset.forks),
    known: el.dataset.countsKnown === 'true',
    release: Date.parse(el.dataset.release) || 0,
    updated: Date.parse(el.dataset.updated) || 0,
    archived: el.dataset.archived === 'true', forked: el.dataset.forked === 'true',
    search: el.textContent.toLocaleLowerCase()
  }));
  const defaults = {q:'', language:'', topic:'', sort:owned?'popularity':'updated', archived:!owned, forked:!owned};
  if (!owned) defaults.list = '';
  const textKeys = ['q','language','topic','sort', ...(!owned ? ['list'] : [])];
  function populate(select, values) {
    [...new Set(values)].sort((a,b)=>a.localeCompare(b)).forEach(value => {
      if (value) select.add(new Option(value,value));
    });
  }
  populate(fields.language,cards.map(c=>c.language));
  populate(fields.topic,cards.flatMap(c=>c.topics));
  let page=1;
  function read() {
    const params=new URLSearchParams(location.search);
    for (const key of textKeys) {
      const value=params.get(key) ?? defaults[key];
      // Unknown topics/languages remain selectable so stale deep links show an honest empty result.
      if ((key==='language'||key==='topic'||key==='list') && value && ![...fields[key].options].some(o=>o.value===value)) fields[key].add(new Option(value,value));
      fields[key].value=value;
      if(key==='sort' && !fields[key].value) fields[key].value=defaults[key];
    }
    for (const key of ['archived','forked']) fields[key].checked=params.has(key)?params.get(key)==='1':defaults[key];
    page=Math.max(1,parseInt(params.get('page'),10)||1);
  }
  function updateURL() {
    const u=new URL(location.href);
    for(const key of [...textKeys,'archived','forked']) {
      const value=typeof defaults[key]==='boolean'?fields[key].checked:fields[key].value;
      if(value===defaults[key])u.searchParams.delete(key);
      else u.searchParams.set(key,typeof value==='boolean'?(value?'1':'0'):value);
    }
    if(page>1)u.searchParams.set('page',String(page));else u.searchParams.delete('page');
    history.replaceState(null,'',u);
  }
  const count=root.querySelector('[data-catalogue-count]');
  const paging=root.querySelector('[data-catalogue-paging]');
  function render() {
    const q=fields.q.value.trim().toLocaleLowerCase();
    const name=(a,b)=>a.name.localeCompare(b.name);
    const popularity=(a,b)=>Number(b.known)-Number(a.known)||b.score-a.score||b.release-a.release||name(a,b);
    const sorters={popularity,release:(a,b)=>b.release-a.release||popularity(a,b),updated:(a,b)=>b.updated-a.updated||name(a,b),name};
    const visible=cards.filter(c=>(fields.archived.checked||!c.archived)&&(fields.forked.checked||!c.forked)&&(!fields.language.value||c.language===fields.language.value)&&(!fields.topic.value||c.topics.includes(fields.topic.value))&&(owned||!fields.list.value||c.lists.includes(fields.list.value))&&(!q||c.search.includes(q))).sort(sorters[fields.sort.value]||popularity);
    const pages=Math.max(1,Math.ceil(visible.length/pageSize));page=Math.min(page,pages);
    cards.forEach(c=>{c.el.hidden=true;});
    const start=(page-1)*pageSize;
    visible.slice(start,start+pageSize).forEach(c=>{grid.append(c.el);c.el.hidden=false;});
    count.textContent=visible.length?'Showing '+(start+1)+'–'+Math.min(start+pageSize,visible.length)+' of '+visible.length+' matching repositories':'No repositories match these filters.';
    paging.hidden=pages<=1;
    paging.querySelector('[data-page-number]').textContent='Page '+page+' of '+pages;
    paging.querySelector('[data-prev]').disabled=page===1;
    paging.querySelector('[data-next]').disabled=page===pages;
    updateURL();
  }
  form.addEventListener('submit',e=>e.preventDefault());
  form.addEventListener('input',()=>{page=1;render();});
  form.addEventListener('reset',e=>{e.preventDefault();for(const [key,value] of Object.entries(defaults)){if(typeof value==='boolean')fields[key].checked=value;else fields[key].value=value;}page=1;render();});
  paging.querySelector('[data-prev]').addEventListener('click',()=>{page--;render();count.scrollIntoView({block:'start'});});
  paging.querySelector('[data-next]').addEventListener('click',()=>{page++;render();count.scrollIntoView({block:'start'});});
  window.addEventListener('popstate',()=>{read();render();});
  read();form.hidden=false;render();
})();
