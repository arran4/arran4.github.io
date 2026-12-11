/* Pure, dependency-free catalogue expression engine. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CatalogueLogic = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const fields = ['topic', 'language', 'list', 'text', 'text_starts_with', 'text_word_starts_with', 'label'];
  const maxDepth = 8, maxNodes = 64, maxExpression = 8192;
  const group = (op = 'and', children = []) => ({ op, children });
  const leaf = (field, value) => ({ field, value });
  const copy = node => JSON.parse(JSON.stringify(node));
  const isGroup = node => Array.isArray(node.children);

  function validate(node, allowed = fields) {
    let count = 0;
    function visit(n, depth) {
      if (!n || typeof n !== 'object' || ++count > maxNodes || depth > maxDepth)
        throw new Error('Expression exceeds the supported group or clause limit.');
      if (isGroup(n)) {
        if (!['and','or'].includes(n.op)) throw new Error('Unknown group operator.');
        n.children.forEach(c => visit(c, depth + 1));
      } else if (!allowed.includes(n.field) || typeof n.value !== 'string' || !n.value.trim() || n.value.length > 500) {
        throw new Error('Unknown field or invalid filter value.');
      }
      for (const flag of ['not','disabled']) if (flag in n && typeof n[flag] !== 'boolean') throw new Error('Invalid clause flag.');
    }
    visit(node, 1);
    return node;
  }

  // Text prefix searches are case-insensitive. Field prefixes include the
  // repository name, full name and description, not the rendered card chrome.
  function textStartsWith(card, value) {
    const needle = value.toLocaleLowerCase();
    return (card.textFields || [card.search]).some(field => field.toLocaleLowerCase().startsWith(needle));
  }
  function textWordStartsWith(card, value) {
    const needle = value.toLocaleLowerCase();
    const text = card.search.toLocaleLowerCase();
    for (const match of text.matchAll(/[\p{L}\p{N}]+/gu))
      if (text.startsWith(needle, match.index)) return true;
    return false;
  }

  // null means inactive, not false. Disabled clauses are ignored by BOTH
  // operators; an empty/inactive root does not constrain the catalogue.
  function evaluate(node, card) {
    if (node.disabled) return null;
    let result;
    if (isGroup(node)) {
      const active = node.children.map(n => evaluate(n, card)).filter(v => v !== null);
      if (!active.length) return null;
      result = node.op === 'and' ? active.every(Boolean) : active.some(Boolean);
    } else {
      switch (node.field) {
        case 'topic': result = card.topics.includes(node.value); break;
        case 'language': result = card.language === node.value; break;
        case 'list': result = card.lists.includes(node.value); break;
        case 'label': result = (card.labels || []).includes(node.value); break;
        case 'text': result = card.search.includes(node.value.toLocaleLowerCase()); break;
        case 'text_starts_with': result = textStartsWith(card,node.value); break;
        case 'text_word_starts_with': result = textWordStartsWith(card,node.value); break;
        default: throw new Error('Unknown filter field.');
      }
    }
    return node.not ? !result : result;
  }
  const matches = (node, card) => evaluate(node, card) !== false;
  const at = (root, path) => path.reduce((n, i) => n.children[i], root);

  // Same-facet positive terms become alternatives. Explicitly targeted
  // groups, negations and disabled terms are never implicitly regrouped.
  function smartAdd(root, term) {
    const out = copy(root);
    const fresh = copy(term);
    if (!isGroup(out) || out.op !== 'and' || out.not || out.disabled)
      return group('and', [out, fresh]);
    const siblings = out.children;
    if (!fresh.not && !fresh.disabled && !isGroup(fresh) && fresh.field !== 'label') {
      const plain = n => !isGroup(n) && !n.not && !n.disabled && n.field === fresh.field;
      const alternatives = n => isGroup(n) && n.op === 'or' && !n.not && !n.disabled && n.children.length && n.children.every(plain);
      const index = siblings.findIndex(n => plain(n) || alternatives(n));
      if (index >= 0) {
        const previous = siblings[index];
        const options = isGroup(previous) ? previous.children : [previous];
        if (!options.some(n => n.value === fresh.value)) siblings[index] = group('or', [...options, fresh]);
        return out;
      }
    }
    siblings.push(fresh);
    return out;
  }

  function stringify(node) {
    let text = isGroup(node)
      ? node.op.toUpperCase() + '(' + node.children.map(stringify).join(' ') + ')'
      : node.field + '(' + (/[)\\\r\n]/.test(node.value) || node.value.startsWith('"') || node.value.trim() !== node.value ? JSON.stringify(node.value) : node.value) + ')';
    if (node.not) text = 'NOT(' + text + ')';
    if (node.disabled) text = 'DISABLED(' + text + ')';
    return text;
  }

  // Whitespace separates clauses. Legacy commas and JSON-quoted values
  // remain valid, including values containing a closing parenthesis.
  function parse(input, allowed = fields, queryMode = false) {
    if (typeof input !== 'string' || input.length > maxExpression) throw new Error('Expression is too long.');
    if (!input.trim()) return queryMode ? {tree:null,order:null,limit:null,page:null} : group();
    let pos = 0, tokens = 0;
    function ws() { while (/\s/.test(input[pos] || '') && pos < input.length) pos++; }
    function fail(message) { throw new Error(message + ' at character ' + (pos + 1) + '.'); }
    function expect(ch) { ws(); if (input[pos] !== ch) fail('Expected ' + ch); pos++; }
    function string() {
      ws(); const start = pos;
      if (input[pos] !== '"') {
        while (pos < input.length && input[pos] !== ')') pos++;
        return input.slice(start,pos).trim();
      }
      pos++;
      while (pos < input.length) {
        const ch = input[pos++];
        if (ch === '\\') { pos++; continue; }
        if (ch === '"') {
          try { return JSON.parse(input.slice(start,pos)); }
          catch (_) { fail('Invalid quoted value'); }
        }
      }
      fail('Unterminated quoted value');
    }
    function expression(depth) {
      if (++tokens > maxNodes * 3 || depth > maxDepth * 3) fail('Expression nesting limit exceeded');
      ws(); const match = /^[a-zA-Z_]+/.exec(input.slice(pos));
      if (!match) fail('Expected a filter or operator');
      const word = match[0].toLowerCase(); pos += match[0].length; expect('(');
      let n;
      if (word === 'and' || word === 'or') {
        const children = []; ws();
        if (input[pos] !== ')') {
          children.push(expression(depth + 1)); ws();
          while (pos < input.length && input[pos] !== ')') {
            if (input[pos] === ',') pos++;
            children.push(expression(depth + 1)); ws();
          }
        }
        n = group(word, children);
      } else if (word === 'not' || word === 'disabled') {
        n = expression(depth + 1);
        if (word === 'not') n.not = !n.not;
        else n.disabled = true;
      } else if (allowed.includes(word)) {
        n = leaf(word, string());
      } else fail('Unknown filter ' + word);
      expect(')'); return n;
    }
    if (!queryMode) {
      const n = expression(1); ws();
      if (pos !== input.length) fail('Unexpected trailing input');
      return validate(n, allowed);
    }
    const conditions=[], result={tree:null,order:null,limit:null,page:null};
    function orderField() {
      ws(); const m=/^[a-z][a-z0-9-]*/i.exec(input.slice(pos));
      if(!m)fail('Expected an ordering field');
      pos+=m[0].length;
      const field=m[0].toLowerCase();
      if(!orderFields.includes(field))fail('Unknown ordering field '+field);
      return field;
    }
    function criterion() {
      ws(); const direction=/^(asc|desc)\s*\(/i.exec(input.slice(pos));
      if(direction)pos+=direction[0].length;
      const terms=[orderField()]; ws();
      while(input[pos]==='+'){pos++;terms.push(orderField());ws();}
      if(terms.length>1&&terms.some(t=>!['stars','forks'].includes(t)))fail('Only count fields can be added');
      if(direction)expect(')');
      return {terms,direction:direction?direction[1].toLowerCase():defaultDirection(terms[0])};
    }
    ws();
    while(pos<input.length){
      if(++tokens>maxNodes*3)fail('Too many query clauses');
      const modifier=/^(order|limit|page)\s*\(/i.exec(input.slice(pos));
      if(!modifier)conditions.push(expression(1));
      else {
        const key=modifier[1].toLowerCase();pos+=modifier[0].length;
        if(key==='order'){
          const criteria=[];ws();
          while(input[pos]!==')'){
            if(criteria.length>=16)fail('Too many ordering fields');
            criteria.push(criterion());ws();
            if(input[pos]===','){pos++;ws();if(input[pos]===')')fail('Expected an ordering field');}
          }
          result.order=criteria;
        }else{
          const raw=string();
          if(key==='limit'){
            if(!pageSizes.includes(raw))fail('Invalid page limit');
            result.limit=raw;
          }else{
            if(!/^[1-9][0-9]*$/.test(raw)||!Number.isSafeInteger(Number(raw)))fail('Invalid page number');
            result.page=Number(raw);
          }
        }
        expect(')');
      }
      ws();
      if(input[pos]===','){pos++;ws();if(pos===input.length)fail('Expected a query clause');}
    }
    result.tree=conditions.length===1?normalize(conditions[0]):conditions.length?normalize(group('and',conditions)):null;
    if(result.tree)validate(result.tree,allowed);
    return result;
  }

  function fromURL(params, allowed = fields) {
    if (params.has('filter')) return parse(params.get('filter'), allowed);
    // Old deep links (including repeated values) retain same-facet OR.
    let result = group();
    for (const field of allowed.filter(f => !f.startsWith('text')))
      for (const value of params.getAll(field).filter(Boolean)) result = smartAdd(result, leaf(field, value));
    return validate(result, allowed);
  }
  function facets(cards, selected) {
    const maps = {topic:new Map(), language:new Map(), list:new Map(), label:new Map()};
    for (const card of cards) {
      const inResults = selected.has(card);
      for (const [field, values] of [['topic',card.topics],['language',[card.language]],['list',card.lists],['label',card.labels || []]]) {
        for (const value of new Set(values)) {
          if (!value) continue;
          const counts = maps[field].get(value) || {eligible:0, current:0};
          counts.eligible++; if (inResults) counts.current++;
          maps[field].set(value,counts);
        }
      }
    }
    return maps;
  }
  // Compile once per edit. No temporary child arrays per repository.
  function compile(node) {
    if (node.disabled) return null;
    let predicate;
    if (isGroup(node)) {
      const children = node.children.map(compile).filter(Boolean);
      if (!children.length) return null;
      predicate = node.op === 'and' ? card => children.every(fn => fn(card)) : card => children.some(fn => fn(card));
    } else {
      const value = node.value;
      switch (node.field) {
        case 'topic': predicate = card => card.topics.includes(value); break;
        case 'language': predicate = card => card.language === value; break;
        case 'list': predicate = card => card.lists.includes(value); break;
        case 'label': predicate = card => (card.labels || []).includes(value); break;
        case 'text': { const needle=value.toLocaleLowerCase(); predicate=card=>card.search.includes(needle); break; }
        case 'text_starts_with': predicate=card=>textStartsWith(card,value); break;
        case 'text_word_starts_with': predicate=card=>textWordStartsWith(card,value); break;
        default: throw new Error('Unknown filter field.');
      }
    }
    return node.not ? card => !predicate(card) : predicate;
  }

  // Resolve identities before removal, so index shifts cannot misdirect a
  // move. Dropping onto a leaf creates a group; onto a group inserts a child.
  function move(root, source, destination, op='and', mode='group') {
    if (!source.length || !['and','or'].includes(op) || !['group','before','after'].includes(mode))
      throw new Error('Invalid move.');
    if (source.every((index,i)=>destination[i]===index))
      throw new Error('Cannot move a condition into itself or its descendants.');
    const out=copy(root), item=at(out,source), target=at(out,destination);
    if(!item||!target)throw new Error('Invalid move target.');
    if(mode!=='group'&&!destination.length)throw new Error('Cannot reorder outside the root.');
    const parent=at(out,source.slice(0,-1)), destParent=destination.length?at(out,destination.slice(0,-1)):null;
    const ancestors=new Set();
    for(let i=1;i<source.length;i++)ancestors.add(at(out,source.slice(0,i)));
    parent.children.splice(parent.children.indexOf(item),1);
    if(mode==='group'&&isGroup(target))target.children.push(item);
    else {
      const index=destParent.children.indexOf(target);
      if(index<0)throw new Error('Invalid move target.');
      if(mode==='group')destParent.children.splice(index,1,group(op,[target,item]));
      else destParent.children.splice(index+(mode==='after'?1:0),0,item);
    }
    // Empty groups are neutral; preserve flags and unrelated empty groups.
    function prune(node) {
      if(!isGroup(node))return;
      node.children.forEach(prune);
      node.children=node.children.filter(n=>!ancestors.has(n)||n.children.length>0||n.not||n.disabled);
    }
    prune(out);
    return validate(out);
  }
  function addMany(root,terms,destination=null) {
    let out=copy(root);
    for(const term of terms) {
      if(destination===null)out=smartAdd(out,term);
      else {
        const g=at(out,destination);
        if(!isGroup(g))throw new Error('Select a group.');
        if(!g.children.some(c=>!isGroup(c)&&c.field===term.field&&c.value===term.value&&!!c.not===!!term.not&&!c.disabled))
          g.children.push(copy(term));
      }
    }
    return validate(out);
  }
  const samePage=(previous,next)=>previous.length===next.length&&previous.every((item,i)=>item===next[i]);

  // Associativity only applies across unnegated, enabled boundaries.
  // Preserve empty groups while explicitly editing them, and keep the root
  // group as an insertion target; the UI can hide its redundant outline.
  function normalize(node) {
    const out=copy(node);
    function visit(n) {
      if(!isGroup(n))return n;
      n.children=n.children.map(visit).flatMap(c=>
        isGroup(c)&&c.op===n.op&&!c.not&&!c.disabled&&c.children.length ? c.children : [c]);
      return n;
    }
    return visit(out);
  }
  function defaultTree(view,includeArchived=false,includeFork=false) {
    const children=[leaf('label',view==='repos'?'owned':'starred')];
    if(!includeArchived)children.push({...leaf('label','archived'),not:true});
    if(!includeFork)children.push({...leaf('label','fork'),not:true});
    return group('and',children);
  }
  // Toggle only a standalone exclusion or a direct operand of the active
  // root AND/OR. The root operator and all deeper clauses are preserved.
  const isExclusion=(n,value)=>!isGroup(n)&&n.field==='label'&&n.value===value&&n.not&&!n.disabled;
  const isActiveRootGroup=n=>isGroup(n)&&!n.not&&!n.disabled;
  function isExcluded(root,value) {
    return !!(isExclusion(root,value)||(isActiveRootGroup(root)&&root.children.some(n=>isExclusion(n,value))));
  }
  function include(root,value) {
    const out=copy(root);
    if(isExclusion(out,value))return group();
    if(isActiveRootGroup(out))out.children=out.children.filter(n=>!isExclusion(n,value));
    return out;
  }
  function toggleExclusion(root,value) {
    if(isExcluded(root,value))return include(root,value);
    const out=copy(root), exclusion={...leaf('label',value),not:true};
    if(isActiveRootGroup(out)){out.children.push(exclusion);return out;}
    return group('and',[out,exclusion]);
  }
  function readQuery(params,view) {
    const raw=params.get('q')||'';
    if(raw.startsWith('=')){
      const query=parseQuery(raw.slice(1));
      return {...query,tree:query.tree||defaultTree(view),text:'',expression:true};
    }
    // Previous URLs used route scope, archive/fork flags and separate filter.
    const old=params.has('filter')||params.has('topic')||params.has('language')||params.has('list')||params.has('archived')||params.has('forked');
    const defaultInclude=view==='stars'&&old;
    const base=defaultTree(view,params.has('archived')?params.get('archived')==='1':defaultInclude,params.has('forked')?params.get('forked')==='1':defaultInclude);
    const extra=fromURL(params);
    if(old&&(!isGroup(extra)||extra.children.length||extra.not||extra.disabled)){
      base.children.push(extra);
      if(raw.trim())base.children.push(leaf('text',raw.trim()));
      return {tree:normalize(base),text:'',expression:true};
    }
    return {tree:base,text:raw,expression:old};
  }
  function repositoryLabels(record) {
    const result=[];
    if(record.owned)result.push('owned');
    if(record.starred)result.push('starred');
    result.push(record.archived?'archived':'active',record.forked?'fork':'original');
    result.push(record.release?'released':record.releaseChecked?'unreleased':'release-unknown');
    return result;
  }
  // Drop choices mirror Flutter Jules. Choose an operation before editing
  // the tree; a cancelled menu has no effect on the original expression.
  function dropChoices(target) {
    return isGroup(target)
      ? [{action:'add',label:'Add to group'},{action:'above',label:'Create '+(target.op==='and'?'OR':'AND')+' above'}]
      : [{action:'or',label:'Group with OR'},{action:'and',label:'Group with AND'}];
  }
  function canDrop(source,destination) {
    return source.length>0&&!source.every((index,i)=>destination[i]===index);
  }
  function simplifyDrop(node) {
    if(!isGroup(node))return node;
    node.children=node.children.map(simplifyDrop).filter(Boolean);
    if(!node.children.length)return null;
    if(node.children.length===1&&!node.not&&!node.disabled)return node.children[0];
    node.children=node.children.flatMap(c=>isGroup(c)&&c.op===node.op&&!c.not&&!c.disabled?c.children:[c]);
    return node;
  }
  function drop(root,source,destination,action,copySource=false) {
    if(!canDrop(source,destination))throw new Error('Cannot drop into itself or its descendants.');
    let out=copy(root);
    const item=at(out,source),target=at(out,destination);
    if(!item||!target||!dropChoices(target).some(c=>c.action===action))throw new Error('Invalid drop action.');
    const inserted=copy(item);
    // Insert first, then remove exactly the original object by identity.
    // This also works when the destination is an ancestor of the source.
    if(action==='add')target.children.push(inserted);
    else {
      const op=action==='above'?(target.op==='and'?'or':'and'):action;
      const replacement=group(op,[target,inserted]);
      if(!destination.length)out=replacement;
      else {
        const parent=at(out,destination.slice(0,-1));
        parent.children[destination.at(-1)]=replacement;
      }
    }
    function removeOriginal(n) {
      if(n===item)return null;
      if(isGroup(n))n.children=n.children.map(removeOriginal).filter(Boolean);
      return n;
    }
    if(!copySource)out=removeOriginal(out);
    return validate(simplifyDrop(out)||group());
  }
  const orderFields=Object.freeze(['stars','forks','last-released-date','days-since-last-release','last-updated-date','days-since-last-update','name','language']);
  const defaultDirection=field=>['name','language','days-since-last-release','days-since-last-update'].includes(field)?'asc':'desc';
  function parseQuery(input,allowed=fields){return parse(input,allowed,true);}
  function orderText(criteria){
    return criteria.map(({terms,direction})=>direction===defaultDirection(terms[0])?terms.join('+'):direction+'('+terms.join('+')+')').join(' ');
  }
  function orderPreset(name){
    const value={popularity:'stars+forks last-released-date',release:'last-released-date stars+forks',updated:'last-updated-date',name:'name'}[name]||'stars+forks last-released-date';
    return parseQuery('order('+value+')').order;
  }
  function formatQuery(tree,order,limit,page){
    return [tree?stringify(tree):'',order?.length?'order('+orderText(order)+')':'',limit&&limit!==defaultPageSize?'limit('+limit+')':'',page>1?'page('+page+')':''].filter(Boolean).join(' ');
  }
  function sortComparator(criteria,now=Date.now()){
    function value(card,field){
      switch(field){
        case 'stars': return card.known&&Number.isFinite(card.stars)?card.stars:null;
        case 'forks': return card.known&&Number.isFinite(card.forks)?card.forks:null;
        case 'last-released-date': return card.release||null;
        case 'days-since-last-release': return card.release?(now-card.release)/86400000:null;
        case 'last-updated-date': return card.updated||null;
        case 'days-since-last-update': return card.updated?(now-card.updated)/86400000:null;
        case 'name': return card.name||null;
        case 'language': return card.language||null;
        default: return null;
      }
    }
    function computed(card,terms){
      const values=terms.map(term=>value(card,term));
      if(values.some(v=>v===null))return null;
      return values.length===1?values[0]:values.reduce((a,b)=>a+b,0);
    }
    return (a,b)=>{
      for(const criterion of criteria){
        const x=computed(a,criterion.terms), y=computed(b,criterion.terms);
        if(x===null||y===null){if(x!==y)return x===null?1:-1;continue;}
        const cmp=typeof x==='string'?x.localeCompare(y):x-y;
        if(cmp)return criterion.direction==='desc'?-cmp:cmp;
      }
      return (a.fullName||a.name||'').localeCompare(b.fullName||b.name||'');
    };
  }
  const pageSizes=Object.freeze(['12','24','48','96','192','500','all']);
  const defaultPageSize='48';
  function parsePageSize(value) {
    return pageSizes.includes(value)?value:defaultPageSize;
  }
  function parsePage(value) {
    const n=Number(value);
    return Number.isSafeInteger(n)&&n>0?n:1;
  }
  function paginate(total,size,requested) {
    const selected=parsePageSize(size);
    const limit=selected==='all'?Math.max(1,total):Number(selected);
    const pages=Math.max(1,Math.ceil(total/limit));
    const page=Math.min(parsePage(requested),pages);
    const start=(page-1)*limit;
    return {page,pages,start,end:Math.min(total,start+limit)};
  }
  return { orderFields, parseQuery, orderText, orderPreset, formatQuery, sortComparator, pageSizes, defaultPageSize, parsePageSize, parsePage, paginate, group, leaf, copy, isGroup, validate, evaluate, matches, at, smartAdd, stringify, parse, fromURL, facets, compile, move, addMany, samePage, dropChoices, canDrop, drop, normalize, defaultTree, include, isExcluded, toggleExclusion, readQuery, repositoryLabels, maxDepth, maxNodes, maxExpression };
});
