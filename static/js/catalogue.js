(() => {
  'use strict';
  const root=document.querySelector('[data-catalogue]'), logic=globalThis.CatalogueLogic;
  if(!root||!logic)return;
  const form=root.querySelector('[data-catalogue-filters]'), grid=root.querySelector('[data-catalogue-results]');
  if(!form||!grid)return;
  const owned=root.dataset.catalogue==='repos', fields=form.elements;
  const facetFields=['topic','language','list','label'], allowed=[...facetFields,'text','text_starts_with','text_word_starts_with'];
  const labels={topic:'Topic',language:'Language',list:'Stars list',label:'Status',text:'Text',text_starts_with:'Text starts with',text_word_starts_with:'Word starts with'};
  const cards=[...grid.querySelectorAll('[data-repo-card]')].map(el=>({
    el,name:el.dataset.name,textFields:[el.dataset.name,el.dataset.fullName,el.dataset.description||''],language:el.dataset.language,topics:JSON.parse(el.dataset.topics||'[]'),lists:JSON.parse(el.dataset.starLists||'[]'),
    fullName:el.dataset.fullName,stars:Number(el.dataset.stars),forks:Number(el.dataset.forks),known:el.dataset.countsKnown==='true',
    release:Date.parse(el.dataset.release)||0,updated:Date.parse(el.dataset.updated)||0,
    archived:el.dataset.archived==='true',forked:el.dataset.forked==='true',owned:el.dataset.owned==='true',starred:el.dataset.starred==='true',releaseChecked:el.dataset.releaseChecked==='true',search:(el.dataset.fullName+' '+el.textContent).toLocaleLowerCase()
  }));
  cards.forEach(c=>{c.labels=logic.repositoryLabels(c);});
  const view=owned?'repos':'stars';
  const defaults={sort:owned?'popularity':'updated'};
  const listNames=new Map([...fields.list.options].filter(o=>o.value).map(o=>[o.value,o.textContent]));
  const labelNames={owned:'My repositories',starred:'Starred repositories',archived:'Archived',active:'Active',fork:'Fork',original:'Not a fork',released:'Has release',unreleased:'No published release','release-unknown':'Release unknown'};
  const valueLabel=(field,value)=>field==='list'?listNames.get(value)||value:field==='label'?labelNames[value]||value:value;
  const values={
    topic:[...new Set(cards.flatMap(c=>c.topics))],
    language:[...new Set(cards.map(c=>c.language))],
    list:[...new Set([...listNames.keys(),...cards.flatMap(c=>c.lists)])],
    label:Object.keys(labelNames)
  };
  const presets=['popularity','release','updated','name'];
  const defaultOrder=logic.orderPreset(defaults.sort);
  let order=defaultOrder, modifierDraft=null;
  const queryModifiers=['order','limit','page'];
  function syncControls(){
    fields.sort.value=presets.find(p=>logic.orderText(logic.orderPreset(p))===logic.orderText(order))||'custom';
    sizeSelect.value=pageSize;
  }
  function serialized(){
    const chosen=logic.orderText(order)===logic.orderText(defaultOrder)?null:order;
    return logic.formatQuery(tree,chosen,pageSize,page);
  }
  function promotePlain(){
    if(plain.trim())tree=logic.normalize(logic.group('and',[tree,logic.leaf('text',plain.trim())]));
    plain='';expressionMode=true;predicate=logic.compile(tree);treeDirty=true;resultKey=null;
  }
  function changeModifiers(){
    promotePlain();invalidURL=false;syncControls();fields.q.value='='+serialized();render();
  }
  const sorted=new Map();
  const get=s=>root.querySelector(s);
  const count=get('[data-catalogue-count]'),paging=get('[data-catalogue-paging]');
  const toolbar=get('[data-catalogue-toolbar]'),sizeSelect=get('[data-page-size]');
  const panel=get('[data-logic-panel]'),treeView=get('[data-logic-tree]');
  const message=get('[data-logic-message]'),targetLabel=get('[data-add-target]'),expr=get('[data-expression]');
  const picker=get('[data-picker]'),settings=get('[data-settings]'),pickerField=get('[data-picker-field]'),pickerSearch=get('[data-picker-search]');
  const pickerValues=get('[data-facet-panels]'),pickerMore=get('[data-picker-more]'),pickerSelected=get('[data-picker-selected]'),pickerApply=get('[data-picker-apply]');
  let tree=logic.defaultTree(view),predicate=null,target=null,page=1,pageSize=logic.defaultPageSize,invalidURL=false,plain='',expressionMode=false,contextPath=null;
  const pickerContext=get('[data-picker-context]');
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
  function flushSearch(){if(searchTimer!==null){cancelSearch();applySearch();}}
  function read() {
    const p=new URLSearchParams(location.search);
    order=logic.orderPreset(presets.includes(p.get('sort'))?p.get('sort'):defaults.sort);
    pageSize=logic.parsePageSize(p.get('size'));sizeSelect.value=pageSize;
    page=logic.parsePage(p.get('page'));target=null;moveSource=null;contextPath=null;invalidURL=false;
    try{
      const q=logic.readQuery(p,view);tree=q.tree;plain=q.text;expressionMode=q.expression;
      if(q.order!==null&&q.order!==undefined)order=q.order.length?q.order:defaultOrder;
      if(q.limit!==null&&q.limit!==undefined)pageSize=q.limit;
      if(q.page!==null&&q.page!==undefined)page=q.page;
      if(!expressionMode&&(logic.orderText(order)!==logic.orderText(defaultOrder)||pageSize!==logic.defaultPageSize||page>1))promotePlain();
      syncControls();
      if(expressionMode&&plain.trim()){tree=logic.normalize(logic.group('and',[tree,logic.leaf('text',plain.trim())]));plain='';}
      fields.q.value=expressionMode?'='+serialized():plain;notify('');
    }catch(error){
      tree=logic.defaultTree(view);plain='';expressionMode=true;invalidURL=true;
      fields.q.value=p.get('q')||'='+(p.get('filter')||'');notify('Invalid URL filter; showing default view. '+error.message,true);
    }
    predicate=logic.compile(tree);expr.value=serialized();syncControls();
    treeDirty=true;scopeKey=null;resultKey=null;
  }
  function updateURL() {
    const u=new URL(location.href);
    if(!invalidURL){
      for(const field of [...facetFields,'filter','archived','forked','sort','size','page'])u.searchParams.delete(field);
      const query=expressionMode?'='+serialized():plain;
      if(query)u.searchParams.set('q',query);else u.searchParams.delete('q');
      expr.value=serialized();
      if(expressionMode&&document.activeElement!==fields.q)fields.q.value='='+serialized();
    }
    if(u.href!==location.href)history.replaceState(null,'',u);
  }
  function applySearch() {
    const raw=fields.q.value;
    if(raw.startsWith('=')){
      try{
        const q=logic.parseQuery(raw.slice(1),allowed);
        tree=q.tree||logic.defaultTree(view);order=q.order?.length?q.order:defaultOrder;
        pageSize=q.limit||logic.defaultPageSize;page=q.page||1;
        plain='';expressionMode=true;invalidURL=false;syncControls();notify('');
      }
      catch(error){invalidURL=true;notify('Incomplete or invalid expression; previous results retained. '+error.message,true);return;}
    }else{
      if(expressionMode||invalidURL)tree=logic.defaultTree(view);
      plain=raw;expressionMode=false;invalidURL=false;page=1;order=defaultOrder;pageSize=logic.defaultPageSize;syncControls();notify('');
    }
    predicate=logic.compile(tree);expr.value=serialized();target=null;contextPath=null;treeDirty=true;resultKey=null;render();
  }
  function commit(next,newTarget=null,normalizeTree=true) {
    try{
      if(plain.trim()){
        if(logic.isGroup(next)&&next.op==='and'&&!next.not&&!next.disabled)next.children.push(logic.leaf('text',plain.trim()));
        else {next=logic.group('and',[next,logic.leaf('text',plain.trim())]);if(newTarget!==null)newTarget=[0,...newTarget];}
      }
      if(newTarget===null&&normalizeTree)next=logic.normalize(next);
      logic.validate(next,allowed);
      const nextExpression=logic.formatQuery(next,order,pageSize,1);
      if(nextExpression.length>logic.maxExpression)throw new Error('Expression is too long.');
      cancelSearch();tree=next;plain='';expressionMode=true;predicate=logic.compile(tree);target=newTarget;moveSource=null;dragSource=null;invalidURL=false;
      page=1;fields.q.value='='+serialized();
      contextPath=null;pickerContext.hidden=true;pickerContext.replaceChildren();
      expr.value=serialized();page=1;treeDirty=true;resultKey=null;notify('');closeMenu();render();
      return true;
    }catch(error){notify(error.message,true);return false;}
  }
  function change(path,fn) {
    const next=logic.copy(tree);
    if(!path.length)return commit(fn(next));
    const parent=logic.at(next,path.slice(0,-1));
    parent.children[path.at(-1)]=fn(parent.children[path.at(-1)]);
    return commit(next);
  }
  function remove(path) {
    if(!path.length)return commit(logic.group());
    const next=logic.copy(tree);logic.at(next,path.slice(0,-1)).children.splice(path.at(-1),1);
    return commit(next);
  }
  function addTerms(terms,destination=target) {
    try{return commit(logic.addMany(tree,terms,destination));}
    catch(error){notify(error.message,true);return false;}
  }
  function addGroup(path,op) {
    const next=logic.copy(tree), group=logic.at(next,path);
    group.children.push(logic.group(op));
    if(commit(next,[...path,group.children.length-1]))openPicker(target,'all',target);
  }
  function moveTo(source,dest,op='and',mode='group') {
    try{return commit(logic.move(tree,source,dest,op,mode));}
    catch(error){notify(error.message,true);return false;}
  }
  // The drop menu is separate from the filter picker. Keep a snapshot of
  // the current tree and discard stale choices if a query edit intervenes.
  function chooseDrop(source,dest,anchor,copySource=false) {
    if(!logic.canDrop(source,dest))return;
    closeMenu();
    const snapshot=tree, targetNode=logic.at(snapshot,dest);
    const box=el('div',undefined,'wb-drop-menu wb-popover-panel');
    box.setAttribute('role','dialog');box.setAttribute('aria-label',copySource?'Copy condition':'Move condition');
    box.append(el('strong',copySource?'Copy condition':'Move condition'));
    for(const choice of logic.dropChoices(targetNode)){
      box.append(button(choice.label,()=>{
        if(tree!==snapshot){closeMenu();notify('Conditions changed; repeat the drop.',true);return;}
        try{commit(logic.drop(tree,source,dest,choice.action,copySource));}
        catch(error){closeMenu();notify(error.message,true);}
      }));
    }
    box.append(button('Cancel',()=>closeMenu(true)));
    // Anchor to the destination, but keep the compact popup inside the viewport.
    anchor.append(box);menu=box;menuAnchor=anchor.querySelector('[data-node-options]')||anchor;
    const rect=anchor.getBoundingClientRect(), width=Math.min(250,window.innerWidth-24);
    box.style.width=width+'px';
    box.style.left=Math.max(12,Math.min(rect.left,window.innerWidth-width-12))+'px';
    box.style.top=Math.max(12,Math.min(rect.bottom+5,window.innerHeight-box.offsetHeight-12))+'px';
    box.querySelector('button')?.focus();
  }
  function closeMenu(restore=false){
    if(menu){const anchor=menuAnchor;menu.remove();menu=null;menuAnchor=null;if(restore&&anchor?.isConnected)anchor.focus();}
  }
  function closePicker(){
    if(picker.open)picker.open=false;
    staged.clear();modifierDraft=null;pickerSearch.value='';pickerLimit=40;
    contextPath=null;pickerContext.hidden=true;pickerContext.replaceChildren();
    if(target!==null){target=null;treeDirty=true;renderTree();}
  }
  function closePopovers(except=null){
    if(picker!==except)closePicker();
    if(settings!==except)settings.open=false;
    closeMenu();
  }
  function openPicker(path=null,field=null,context=null) {
    flushSearch();closePopovers(picker);target=path;contextPath=context;treeDirty=true;renderTree();
    if(field)pickerField.value=field;
    modifierDraft=null;
    if(!picker.open)picker.open=true;
    renderContext();renderPicker();pickerSearch.focus();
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
    for(const option of pickerField.options)if(queryModifiers.includes(option.value))option.disabled=contextPath!==null||target!==null;
    if(queryModifiers.includes(pickerField.value)&&(contextPath!==null||target!==null))pickerField.value='all';
    const modifier=pickerField.value;
    pickerSearch.closest('label').hidden=queryModifiers.includes(modifier);
    if(queryModifiers.includes(modifier)){
      pickerMore.hidden=true;pickerSelected.textContent='';pickerApply.disabled=false;
      if(modifierDraft?.kind!==modifier)modifierDraft={kind:modifier,value:modifier==='order'?order.map(c=>logic.orderText([c])):modifier==='limit'?pageSize:String(page)};
      const fragment=document.createDocumentFragment();
      if(modifier==='order'){
        fragment.append(el('p','First field has the highest priority. Use + to combine counts; asc(...) or desc(...) overrides direction.','wb-picker-hint'));
        modifierDraft.value.forEach((value,i)=>{
          const row=el('div',undefined,'wb-picker-actions'),input=el('input');
          input.value=value;input.type='text';input.setAttribute('aria-label','Ordering field '+(i+1));
          input.setAttribute('list','wb-order-fields');input.addEventListener('input',()=>{modifierDraft.value[i]=input.value;});
          const up=button('↑',()=>{[modifierDraft.value[i-1],modifierDraft.value[i]]=[modifierDraft.value[i],modifierDraft.value[i-1]];renderPicker();},'Move earlier');
          const down=button('↓',()=>{[modifierDraft.value[i],modifierDraft.value[i+1]]=[modifierDraft.value[i+1],modifierDraft.value[i]];renderPicker();},'Move later');
          up.disabled=i===0;down.disabled=i===modifierDraft.value.length-1;
          row.append(input,up,down,button('Remove',()=>{modifierDraft.value.splice(i,1);renderPicker();}));fragment.append(row);
        });
        const suggestions=el('datalist');suggestions.id='wb-order-fields';
        for(const field of ['stars+forks',...logic.orderFields]){const option=el('option');option.value=field;suggestions.append(option);}
        fragment.append(suggestions,button('Add ordering field',()=>{modifierDraft.value.push('name');renderPicker();}));
      }else{
        const input=el(modifier==='limit'?'select':'input');
        input.setAttribute('aria-label',modifier==='limit'?'Results per page':'Page number');
        if(modifier==='limit')for(const value of logic.pageSizes){const option=el('option',value==='all'?'All results':value);option.value=value;input.append(option);}
        else {input.type='number';input.min='1';input.step='1';}
        input.value=modifierDraft.value;input.addEventListener('input',()=>{modifierDraft.value=input.value;});fragment.append(input);
      }
      pickerValues.replaceChildren(fragment);return;
    }
    if(!facetCounts)facetCounts=logic.facets(eligible,new Set(visible));
    const field=pickerField.value, query=pickerSearch.value.trim().toLocaleLowerCase();
    const fragment=document.createDocumentFragment();
    if(field.startsWith('text')){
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
  settings.addEventListener('toggle',()=>{if(settings.open){closePopovers(settings);expr.value=invalidURL?expr.value:serialized();}});
  pickerField.addEventListener('change',()=>{modifierDraft=null;pickerSearch.value='';pickerLimit=40;pickerValues.scrollTop=0;renderPicker();(queryModifiers.includes(pickerField.value)?pickerValues.querySelector('input,select,button'):pickerSearch)?.focus();});
  pickerSearch.addEventListener('input',()=>{clearTimeout(pickerTimer);pickerTimer=setTimeout(()=>{pickerLimit=40;pickerValues.scrollTop=0;renderPicker();},80);});
  pickerMore.addEventListener('click',()=>{pickerLimit+=40;renderPicker();});
  pickerApply.addEventListener('click',()=>{
    if(queryModifiers.includes(pickerField.value)&&modifierDraft){
      try{
        const key=modifierDraft.kind,value=Array.isArray(modifierDraft.value)?modifierDraft.value.join(' '):modifierDraft.value;
        const q=logic.parseQuery(key+'('+value+')');
        if(key==='order'){order=q.order.length?q.order:defaultOrder;page=1;}
        if(key==='limit'){pageSize=q.limit;page=1;}
        if(key==='page')page=q.page;
        closePicker();changeModifiers();picker.querySelector('summary').focus();
      }catch(error){notify(error.message,true);}
      return;
    }
    if(!staged.size)return;
    let ok;
    if(contextPath!==null&&!logic.isGroup(logic.at(tree,contextPath))){
      const path=contextPath.slice(), node=logic.at(tree,path);
      const replacement=logic.addMany(logic.group('and',[node]),[...staged.values()]);
      ok=change(path,()=>replacement);
    }else ok=addTerms([...staged.values()]);
    if(ok){closePicker();picker.querySelector('summary').focus();}});
  pickerSearch.addEventListener('keydown',e=>{
    if(e.key==='Enter'){e.preventDefault();if(pickerField.value.startsWith('text')&&pickerSearch.value.trim()){
      const value=pickerSearch.value.trim();if(!staged.has(stageKey(pickerField.value,value)))stage(pickerField.value,value);renderPicker();
    }else pickerValues.querySelector('input')?.focus();}
  });

  function nodeCount(node) {
    if(!active(node))return 'Inactive';
    const fn=logic.compile(node);
    return eligible.reduce((n,c)=>n+(fn(c)?1:0),0)+' eligible';
  }
  function renderContext() {
    pickerContext.replaceChildren();pickerContext.hidden=contextPath===null;
    if(contextPath===null)return;
    const path=contextPath.slice(),node=logic.at(tree,path);
    if(!node)return;
    const title=el('strong',logic.isGroup(node)?node.op.toUpperCase()+' group':label(node.field,node.value));
    const actions=el('div',undefined,'wb-picker-actions');
    const act=fn=>{closePicker();fn();};
    actions.append(button(node.not?'Remove NOT':'Exclude (NOT)',()=>act(()=>change(path,n=>({...n,not:!n.not})))),
      button(node.disabled?'Enable':'Disable',()=>act(()=>change(path,n=>({...n,disabled:!n.disabled})))));
    if(logic.isGroup(node))actions.append(button('Add AND group',()=>act(()=>addGroup(path,'and'))),button('Add OR group',()=>act(()=>addGroup(path,'or'))));
    else actions.append(button('Edit value',()=>{
      const input=el('input');input.type='text';input.value=node.value;input.maxLength=500;input.setAttribute('aria-label','Condition value');
      actions.replaceChildren(input,button('Apply edit',()=>act(()=>change(path,n=>({...n,value:input.value.trim()})))));
      input.focus();
    }));
    if(path.length)actions.append(button('Move / group…',()=>act(()=>{moveSource=path;treeDirty=true;renderTree();notify('Choose a destination condition or group.');})));
    actions.append(button('Remove',()=>act(()=>remove(path))));
    pickerContext.append(title,actions,el('p','Add more values below.','wb-picker-hint'));
  }
  function showMenu(anchor,node,path) {
    if(picker.open&&samePath(contextPath,path)){closePicker();anchor.focus();return;}
    closePicker();
    openPicker(logic.isGroup(node)?path:null,logic.isGroup(node)?'all':node.field,path);
  }

  function renderTree() {
    const hasTree=!(logic.isGroup(tree)&&!tree.children.length&&!tree.not&&!tree.disabled);
    panel.hidden=!hasTree;
    if(!hasTree){treeView.replaceChildren();treeDirty=false;return;}
    if(!treeDirty)return;
    closeMenu();
    targetLabel.textContent=moveSource!==null?'Choose a destination':target!==null?'Adding to selected group':'Drag to group; Ctrl-drag to copy.';
    if(moveSource!==null)targetLabel.append(' ',button('Cancel move',()=>{moveSource=null;treeDirty=true;renderTree();notify('');}));
    else if(target!==null)targetLabel.append(' ',button('Smart grouping',()=>{target=null;treeDirty=true;renderTree();}));
    function build(node,path,parentDisabled=false) {
      const group=logic.isGroup(node),wrap=el('div',undefined,'wb-condition'+(group?' wb-condition-group':''));
      wrap.dataset.tone=node.not?'not':group?node.op:node.field;
      if(node.disabled||parentDisabled)wrap.classList.add('is-disabled');
      if(samePath(target,path))wrap.classList.add('is-target');
      const head=el('div',undefined,'wb-condition-head');head.dataset.conditionPath=pathKey(path);
      if(path.length){
        const handle=el('span','⠿','wb-drag-handle');handle.draggable=true;if(!group)head.draggable=true;handle.title='Drag to move or group';handle.setAttribute('aria-hidden','true');
        (group?handle:head).addEventListener('dragstart',e=>{e.stopPropagation();
          closeMenu();dragSource=path;e.dataTransfer.effectAllowed='copyMove';e.dataTransfer.setData('text/plain','catalogue-condition');wrap.classList.add('is-dragging');
        });
        (group?handle:head).addEventListener('dragend',()=>{dragSource=null;treeView.querySelectorAll('.is-drop,.is-dragging').forEach(n=>n.classList.remove('is-drop','is-dragging'));});
        head.append(handle);
      }
      if(group){
        const op=button((node.not?'NOT ':'')+node.op.toUpperCase(),()=>change(path,n=>({...n,op:n.op==='and'?'or':'and'})),'Toggle AND / OR');
        op.className='wb-condition-op';head.append(op);
      }else head.append(el('span',(node.not?'NOT ':'')+label(node.field,node.value),'wb-condition-label'));
      const n=el('small',parentDisabled?'Inactive':nodeCount(node),'wb-condition-count');head.append(n);
      const actions=button('⋯',()=>showMenu(actions,node,path),'Condition options');actions.dataset.nodeOptions='';actions.setAttribute('aria-label','Options for '+(group?node.op.toUpperCase()+' group':label(node.field,node.value)));head.append(actions);
      if(moveSource!==null&&logic.canDrop(moveSource,path)){
        head.append(button('Choose drop action…',()=>chooseDrop(moveSource,path,head)));
        if(path.length)head.append(button('Before',()=>moveTo(moveSource,path,'and','before')));
      }
      // The complete chip/group is a drop target, not merely its header.
      // Only the deepest hovered target handles the event.
      const ownsEvent=e=>e.target.closest('.wb-condition')===wrap;
      wrap.addEventListener('dragover',e=>{
        if(dragSource===null||!ownsEvent(e))return;
        e.stopPropagation();
        if(!logic.canDrop(dragSource,path))return;
        e.preventDefault();e.dataTransfer.dropEffect=e.ctrlKey?'copy':'move';
        treeView.querySelectorAll('.is-drop').forEach(n=>{if(n!==wrap)n.classList.remove('is-drop');});
        wrap.classList.add('is-drop');
      });
      wrap.addEventListener('dragleave',e=>{if(!wrap.contains(e.relatedTarget))wrap.classList.remove('is-drop');});
      wrap.addEventListener('drop',e=>{
        if(dragSource===null||!ownsEvent(e))return;
        e.preventDefault();e.stopPropagation();wrap.classList.remove('is-drop');
        const source=dragSource.slice();dragSource=null;
        if(logic.canDrop(source,path))chooseDrop(source,path,head,e.ctrlKey);
      });
      wrap.append(head);
      if(group){
        const children=el('div',undefined,'wb-condition-children');
        node.children.forEach((child,i)=>children.append(build(child,[...path,i],parentDisabled||!!node.disabled)));
        if(!node.children.length)children.append(button('+ Add',()=>openPicker(path)));
        wrap.append(children);
      }
      return wrap;
    }
    const single=logic.isGroup(tree)&&tree.op==='and'&&!tree.not&&!tree.disabled&&tree.children.length===1;
    treeView.replaceChildren(single?build(tree.children[0],[0]):build(tree,[]));treeDirty=false;
  }

  function render() {
    form.querySelectorAll('[data-include]').forEach(b=>{
      const label=b.dataset.include==='fork'?'forks':'archived';
      b.textContent=(logic.isExcluded(tree,b.dataset.include)?'Include ':'Exclude ')+label;
    });
    const q=plain.trim().toLocaleLowerCase();
    const sort=logic.orderText(order),scope=JSON.stringify([q,sort]);
    if(scope!==scopeKey){
      if(!sorted.has(sort)){if(sorted.size>=16)sorted.clear();sorted.set(sort,cards.slice().sort(logic.sortComparator(order)));}
      eligible=sorted.get(sort).filter(c=>!q||c.search.includes(q));
      scopeKey=scope;resultKey=null;treeDirty=true;
    }
    const signature=logic.stringify(tree);
    if(signature!==resultKey){
      visible=predicate?eligible.filter(predicate):eligible;
      resultKey=signature;facetCounts=null;
    }
    const window=logic.paginate(visible.length,pageSize,page);
    page=window.page;
    const {pages,start,end}=window,next=visible.slice(start,end);
    // Keep only one page attached. Existing static HTML remains usable
    // without JavaScript. No per-result DOM mutations on each search.
    if(!logic.samePage(mounted,next)){
      const fragment=document.createDocumentFragment();
      for(const card of next){if(card.el.hidden)card.el.hidden=false;fragment.append(card.el);}
      grid.replaceChildren(fragment);mounted=next;
    }
    count.textContent=visible.length?'Showing '+(start+1)+'–'+end+' of '+visible.length+' matching repositories ('+eligible.length+' eligible)':'No repositories match ('+eligible.length+' eligible).';
    toolbar.hidden=false;
    paging.hidden=pages<=1;paging.querySelector('[data-page-number]').textContent='Page '+page+' of '+pages;
    paging.querySelector('[data-prev]').disabled=page===1;paging.querySelector('[data-next]').disabled=page===pages;
    if(treeDirty)renderTree();
    const modifiers=get('[data-query-modifiers]');
    modifiers.replaceChildren();
    if(logic.orderText(order)!==logic.orderText(defaultOrder))modifiers.append(button('Order: '+logic.orderText(order),()=>openPicker(null,'order')));
    if(pageSize!==logic.defaultPageSize)modifiers.append(button('Limit: '+pageSize,()=>openPicker(null,'limit')));
    if(page>1)modifiers.append(button('Page: '+page,()=>openPicker(null,'page')));
    modifiers.hidden=!modifiers.children.length;
    if(picker.open)renderPicker();
    updateURL();
  }
  form.addEventListener('submit',e=>{e.preventDefault();flushSearch();});
  fields.q.addEventListener('blur',()=>{flushSearch();if(expressionMode&&!invalidURL)fields.q.value='='+serialized();});
  fields.q.addEventListener('input',()=>{cancelSearch();searchTimer=setTimeout(()=>{searchTimer=null;applySearch();},150);});
  fields.sort.addEventListener('change',()=>{const choice=fields.sort.value;flushSearch();if(choice==='custom')return;order=logic.orderPreset(choice);page=1;changeModifiers();});
  sizeSelect.addEventListener('change',()=>{const choice=sizeSelect.value;flushSearch();pageSize=logic.parsePageSize(choice);page=1;changeModifiers();});
  form.querySelectorAll('[data-include]').forEach(b=>b.addEventListener('click',()=>{flushSearch();commit(logic.toggleExclusion(tree,b.dataset.include),null,false);}));
  form.addEventListener('reset',e=>{
    e.preventDefault();for(const [field,value] of Object.entries(defaults)){if(typeof value==='boolean')fields[field].checked=value;else fields[field].value=value;}
    closePopovers();plain='';expressionMode=false;fields.q.value='';order=defaultOrder;pageSize=logic.defaultPageSize;page=1;syncControls();commit(logic.defaultTree(view));
  });
  get('[data-clear-logic]').addEventListener('click',()=>{plain='';commit(logic.group());});
  get('[data-apply-expression]').addEventListener('click',()=>{try{logic.parseQuery(expr.value,allowed);cancelSearch();fields.q.value='='+expr.value;applySearch();}catch(error){notify(error.message,true);}});
  async function copyText(value){try{await navigator.clipboard.writeText(value);notify('Copied.');}catch(_){notify('Clipboard unavailable. Copy the expression or address manually.',true);}}
  get('[data-copy-expression]').addEventListener('click',()=>copyText(serialized()));
  get('[data-copy-link]').addEventListener('click',()=>{flushSearch();copyText(location.href);});
  paging.querySelector('[data-prev]').addEventListener('click',()=>{flushSearch();page--;changeModifiers();count.scrollIntoView({block:'start'});});
  paging.querySelector('[data-next]').addEventListener('click',()=>{flushSearch();page++;changeModifiers();count.scrollIntoView({block:'start'});});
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
