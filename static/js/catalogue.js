(() => {
  'use strict';
  const root = document.querySelector('[data-catalogue]');
  const logic = globalThis.CatalogueLogic;
  if (!root || !logic) return;
  const form = root.querySelector('[data-catalogue-filters]');
  const grid = root.querySelector('[data-catalogue-results]');
  if (!form || !grid) return;
  const owned = root.dataset.catalogue === 'repos';
  const fields = form.elements;
  const facetFields = ['topic','language', ...(!owned ? ['list'] : [])];
  const allowed = [...facetFields,'text'];
  const labels = {topic:'Topics',language:'Languages',list:'Stars lists',text:'Text'};
  const pageSize = 48;
  const cards = [...grid.querySelectorAll('[data-repo-card]')].map(el => ({
    el, name: el.dataset.name, language: el.dataset.language,
    topics: JSON.parse(el.dataset.topics || '[]'), lists: JSON.parse(el.dataset.starLists || '[]'),
    score: Number(el.dataset.stars) + Number(el.dataset.forks), known: el.dataset.countsKnown === 'true',
    release: Date.parse(el.dataset.release) || 0, updated: Date.parse(el.dataset.updated) || 0,
    archived: el.dataset.archived === 'true', forked: el.dataset.forked === 'true',
    search: el.textContent.toLocaleLowerCase()
  }));
  const defaults = {q:'',sort:owned?'popularity':'updated',archived:!owned,forked:!owned};
  const listNames = new Map(!owned ? [...fields.list.options].filter(o=>o.value).map(o=>[o.value,o.textContent]) : []);
  const valueLabel = (field,value) => field==='list' ? listNames.get(value)||value : value;
  const allValues = {
    topic:[...new Set(cards.flatMap(c=>c.topics))],
    language:[...new Set(cards.map(c=>c.language))],
    list:[...new Set([...listNames.keys(),...cards.flatMap(c=>c.lists)])]
  };
  for (const field of facetFields) allValues[field].sort((a,b)=>valueLabel(field,a).localeCompare(valueLabel(field,b)));
  const count = root.querySelector('[data-catalogue-count]');
  const paging = root.querySelector('[data-catalogue-paging]');
  const treeView = root.querySelector('[data-logic-tree]');
  const expr = root.querySelector('[data-expression]');
  const message = root.querySelector('[data-logic-message]');
  const targetLabel = root.querySelector('[data-add-target]');
  const facetPanels = root.querySelector('[data-facet-panels]');
  let tree = logic.group(), target = null, page=1, invalidURL=false;
  let eligible=[], visible=[], facetCounts={};

  function el(tag, text, className) {
    const node=document.createElement(tag);
    if(text!==undefined)node.textContent=text;
    if(className)node.className=className;
    return node;
  }
  function button(label, handler, title) {
    const node=el('button',label);node.type='button';node.addEventListener('click',handler);
    if(title)node.title=title;return node;
  }
  function notify(text, error=false) {message.textContent=text;message.classList.toggle('wb-logic-error',error);}
  function key(path) {return path.join('.');}
  function same(a,b) {return a!==null&&b!==null&&key(a)===key(b);}
  function display(field,value) {return labels[field]+': '+valueLabel(field,value);}
  function isActive(node) {return !node.disabled && (!logic.isGroup(node)||node.children.some(isActive));}

  function read() {
    const params=new URLSearchParams(location.search);
    fields.q.value=params.get('q')||'';
    fields.sort.value=params.get('sort')||defaults.sort;
    if(!fields.sort.value)fields.sort.value=defaults.sort;
    for(const field of ['archived','forked'])fields[field].checked=params.has(field)?params.get(field)==='1':defaults[field];
    page=Math.max(1,parseInt(params.get('page'),10)||1);
    target=null;invalidURL=false;
    try {tree=logic.fromURL(params,allowed);notify('');}
    catch(error) {tree=logic.group();invalidURL=true;notify('Invalid URL filter; showing the eligible catalogue. '+error.message,true);}
    expr.value=invalidURL?(params.get('filter')||''):logic.stringify(tree);
  }
  function updateURL() {
    const u=new URL(location.href);
    for(const field of Object.keys(defaults)) {
      const value=typeof defaults[field]==='boolean'?fields[field].checked:fields[field].value;
      if(value===defaults[field])u.searchParams.delete(field);
      else u.searchParams.set(field,typeof value==='boolean'?(value?'1':'0'):value);
    }
    if(!invalidURL){
      for(const field of facetFields)u.searchParams.delete(field);
      if(logic.isGroup(tree)&&!tree.children.length&&!tree.not&&!tree.disabled)u.searchParams.delete('filter');
      else u.searchParams.set('filter',logic.stringify(tree));
    }
    if(page>1)u.searchParams.set('page',String(page));else u.searchParams.delete('page');
    history.replaceState(null,'',u);
  }

  function commit(next, newTarget=target) {
    try {
      logic.validate(next,allowed);
      if(logic.stringify(next).length>logic.maxExpression)throw new Error('Expression is too long.');
      tree=next;target=newTarget;invalidURL=false;expr.value=logic.stringify(tree);page=1;
      notify('');render(true);
    } catch(error) {notify(error.message,true);}
  }
  function change(path, transform) {
    const next=logic.copy(tree);
    if(!path.length){commit(transform(next),null);return;}
    const parent=logic.at(next,path.slice(0,-1));
    parent.children[path.at(-1)]=transform(parent.children[path.at(-1)]);
    commit(next,target);
  }
  function remove(path) {
    if(!path.length){commit(logic.group(),null);return;}
    const next=logic.copy(tree);
    logic.at(next,path.slice(0,-1)).children.splice(path.at(-1),1);
    commit(next,null);
  }
  function addTerm(field,value,negated=false) {
    if(!value.trim())return;
    const term=logic.leaf(field,value);
    if(negated)term.not=true;
    if(target!==null){
      const next=logic.copy(tree);const n=logic.at(next,target);
      if(!n.children.some(c=>!logic.isGroup(c)&&c.field===field&&c.value===value&&!!c.not===negated&&!c.disabled))n.children.push(term);
      commit(next,target);
    } else commit(logic.smartAdd(tree,term),null);
  }
  function addGroup(path,op) {
    const next=logic.copy(tree);
    const parent=logic.at(next,path);
    parent.children.push(logic.group(op));
    commit(next,[...path,parent.children.length-1]);
  }
  function setTarget(path) {target=path;renderTree();}

  // Counts for each explicit clause/group are standalone within the eligible
  // scope. Disabled clauses are clearly inactive, not counted as false.
  function nodeCount(node) {return isActive(node)?eligible.reduce((n,c)=>n+(logic.evaluate(node,c)===true?1:0),0):null;}
  function renderTree() {
    treeView.replaceChildren();
    targetLabel.textContent=target===null?'Adding: smart grouping':'Adding to selected group';
    if(target!==null)targetLabel.append(' ',button('Use smart grouping',()=>setTarget(null)));
    function build(node,path,parentDisabled=false) {
      const container=el('div',undefined,'wb-logic-node'+(logic.isGroup(node)?' wb-logic-group':'')+(node.disabled||parentDisabled?' is-disabled':'')+(same(target,path)?' is-target':''));
      const row=el('div',undefined,'wb-logic-row');
      if(logic.isGroup(node)){
        const select=el('select');select.setAttribute('aria-label','Group operator');
        for(const op of ['and','or'])select.add(new Option(op.toUpperCase(),op));
        select.value=node.op;select.addEventListener('change',()=>change(path,n=>({...n,op:select.value})));row.append(select);
      } else {
        row.append(el('strong',display(node.field,node.value),'wb-logic-condition'));
      }
      if(node.not)row.append(el('span','NOT','wb-logic-not'));
      const n=nodeCount(node);
      row.append(el('small',n===null?'Inactive':n+' / '+eligible.length+' eligible','wb-logic-node-count'));
      const negate=button(node.not?'Remove NOT':'NOT',()=>change(path,n=>({...n,not:!n.not})));negate.setAttribute('aria-pressed',String(!!node.not));
      const enable=button(node.disabled?'Enable':'Disable',()=>change(path,n=>({...n,disabled:!n.disabled})));enable.setAttribute('aria-pressed',String(!!node.disabled));
      row.append(negate,enable,button('Remove',()=>remove(path)));
      if(!logic.isGroup(node)){
        row.append(button('Edit',()=>{
          const input=el('input');input.type='text';input.value=node.value;input.maxLength=500;input.setAttribute('aria-label','Condition value');
          const editor=el('div',undefined,'wb-logic-actions');
          const apply=()=>change(path,n=>({...n,value:input.value.trim()}));
          editor.append(input,button('Apply',apply),button('Cancel',renderTree));
          input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();apply();}if(e.key==='Escape')renderTree();});
          container.append(editor);input.focus();
        }));
      }
      container.append(row);
      if(logic.isGroup(node)){
        const actions=el('div',undefined,'wb-logic-actions');
        const targetButton=button(same(target,path)?'Adding here':'Add here',()=>setTarget(path),'Use this group instead of automatic grouping');
        targetButton.setAttribute('aria-pressed',String(same(target,path)));
        actions.append(targetButton,button('+ AND group',()=>addGroup(path,'and')),button('+ OR group',()=>addGroup(path,'or')));
        const textInput=el('input');textInput.type='text';textInput.maxLength=500;textInput.placeholder='Text condition';textInput.setAttribute('aria-label','Text condition for group');
        const addText=()=>{const text=textInput.value.trim();if(text){const next=logic.copy(tree);logic.at(next,path).children.push(logic.leaf('text',text));commit(next,path);}};
        textInput.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addText();}});
        actions.append(textInput,button('+ Text',addText));container.append(actions);
        const children=el('div',undefined,'wb-logic-children');
        node.children.forEach((child,i)=>children.append(build(child,[...path,i],parentDisabled||!!node.disabled)));
        if(!node.children.length)children.append(el('p','No conditions. Add a facet value or a nested group.','wb-local-meta'));
        container.append(children);
      }
      return container;
    }
    treeView.append(build(tree,[]));
  }

  const facetState={};
  for(const field of facetFields){
    const panel=el('section',undefined,'wb-logic-facet');
    const heading=el('h3',labels[field]);panel.append(heading);
    const input=el('input');input.type='search';input.placeholder='Find '+labels[field].toLowerCase();input.setAttribute('aria-label','Find '+labels[field].toLowerCase());
    const body=el('div',undefined,'wb-logic-values');
    const more=button('Show all',()=>{facetState[field].expanded=!facetState[field].expanded;renderFacet(field);});
    facetState[field]={input,body,more,expanded:false};
    input.addEventListener('input',()=>{facetState[field].expanded=false;renderFacet(field);});
    panel.append(input,body,more);facetPanels.append(panel);
  }
  function renderFacet(field) {
    const state=facetState[field], map=facetCounts[field];
    const query=state.input.value.toLocaleLowerCase().trim();
    const values=allValues[field].filter(v=>valueLabel(field,v).toLocaleLowerCase().includes(query));
    const stats=v=>map.get(v)||{current:0,eligible:0};
    values.sort((a,b)=>stats(b).eligible-stats(a).eligible||valueLabel(field,a).localeCompare(valueLabel(field,b)));
    state.body.replaceChildren();
    for(const value of values.slice(0,state.expanded?values.length:16)){
      const c=stats(value), item=el('div',undefined,'wb-logic-value');
      const add=button(valueLabel(field,value),()=>addTerm(field,value), 'Add '+display(field,value));
      add.setAttribute('aria-label','Add '+display(field,value)+'; '+c.current+' current, '+c.eligible+' eligible');
      const exclude=button('NOT',()=>addTerm(field,value,true),'Exclude '+display(field,value));
      exclude.setAttribute('aria-label','Exclude '+display(field,value));
      item.append(add,exclude,el('small',c.current+' / '+c.eligible));state.body.append(item);
    }
    if(!values.length)state.body.append(el('p','No matching filter values.','wb-local-meta'));
    state.more.hidden=values.length<=16;state.more.textContent=state.expanded?'Show fewer':'Show all '+values.length;
    state.more.setAttribute('aria-expanded',String(state.expanded));
  }
  function refreshFacets() {
    facetCounts=logic.facets(eligible,new Set(visible));
    for(const field of facetFields) {
      const select=fields[field];select.replaceChildren(new Option('Choose '+labels[field].toLowerCase(),''));
      for(const value of allValues[field]){
        const c=facetCounts[field].get(value)||{current:0,eligible:0};
        select.add(new Option(valueLabel(field,value)+' ('+c.current+' / '+c.eligible+')',value));
      }
      renderFacet(field);
    }
  }

  function render(refreshControls=false) {
    const q=fields.q.value.trim().toLocaleLowerCase();
    const name=(a,b)=>a.name.localeCompare(b.name);
    const popularity=(a,b)=>Number(b.known)-Number(a.known)||b.score-a.score||b.release-a.release||name(a,b);
    const sorters={popularity,release:(a,b)=>b.release-a.release||popularity(a,b),updated:(a,b)=>b.updated-a.updated||name(a,b),name};
    eligible=cards.filter(c=>(fields.archived.checked||!c.archived)&&(fields.forked.checked||!c.forked)&&(!q||c.search.includes(q)));
    visible=eligible.filter(c=>logic.matches(tree,c)).sort(sorters[fields.sort.value]||popularity);
    const pages=Math.max(1,Math.ceil(visible.length/pageSize));page=Math.min(page,pages);
    cards.forEach(c=>{c.el.hidden=true;});
    const start=(page-1)*pageSize;
    visible.slice(start,start+pageSize).forEach(c=>{grid.append(c.el);c.el.hidden=false;});
    count.textContent=visible.length?'Showing '+(start+1)+'–'+Math.min(start+pageSize,visible.length)+' of '+visible.length+' matching repositories ('+eligible.length+' eligible)':'No repositories match these filters ('+eligible.length+' eligible).';
    paging.hidden=pages<=1;
    paging.querySelector('[data-page-number]').textContent='Page '+page+' of '+pages;
    paging.querySelector('[data-prev]').disabled=page===1;
    paging.querySelector('[data-next]').disabled=page===pages;
    if(refreshControls){refreshFacets();renderTree();}
    updateURL();
  }

  form.addEventListener('submit',e=>e.preventDefault());
  for(const field of facetFields)fields[field].addEventListener('change',()=>{const value=fields[field].value;fields[field].value='';addTerm(field,value);});
  for(const field of Object.keys(defaults))fields[field].addEventListener(field==='q'?'input':'change',()=>{page=1;render(true);});
  form.addEventListener('reset',e=>{
    e.preventDefault();
    for(const [field,value] of Object.entries(defaults)){if(typeof value==='boolean')fields[field].checked=value;else fields[field].value=value;}
    for(const state of Object.values(facetState)){state.input.value='';state.expanded=false;}
    commit(logic.group(),null);
  });
  root.querySelector('[data-clear-logic]').addEventListener('click',()=>commit(logic.group(),null));
  root.querySelector('[data-apply-expression]').addEventListener('click',()=>{try{commit(logic.parse(expr.value,allowed),null);}catch(error){notify(error.message,true);}});
  async function copyText(value) {
    try{await navigator.clipboard.writeText(value);notify('Copied.');}
    catch(_){expr.focus();expr.select();notify('Clipboard unavailable; select and copy the expression or address manually.',true);}
  }
  root.querySelector('[data-copy-expression]').addEventListener('click',()=>copyText(logic.stringify(tree)));
  root.querySelector('[data-copy-link]').addEventListener('click',()=>copyText(location.href));
  paging.querySelector('[data-prev]').addEventListener('click',()=>{page--;render();count.scrollIntoView({block:'start'});});
  paging.querySelector('[data-next]').addEventListener('click',()=>{page++;render();count.scrollIntoView({block:'start'});});
  // Clicking an existing catalogue chip adds to the current expression. The
  // real URL still works for modified clicks, new tabs and old bookmarks.
  grid.addEventListener('click',e=>{
    if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
    const link=e.target.closest('a');if(!link)return;
    const u=new URL(link.href,location.href);
    if(u.origin!==location.origin||u.pathname!==location.pathname)return;
    for(const field of facetFields)if(u.searchParams.has(field)){e.preventDefault();addTerm(field,u.searchParams.get(field));break;}
  });
  window.addEventListener('popstate',()=>{read();render(true);});
  read();form.hidden=false;render(true);
})();
