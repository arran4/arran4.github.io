(() => {
  'use strict';
  const root=document.querySelector('[data-catalogue]'), logic=globalThis.CatalogueLogic;
  if(!root||!logic)return;
  const form=root.querySelector('[data-catalogue-filters]'), grid=root.querySelector('[data-catalogue-results]');
  if(!form||!grid)return;
  const owned=root.dataset.catalogue==='repos', fields=form.elements, pageSize=48;
  const facetFields=['topic','language',...(!owned?['list']:[])], allowed=[...facetFields,'text'];
  const labels={topic:'Topic',language:'Language',list:'Stars list',text:'Text'};
  const cards=[...grid.querySelectorAll('[data-repo-card]')].map(el=>({
    el,name:el.dataset.name,language:el.dataset.language,topics:JSON.parse(el.dataset.topics||'[]'),lists:JSON.parse(el.dataset.starLists||'[]'),
    score:Number(el.dataset.stars)+Number(el.dataset.forks),known:el.dataset.countsKnown==='true',
    release:Date.parse(el.dataset.release)||0,updated:Date.parse(el.dataset.updated)||0,
    archived:el.dataset.archived==='true',forked:el.dataset.forked==='true',search:el.textContent.toLocaleLowerCase()
  }));
  const defaults={q:'',sort:owned?'popularity':'updated',archived:!owned,forked:!owned};
  const listNames=new Map(!owned?[...fields.list.options].filter(o=>o.value).map(o=>[o.value,o.textContent]):[]);
  const valueLabel=(field,value)=>field==='list'?listNames.get(value)||value:value;
  const values={
    topic:[...new Set(cards.flatMap(c=>c.topics))],
    language:[...new Set(cards.map(c=>c.language))],
    list:[...new Set([...listNames.keys(),...cards.flatMap(c=>c.lists)])]
  };
  const name=(a,b)=>a.name.localeCompare(b.name);
  const popularity=(a,b)=>Number(b.known)-Number(a.known)||b.score-a.score||b.release-a.release||name(a,b);
  const sorters={popularity,release:(a,b)=>b.release-a.release||popularity(a,b),updated:(a,b)=>b.updated-a.updated||name(a,b),name};
  const sorted=new Map();
  const get=s=>root.querySelector(s);
  const count=get('[data-catalogue-count]'),paging=get('[data-catalogue-paging]');
  const panel=get('[data-logic-panel]'),treeView=get('[data-logic-tree]');
  const message=get('[data-logic-message]'),targetLabel=get('[data-add-target]'),expr=get('[data-expression]');
  const picker=get('[data-picker]'),settings=get('[data-settings]'),pickerField=get('[data-picker-field]'),pickerSearch=get('[data-picker-search]');
  const pickerValues=get('[data-facet-panels]'),pickerMore=get('[data-picker-more]'),pickerSelected=get('[data-picker-selected]'),pickerApply=get('[data-picker-apply]');
  let tree=logic.group(),predicate=null,target=null,page=1,invalidURL=false;
  let eligible=[],visible=[],mounted=cards.slice(),facetCounts=null,scopeKey=null,resultKey=null;
  const staged=new Map();
  let pickerLimit=40,searchTimer=null,pickerTimer=null,dragSource=null,moveSource=null,menu=null,menuAnchor=null,treeDirty=true;
  const pathKey=path=>path.join('.');
  const samePath=(a,b)=>a!==null&&b!==null&&pathKey(a)===pathKey(b);
  const label=(field,value)=>labels[field]+': '+valueLabel(field,value);
  const active=node=>!node.disabled&&(!logic.isGroup(node)||node.children.some(active));

  function el(tag,text,cls) {
    const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;
  }
  function button(text,action,title) {
    const n=el('button',text);n.type='button';n.addEventListener('click',action);if(title)n.title=title;return n;
  }
  function notify(text,error=false){message.textContent=text;message.classList.toggle('wb-logic-error',error);}
  function cancelSearch(){clearTimeout(searchTimer);searchTimer=null;}
  function flushSearch(){if(searchTimer!==null){cancelSearch();page=1;render();}}
  function read() {
    const p=new URLSearchParams(location.search);
    fields.q.value=p.get('q')||'';fields.sort.value=p.get('sort')||defaults.sort;
    if(!fields.sort.value)fields.sort.value=defaults.sort;
    for(const field of ['archived','forked'])fields[field].checked=p.has(field)?p.get(field)==='1':defaults[field];
    page=Math.max(1,parseInt(p.get('page'),10)||1);target=null;moveSource=null;invalidURL=false;
    try{tree=logic.fromURL(p,allowed);notify('');}
    catch(error){tree=logic.group();invalidURL=true;notify('Invalid URL filter; showing eligible repositories. '+error.message,true);}
    predicate=logic.compile(tree);expr.value=invalidURL?(p.get('filter')||''):logic.stringify(tree);
    treeDirty=true;scopeKey=null;resultKey=null;
  }
  function updateURL() {
    const u=new URL(location.href);
    for(const field of Object.keys(defaults)){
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
    if(u.href!==location.href)history.replaceState(null,'',u);
  }
  function commit(next,newTarget=null) {
    try{
      logic.validate(next,allowed);
      const serialized=logic.stringify(next);
      if(serialized.length>logic.maxExpression)throw new Error('Expression is too long.');
      cancelSearch();tree=next;predicate=logic.compile(tree);target=newTarget;moveSource=null;dragSource=null;invalidURL=false;
      expr.value=serialized;page=1;treeDirty=true;resultKey=null;notify('');closeMenu();render();
      return true;
    }catch(error){notify(error.message,true);return false;}
  }
  function change(path,fn) {
    const next=logic.copy(tree);
    if(!path.length)return commit(fn(next));
    const parent=logic.at(next,path.slice(0,-1));
    parent.children[path.at(-1)]=fn(parent.children[path.at(-1)]);
    return commit(next,target);
  }
  function remove(path) {
    if(!path.length)return commit(logic.group());
    const next=logic.copy(tree);logic.at(next,path.slice(0,-1)).children.splice(path.at(-1),1);
    return commit(next);
  }
  function addTerms(terms,destination=target) {
    try{return commit(logic.addMany(tree,terms,destination),destination);}
    catch(error){notify(error.message,true);return false;}
  }
  function addGroup(path,op) {
    const next=logic.copy(tree), group=logic.at(next,path);
    group.children.push(logic.group(op));
    if(commit(next,[...path,group.children.length-1]))openPicker([...path,group.children.length-1]);
  }
  function moveTo(source,dest,op='and',mode='group') {
    try{return commit(logic.move(tree,source,dest,op,mode));}
    catch(error){notify(error.message,true);return false;}
  }
  function closeMenu(restore=false){
    if(menu){const anchor=menuAnchor;menu.remove();menu=null;menuAnchor=null;if(restore&&anchor?.isConnected)anchor.focus();}
  }
  function closePicker(){
    if(picker.open)picker.open=false;
    staged.clear();pickerSearch.value='';pickerLimit=40;
    if(target!==null){target=null;treeDirty=true;renderTree();}
  }
  function closePopovers(except=null){
    if(picker!==except)closePicker();
    if(settings!==except)settings.open=false;
    closeMenu();
  }
  function openPicker(path=null,field=null) {
    flushSearch();closePopovers(picker);target=path;treeDirty=true;renderTree();
    if(field)pickerField.value=field;
    if(!picker.open)picker.open=true;
    renderPicker();pickerSearch.focus();
  }

  // One bounded picker, constructed only when open. Checkbox changes stage
  // values without recalculating results or rebuilding the tree.
  const stageKey=(field,value)=>JSON.stringify([field,value]);
  function stage(field,value) {
    const k=stageKey(field,value);
    if(staged.has(k))staged.delete(k);else staged.set(k,logic.leaf(field,value));
    pickerSelected.textContent=staged.size?staged.size+' selected':'';
    pickerApply.disabled=!staged.size;
  }
  function renderPicker() {
    if(!picker.open)return;
    if(!facetCounts)facetCounts=logic.facets(eligible,new Set(visible));
    const field=pickerField.value, query=pickerSearch.value.trim().toLocaleLowerCase();
    const fragment=document.createDocumentFragment();
    if(field==='text'){
      const value=pickerSearch.value.trim();
      if(value){
        const add=button(staged.has(stageKey(field,value))?'Remove text: '+value:'Add text: '+value,()=>{stage(field,value);renderPicker();});
        fragment.append(add);
      }else fragment.append(el('p','Enter a word or phrase.','wb-picker-hint'));
      pickerMore.hidden=true;
    }else{
      const candidates=(field==='all'?facetFields:[field]).flatMap(f=>values[f].map(value=>({field:f,value,label:valueLabel(f,value)})));
      const stats=option=>facetCounts[option.field].get(option.value)||{current:0,eligible:0};
      const options=candidates.filter(option=>option.label.toLocaleLowerCase().includes(query));
      options.sort((a,b)=>stats(b).eligible-stats(a).eligible||a.label.localeCompare(b.label)||a.field.localeCompare(b.field));
      for(const option of options.slice(0,pickerLimit)){
        const c=stats(option),row=el('label',undefined,'wb-picker-value'),input=el('input');
        input.type='checkbox';input.checked=staged.has(stageKey(option.field,option.value));
        input.addEventListener('change',()=>stage(option.field,option.value));
        const title=el('span',field==='all'?label(option.field,option.value):option.label);
        const number=el('small',c.current+' / '+c.eligible);
        number.title=c.current+' current / '+c.eligible+' eligible';
        row.append(input,title,number);fragment.append(row);
      }
      if(!options.length)fragment.append(el('p','No matching values.','wb-picker-hint'));
      pickerMore.hidden=options.length<=pickerLimit;
      pickerMore.textContent='More ('+Math.min(pickerLimit,options.length)+' / '+options.length+')';
    }
    const scroll=pickerValues.scrollTop;
    pickerValues.replaceChildren(fragment);pickerValues.scrollTop=scroll;
    pickerSelected.textContent=staged.size?staged.size+' selected':'';
    pickerApply.disabled=!staged.size;
  }
  picker.addEventListener('toggle',()=>{
    if(picker.open){closePopovers(picker);flushSearch();renderPicker();pickerSearch.focus();}
    else closePicker();
  });
  settings.addEventListener('toggle',()=>{if(settings.open){closePopovers(settings);expr.value=invalidURL?expr.value:logic.stringify(tree);}});
  pickerField.addEventListener('change',()=>{pickerSearch.value='';pickerLimit=40;pickerValues.scrollTop=0;renderPicker();pickerSearch.focus();});
  pickerSearch.addEventListener('input',()=>{clearTimeout(pickerTimer);pickerTimer=setTimeout(()=>{pickerLimit=40;pickerValues.scrollTop=0;renderPicker();},80);});
  pickerMore.addEventListener('click',()=>{pickerLimit+=40;renderPicker();});
  pickerApply.addEventListener('click',()=>{if(staged.size&&addTerms([...staged.values()])){closePicker();picker.querySelector('summary').focus();}});
  pickerSearch.addEventListener('keydown',e=>{
    if(e.key==='Enter'){e.preventDefault();if(pickerField.value==='text'&&pickerSearch.value.trim()){
      const value=pickerSearch.value.trim();if(!staged.has(stageKey('text',value)))stage('text',value);renderPicker();
    }else pickerValues.querySelector('input')?.focus();}
  });

  function nodeCount(node) {
    if(!active(node))return 'Inactive';
    const fn=logic.compile(node);
    return eligible.reduce((n,c)=>n+(fn(c)?1:0),0)+' eligible';
  }
  function showMenu(anchor,node,path) {
    if(menuAnchor===anchor){closeMenu(true);return;}
    closePopovers();
    const box=el('div',undefined,'wb-node-menu wb-popover-panel');
    box.append(button(node.not?'Remove NOT':'Exclude (NOT)',()=>change(path,n=>({...n,not:!n.not}))),
      button(node.disabled?'Enable':'Disable',()=>change(path,n=>({...n,disabled:!n.disabled}))));
    if(logic.isGroup(node)){
      box.append(button('Add values here',()=>{closeMenu();openPicker(path);}),
        button('Add AND group',()=>addGroup(path,'and')),button('Add OR group',()=>addGroup(path,'or')));
    }else {
      box.append(button('Edit value',()=>{
        box.replaceChildren();const input=el('input');input.type='text';input.maxLength=500;input.value=node.value;input.setAttribute('aria-label','Condition value');
        const apply=()=>change(path,n=>({...n,value:input.value.trim()}));
        box.append(input,button('Apply',apply),button('Cancel',()=>closeMenu(true)));input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();apply();}});input.focus();
      }));
    }
    if(path.length)box.append(button('Move / group…',()=>{closeMenu();moveSource=path;treeDirty=true;renderTree();notify('Choose a destination condition or group.');}));
    box.append(button('Remove',()=>remove(path)));
    // Closing a targeted picker can rebuild the tree. Find the current
    // anchor by path instead of attaching a menu to a detached element.
    const current=treeView.querySelector('[data-condition-path="'+pathKey(path)+'"]');
    if(!current)return;
    menuAnchor=current.querySelector('[data-node-options]');current.append(box);menu=box;
    box.querySelector('button')?.focus();
  }

  function renderTree() {
    const hasTree=!(logic.isGroup(tree)&&!tree.children.length&&!tree.not&&!tree.disabled);
    panel.hidden=!hasTree;
    if(!hasTree){treeView.replaceChildren();treeDirty=false;return;}
    if(!treeDirty)return;
    closeMenu();
    targetLabel.textContent=moveSource!==null?'Choose a destination':target!==null?'Adding to selected group':'Drag to group; Shift-drop for OR.';
    if(moveSource!==null)targetLabel.append(' ',button('Cancel move',()=>{moveSource=null;treeDirty=true;renderTree();notify('');}));
    else if(target!==null)targetLabel.append(' ',button('Smart grouping',()=>{target=null;treeDirty=true;renderTree();}));
    function build(node,path,parentDisabled=false) {
      const group=logic.isGroup(node),wrap=el('div',undefined,'wb-condition'+(group?' wb-condition-group':''));
      if(node.disabled||parentDisabled)wrap.classList.add('is-disabled');
      if(samePath(target,path))wrap.classList.add('is-target');
      const head=el('div',undefined,'wb-condition-head');head.dataset.conditionPath=pathKey(path);
      if(path.length){
        const handle=el('span','⠿','wb-drag-handle');handle.draggable=true;handle.title='Drag to move or group';handle.setAttribute('aria-hidden','true');
        handle.addEventListener('dragstart',e=>{
          dragSource=path;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain','catalogue-condition');wrap.classList.add('is-dragging');
        });
        handle.addEventListener('dragend',()=>{dragSource=null;treeView.querySelectorAll('.is-drop,.is-dragging').forEach(n=>n.classList.remove('is-drop','is-dragging'));});
        head.append(handle);
      }
      if(group){
        const op=button((node.not?'NOT ':'')+node.op.toUpperCase(),()=>change(path,n=>({...n,op:n.op==='and'?'or':'and'})),'Toggle AND / OR');
        op.className='wb-condition-op';head.append(op);
      }else head.append(el('span',(node.not?'NOT ':'')+label(node.field,node.value),'wb-condition-label'));
      const n=el('small',parentDisabled?'Inactive':nodeCount(node),'wb-condition-count');head.append(n);
      const actions=button('⋯',()=>showMenu(actions,node,path),'Condition options');actions.dataset.nodeOptions='';actions.setAttribute('aria-label','Options for '+(group?node.op.toUpperCase()+' group':label(node.field,node.value)));head.append(actions);
      if(moveSource!==null&&!moveSource.every((i,j)=>path[j]===i)){
        head.append(button(group?'Move here':'Group AND',()=>moveTo(moveSource,path)));
        if(!group)head.append(button('Group OR',()=>moveTo(moveSource,path,'or')));
        if(path.length)head.append(button('Before',()=>moveTo(moveSource,path,'and','before')));
      }
      head.addEventListener('dragover',e=>{if(dragSource!==null&&!dragSource.every((i,j)=>path[j]===i)){e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='move';head.classList.add('is-drop');}});
      head.addEventListener('dragleave',e=>{if(!head.contains(e.relatedTarget))head.classList.remove('is-drop');});
      head.addEventListener('drop',e=>{if(dragSource!==null){e.preventDefault();e.stopPropagation();head.classList.remove('is-drop');moveTo(dragSource,path,e.shiftKey?'or':'and');dragSource=null;}});
      wrap.append(head);
      if(group){
        const children=el('div',undefined,'wb-condition-children');
        node.children.forEach((child,i)=>children.append(build(child,[...path,i],parentDisabled||!!node.disabled)));
        if(!node.children.length)children.append(button('+ Add',()=>openPicker(path)));
        wrap.append(children);
      }
      return wrap;
    }
    treeView.replaceChildren(build(tree,[]));treeDirty=false;
  }

  function render() {
    const q=fields.q.value.trim().toLocaleLowerCase();
    const sort=fields.sort.value,scope=JSON.stringify([q,fields.archived.checked,fields.forked.checked,sort]);
    if(scope!==scopeKey){
      if(!sorted.has(sort))sorted.set(sort,cards.slice().sort(sorters[sort]||popularity));
      eligible=sorted.get(sort).filter(c=>(fields.archived.checked||!c.archived)&&(fields.forked.checked||!c.forked)&&(!q||c.search.includes(q)));
      scopeKey=scope;resultKey=null;treeDirty=true;
    }
    const signature=logic.stringify(tree);
    if(signature!==resultKey){
      visible=predicate?eligible.filter(predicate):eligible;
      resultKey=signature;facetCounts=null;
    }
    const pages=Math.max(1,Math.ceil(visible.length/pageSize));page=Math.min(page,pages);
    const start=(page-1)*pageSize,next=visible.slice(start,start+pageSize);
    // Keep only one page attached. Existing static HTML remains usable
    // without JavaScript. No per-result DOM mutations on each search.
    if(!logic.samePage(mounted,next)){
      const fragment=document.createDocumentFragment();
      for(const card of next){if(card.el.hidden)card.el.hidden=false;fragment.append(card.el);}
      grid.replaceChildren(fragment);mounted=next;
    }
    count.textContent=visible.length?'Showing '+(start+1)+'–'+Math.min(start+pageSize,visible.length)+' of '+visible.length+' matching repositories ('+eligible.length+' eligible)':'No repositories match ('+eligible.length+' eligible).';
    paging.hidden=pages<=1;paging.querySelector('[data-page-number]').textContent='Page '+page+' of '+pages;
    paging.querySelector('[data-prev]').disabled=page===1;paging.querySelector('[data-next]').disabled=page===pages;
    if(treeDirty)renderTree();
    if(picker.open)renderPicker();
    updateURL();
  }
  form.addEventListener('submit',e=>{e.preventDefault();flushSearch();});
  fields.q.addEventListener('input',()=>{cancelSearch();searchTimer=setTimeout(()=>{searchTimer=null;page=1;render();},150);});
  for(const field of ['sort','archived','forked'])fields[field].addEventListener('change',()=>{cancelSearch();page=1;render();});
  form.addEventListener('reset',e=>{
    e.preventDefault();for(const [field,value] of Object.entries(defaults)){if(typeof value==='boolean')fields[field].checked=value;else fields[field].value=value;}
    closePopovers();commit(logic.group());
  });
  get('[data-clear-logic]').addEventListener('click',()=>commit(logic.group()));
  get('[data-apply-expression]').addEventListener('click',()=>{try{commit(logic.parse(expr.value,allowed));}catch(error){notify(error.message,true);}});
  async function copyText(value){try{await navigator.clipboard.writeText(value);notify('Copied.');}catch(_){notify('Clipboard unavailable. Copy the expression or address manually.',true);}}
  get('[data-copy-expression]').addEventListener('click',()=>copyText(logic.stringify(tree)));
  get('[data-copy-link]').addEventListener('click',()=>{flushSearch();copyText(location.href);});
  paging.querySelector('[data-prev]').addEventListener('click',()=>{flushSearch();page--;render();count.scrollIntoView({block:'start'});});
  paging.querySelector('[data-next]').addEventListener('click',()=>{flushSearch();page++;render();count.scrollIntoView({block:'start'});});
  grid.addEventListener('click',e=>{
    if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
    const a=e.target.closest('a');if(!a)return;const u=new URL(a.href,location.href);
    if(u.origin!==location.origin||u.pathname!==location.pathname)return;
    for(const field of facetFields)if(u.searchParams.has(field)){e.preventDefault();addTerms([logic.leaf(field,u.searchParams.get(field))],null);break;}
  });
  document.addEventListener('pointerdown',e=>{
    if(picker.open&&!picker.contains(e.target))closePicker();
    if(settings.open&&!settings.contains(e.target))settings.open=false;
    if(menu&&!menu.parentElement.contains(e.target))closeMenu();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'){
      if(menu)closeMenu(true);
      else if(picker.open){closePicker();picker.querySelector('summary').focus();}
      else if(settings.open){settings.open=false;settings.querySelector('summary').focus();}
      else if(moveSource!==null){moveSource=null;treeDirty=true;renderTree();notify('');}
    }
  });
  window.addEventListener('popstate',()=>{cancelSearch();closePopovers();read();render();});
  read();render();form.hidden=false;
})();
