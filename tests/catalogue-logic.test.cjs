const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../static/js/catalogue-logic.js');
const rows = [
  {language:'Go',topics:['linux','cli'],lists:['A','B'],search:'terminal tool'},
  {language:'Rust',topics:['linux'],lists:['B'],search:'system utility'},
  {language:'Go',topics:['web'],lists:['A'],search:'web service'},
  {language:'C++',topics:['linux','archived'],lists:[],search:'legacy tool'},
];
const result = expression => rows.filter(row => L.matches(L.parse(expression),row));
test('nested groups, NOT and multiple facets',()=>{
  assert.deepEqual(result('AND(topic("linux"), OR(language("Go"), language("Rust")), NOT(list("A")))'),[rows[1]]);
  assert.deepEqual(result('OR(AND(topic("linux"), language("Go")), AND(topic("web"), list("A")))'),[rows[0],rows[2]]);
});
test('disabled leaves and groups are neutral for both operators',()=>{
  assert.deepEqual(result('OR(DISABLED(topic("web")), language("Rust"))'),[rows[1]]);
  assert.deepEqual(result('AND(DISABLED(OR(topic("web"), topic("cli"))), language("Rust"))'),[rows[1]]);
  assert.deepEqual(result('NOT(OR(DISABLED(topic("linux"))))'),rows);
  assert.deepEqual(result('OR()'),rows);
  assert.deepEqual(result('AND(NOT(NOT(topic("web"))))'),[rows[2]]);
});
test('smart same-facet OR and cross-facet AND, duplicate prevention',()=>{
  let tree=L.group();
  for(const [field,value] of [['topic','linux'],['topic','web'],['language','Go'],['topic','linux']])tree=L.smartAdd(tree,L.leaf(field,value));
  assert.equal(L.stringify(tree),'AND(OR(topic(linux) topic(web)) language(Go))');
  assert.deepEqual(rows.filter(r=>L.matches(tree,r)),[rows[0],rows[2]]);
  const negative=L.leaf('topic','cli');negative.not=true;
  assert.equal(L.stringify(L.smartAdd(tree,negative)),'AND(OR(topic(linux) topic(web)) language(Go) NOT(topic(cli)))');
});
test('strict expression round-trip, escaped characters and invalid input',()=>{
  const tree=L.group('or',[L.leaf('text','a,b) "quoted" \\ unicode Ω'),L.leaf('list','L_123')]);
  tree.children[0].disabled=true;tree.not=true;
  assert.equal(L.stringify(L.parse(L.stringify(tree))),L.stringify(tree));
  for(const bad of ['AND(topic("linux"),)','topic("x") trailing','NOT()','AND(OR(','foo("x")','list("A")'])assert.throws(()=>L.parse(bad,['topic','language','text']));
  assert.throws(()=>L.parse('AND('.repeat(30)+')'.repeat(30)));
  assert.throws(()=>L.parse('x'.repeat(8193)));
});
test('legacy URLs, expression priority, repeated values and list scope',()=>{
  const tree=L.fromURL(new URLSearchParams('topic=linux&topic=web&language=Go'));
  assert.deepEqual(rows.filter(r=>L.matches(tree,r)),[rows[0],rows[2]]);
  const query=new URLSearchParams({topic:'web',filter:'language("Rust")'});
  assert.deepEqual(rows.filter(r=>L.matches(L.fromURL(query),r)),[rows[1]]);
  assert.throws(()=>L.fromURL(new URLSearchParams({filter:'list("A")'}),['topic','language','text']));
  assert.equal(L.stringify(L.fromURL(new URLSearchParams('list=A'),['topic','language','text'])),'AND()');
});
test('facet counts are unique per repository and reflect scope plus results',()=>{
  const scope=rows.slice(0,3);
  const counts=L.facets(scope,new Set([rows[0]]));
  assert.deepEqual(counts.topic.get('linux'),{eligible:2,current:1});
  assert.deepEqual(counts.language.get('Go'),{eligible:2,current:1});
  assert.deepEqual(counts.list.get('B'),{eligible:2,current:1});
  assert.deepEqual(counts.topic.get('web'),{eligible:1,current:0});
  assert.deepEqual(L.facets([{...rows[0],topics:['cli','cli']}],new Set()).topic.get('cli'),{eligible:1,current:0});
});

test('compiled predicates agree with the original evaluator',()=>{
  for(const expression of ['AND()','OR(DISABLED(topic("web")), language("Rust"))','NOT(OR(DISABLED(topic("linux"))))','AND(topic("linux"), OR(language("Go"), NOT(list("A"))))','text("TOOL")','DISABLED(AND(topic("linux")))']){
    const node=L.parse(expression),fn=L.compile(node);
    assert.deepEqual(rows.filter(r=>!fn||fn(r)),rows.filter(r=>L.matches(node,r)));
  }
});
test('drop onto leaf creates AND or OR; shifted sibling indexes remain correct',()=>{
  const original=L.parse('AND(topic("linux"), topic("cli"), language("Go"))');
  assert.equal(L.stringify(L.move(original,[0],[2])),'AND(topic(cli) AND(language(Go) topic(linux)))');
  assert.equal(L.stringify(L.move(original,[2],[0],'or')),'AND(OR(topic(linux) language(Go)) topic(cli))');
  assert.equal(L.stringify(original),'AND(topic(linux) topic(cli) language(Go))');
});
test('move into group, reorder, reject cycles and preserve disabled flags',()=>{
  const original=L.parse('AND(OR(topic("linux"), topic("cli")), DISABLED(language("Go")), topic("web"))');
  assert.equal(L.stringify(L.move(original,[1],[0])),'AND(OR(topic(linux) topic(cli) DISABLED(language(Go))) topic(web))');
  assert.equal(L.stringify(L.move(original,[2],[0],'and','before')),'AND(topic(web) OR(topic(linux) topic(cli)) DISABLED(language(Go)))');
  assert.throws(()=>L.move(original,[0],[0,1]));
  assert.throws(()=>L.move(original,[],[0]));
  assert.equal(L.stringify(L.move(L.parse('AND(OR(AND(topic("linux"))), topic("cli"))'),[0,0,0],[1])),'AND(AND(topic(cli) topic(linux)))');
});
test('batched multi-selection and unchanged page identity',()=>{
  const terms=[L.leaf('language','Go'),L.leaf('language','Rust'),L.leaf('language','Go')];
  assert.equal(L.stringify(L.addMany(L.group(),terms)),'AND(OR(language(Go) language(Rust)))');
  assert.equal(L.stringify(L.addMany(L.parse('AND(AND())'),terms,[0])),'AND(AND(language(Go) language(Rust)))');
  assert.equal(L.samePage(rows.slice(0,2),rows.slice(0,2)),true);
  assert.equal(L.samePage(rows.slice(0,2),rows.slice(1,3)),false);
});

test('normalize nested associative groups but not flagged boundaries',()=>{
  const input=L.parse('AND(topic("linux"), AND(language("Go"), AND(topic("cli"))), NOT(AND(topic("web"), language("Rust"))), DISABLED(AND(topic("x"))))');
  const normalized=L.normalize(input);
  assert.equal(L.stringify(normalized),'AND(topic(linux) language(Go) topic(cli) NOT(AND(topic(web) language(Rust))) DISABLED(AND(topic(x))))');
  assert.equal(L.stringify(L.normalize(L.parse('OR(topic("linux"), OR(topic("web"), topic("cli")))'))),'OR(topic(linux) topic(web) topic(cli))');
  for(const row of rows)assert.equal(L.evaluate(input,row),L.evaluate(normalized,row));
});
test('unified query presets, labels, and explicit scope removal',()=>{
  const shared={...rows[0],labels:L.repositoryLabels({owned:true,starred:true,release:1})};
  const archived={...rows[1],labels:L.repositoryLabels({owned:true,archived:true,releaseChecked:true})};
  const fork={...rows[2],labels:L.repositoryLabels({starred:true,forked:true})};
  const both=[shared,archived,fork];
  const match=tree=>both.filter(L.compile(tree)||(()=>true));
  assert.deepEqual(match(L.defaultTree('repos')),[shared]);
  assert.deepEqual(match(L.defaultTree('stars')),[shared]);
  assert.deepEqual(match(L.include(L.defaultTree('repos'),'archived')),[shared,archived]);
  assert.deepEqual(match(L.parse('OR(label("owned"), label("starred"))')),both);
  assert.deepEqual(match(L.parse('label("unreleased")')),[archived]);
  assert.deepEqual(match(L.parse('label("release-unknown")')),[fork]);
  assert.deepEqual(match(L.parse('label("released")')),[shared]);
  assert.equal(L.stringify(L.include(L.parse('OR(NOT(label("archived")), topic("linux"))'),'archived')),'OR(topic(linux))');
  assert.equal(L.facets(both,new Set([shared])).label.get('starred').eligible,2);
});
test('archive and fork exclusions toggle independently and preserve custom filters',()=>{
  for(const view of ['repos','stars']){
    const original=L.defaultTree(view);
    let tree=original;
    for(const value of ['archived','fork']){
      assert.equal(L.isExcluded(tree,value),true);
      tree=L.toggleExclusion(tree,value);
      assert.equal(L.isExcluded(tree,value),false);
    }
    assert.deepEqual(tree,L.defaultTree(view,true,true));
    for(const value of ['archived','fork']){
      tree=L.toggleExclusion(tree,value);
      assert.equal(L.isExcluded(tree,value),true);
    }
    assert.deepEqual(tree,original);
  }
  for(const expression of ['NOT(AND(label(archived) topic(linux)))','DISABLED(NOT(label(archived)))','label(owned)']){
    const original=L.parse(expression);
    assert.equal(L.isExcluded(original,'archived'),false);
    const excluded=L.toggleExclusion(original,'archived');
    assert.equal(L.isExcluded(excluded,'archived'),true);
    assert.deepEqual(excluded.children[0],original);
    const included=L.toggleExclusion(excluded,'archived');
    assert.equal(L.isExcluded(included,'archived'),false);
    assert.deepEqual(included.children,[original]);
    assert.deepEqual(original,L.parse(expression));
  }
  const standalone=L.parse('NOT(label(fork))');
  assert.equal(L.isExcluded(standalone,'fork'),true);
  assert.deepEqual(L.toggleExclusion(standalone,'fork'),L.group());
  const duplicate=L.parse('AND(label(owned) NOT(label(fork)) NOT(label(fork)))');
  assert.equal(L.isExcluded(L.toggleExclusion(duplicate,'fork'),'fork'),false);
  const linked=L.readQuery(new URLSearchParams({q:'=AND(label(owned) NOT(label(archived)))'}),'repos').tree;
  assert.equal(L.isExcluded(linked,'archived'),true);
  assert.equal(L.isExcluded(linked,'fork'),false);
});
test('scope options act on immediate operands of either root operator only',()=>{
  for(const [op,nested] of [['AND','OR'],['OR','AND'],['AND','AND'],['OR','OR']]){
    const original=L.parse(op+'(label(owned) '+nested+'(topic(linux) NOT(label(archived)) NOT(label(fork))))');
    for(const value of ['archived','fork']){
      assert.equal(L.isExcluded(original,value),false);
      const added=L.toggleExclusion(original,value);
      assert.equal(added.op,original.op);
      assert.deepEqual(added.children.slice(0,-1),original.children);
      assert.deepEqual(added.children.at(-1),{field:'label',value,not:true});
      assert.equal(L.isExcluded(added,value),true);
      assert.deepEqual(L.toggleExclusion(added,value),original);
    }
  }
  const root=L.parse('OR(label(owned) NOT(label(fork)) NOT(label(archived)))');
  assert.equal(L.isExcluded(root,'fork'),true);
  assert.deepEqual(L.toggleExclusion(root,'fork'),L.parse('OR(label(owned) NOT(label(archived)))'));
  const linked=L.readQuery(new URLSearchParams({q:'=OR(label(owned) NOT(label(fork)) AND(topic(linux) NOT(label(archived))))'}),'repos').tree;
  assert.equal(L.isExcluded(linked,'fork'),true);
  assert.equal(L.isExcluded(linked,'archived'),false);
});
test('moving a scope clause into and out of nested logic updates the toggle state',()=>{
  for(const [op,nested] of [['AND','OR'],['OR','AND']]){
    const original=L.parse(op+'(label(owned) '+nested+'(topic(linux) language(Go)))');
    const added=L.toggleExclusion(original,'fork');
    const moved=L.drop(added,[2],[1],'add');
    assert.equal(L.isExcluded(moved,'fork'),false);
    assert.deepEqual(moved.children[1].children[2],{field:'label',value:'fork',not:true});
    const readded=L.toggleExclusion(moved,'fork');
    assert.equal(L.isExcluded(readded,'fork'),true);
    assert.deepEqual(L.toggleExclusion(readded,'fork'),moved);
    const restored=L.drop(moved,[1,2],[],'add');
    assert.equal(L.isExcluded(restored,'fork'),true);
    assert.deepEqual(L.toggleExclusion(restored,'fork'),original);
  }
});
test('inline expressions replace presets, legacy links retain their old scope',()=>{
  const modern=L.readQuery(new URLSearchParams({q:'=label("starred")'}),'repos');
  assert.equal(L.stringify(modern.tree),'label(starred)');
  assert.equal(modern.expression,true);
  const old=L.readQuery(new URLSearchParams({topic:'linux',archived:'1',q:'terminal'}),'repos');
  assert.equal(L.stringify(old.tree),'AND(label(owned) NOT(label(fork)) topic(linux) text(terminal))');
  const stars=L.readQuery(new URLSearchParams({language:'Go'}),'stars');
  assert.equal(L.stringify(stars.tree),'AND(label(starred) language(Go))');
  assert.equal(L.readQuery(new URLSearchParams({q:'terminal'}),'repos').text,'terminal');
});

test('page sizes, all results, and valid page ranges',()=>{
  assert.equal(L.defaultPageSize,'48');
  for(const size of L.pageSizes)assert.equal(L.parsePageSize(size),size);
  for(const size of [null,'0','-12','999999','48px','ALL'])assert.equal(L.parsePageSize(size),'48');
  assert.deepEqual(L.paginate(3426,'all',99),{page:1,pages:1,start:0,end:3426});
  assert.deepEqual(L.paginate(0,'all',3),{page:1,pages:1,start:0,end:0});
  assert.deepEqual(L.paginate(0,'48',3),{page:1,pages:1,start:0,end:0});
  assert.deepEqual(L.paginate(100,'24',3),{page:3,pages:5,start:48,end:72});
  assert.deepEqual(L.paginate(100,'24',999),{page:5,pages:5,start:96,end:100});
  assert.deepEqual(L.paginate(100,'500',2),{page:1,pages:1,start:0,end:100});
  assert.deepEqual(L.paginate(96,'48',2),{page:2,pages:2,start:48,end:96});
  for(const value of ['-2','1.2','2junk','Infinity','1e20',null])assert.equal(L.parsePage(value),1);
});

test('Flutter Jules drop menu choices distinguish leaf and composite targets',()=>{
  assert.deepEqual(L.dropChoices(L.leaf('language','Go')).map(c=>c.action),['or','and']);
  assert.deepEqual(L.dropChoices(L.group('and')),[{action:'add',label:'Add to group'},{action:'above',label:'Create OR above'}]);
  assert.equal(L.dropChoices(L.group('or'))[1].label,'Create AND above');
});
test('leaf drops move exactly one occurrence and collapse redundant parents',()=>{
  const original=L.parse('AND(language("Go"), topic("linux"))');
  assert.equal(L.stringify(L.drop(original,[0],[1],'or')),'OR(topic(linux) language(Go))');
  assert.equal(L.stringify(L.drop(original,[0],[1],'and')),'AND(topic(linux) language(Go))');
  assert.equal(L.stringify(original),'AND(language(Go) topic(linux))');
  const identical=L.parse('AND(topic("linux"), topic("linux"), language("Go"))');
  assert.equal(L.stringify(L.drop(identical,[0],[2],'or')),'AND(topic(linux) OR(language(Go) topic(linux)))');
});
test('group drops insert or create the opposing group above',()=>{
  const original=L.parse('AND(topic("cli"), OR(language("Go"), language("Rust")))');
  assert.equal(L.stringify(L.drop(original,[0],[1],'add')),'OR(language(Go) language(Rust) topic(cli))');
  assert.equal(L.stringify(L.drop(original,[0],[1],'above')),'AND(OR(language(Go) language(Rust)) topic(cli))');
  const other=L.parse('OR(topic("cli"), AND(language("Go"), topic("linux")))');
  assert.equal(L.stringify(L.drop(other,[0],[1],'above')),'OR(AND(language(Go) topic(linux)) topic(cli))');
});
test('ancestor targets, copies, flag preservation and invalid drops',()=>{
  const root=L.parse('AND(topic("linux"), language("Go"))');
  assert.equal(L.stringify(L.drop(root,[0],[],'above')),'OR(language(Go) topic(linux))');
  assert.equal(L.stringify(L.drop(root,[0],[],'add')),'AND(language(Go) topic(linux))');
  assert.equal(L.stringify(L.drop(root,[0],[1],'or',true)),'AND(topic(linux) OR(language(Go) topic(linux)))');
  const flagged=L.parse('AND(DISABLED(topic("linux")), NOT(OR(language("Go"), language("Rust"))))');
  assert.equal(L.stringify(L.drop(flagged,[0],[1],'above')),'AND(NOT(OR(language(Go) language(Rust))) DISABLED(topic(linux)))');
  assert.throws(()=>L.drop(root,[0],[0],'or'));
  assert.throws(()=>L.drop(root,[0],[1],'above'));
  assert.throws(()=>L.drop(L.parse('AND(OR(topic("linux"), topic("cli")), language("Go"))'),[0],[0,1],'and',true));
});

test('compact whitespace syntax and legacy quoted syntax have the same canonical form',()=>{
  assert.equal(L.stringify(L.parse('AND(topic("linux"), OR(language("Go"), language("Rust")))')),
    'AND(topic(linux) OR(language(Go) language(Rust)))');
  assert.equal(L.stringify(L.parse('text(code generation)')),'text(code generation)');
  assert.deepEqual(result('AND(topic(linux) OR(language(Go) language(Rust)))'),[rows[0],rows[1]]);
});
test('text prefix and word prefix match case-insensitively, with field and word boundaries',()=>{
  const row={...rows[0],search:'arran4/code-generator Go code generation',textFields:['code-generator','arran4/code-generator','Go code generation']};
  for(const [expression,expected] of [
    ['text_starts_with(CODE)',true], ['text_starts_with(generator)',false],
    ['text_word_starts_with(GEN)',true], ['text_word_starts_with(ener)',false],
    ['text_word_starts_with(code gen)',true], ['text_word_starts_with(code-generator)',true],
    ['text_starts_with(Go code)',true], ['text(ener)',true]
  ]) {
    const node=L.parse(expression);
    assert.equal(L.matches(node,row),expected,expression);
    assert.equal(L.compile(node)(row),expected,expression);
  }
});

test('query modifiers are global, replace duplicates, and omit default page',()=>{
  const q=L.parseQuery('page(1) AND(language(Go) topic(linux)) order(stars forks) limit(24) order(stars+forks last-released-date) limit(all) page(3)');
  assert.equal(L.formatQuery(q.tree,q.order,q.limit,q.page),'AND(language(Go) topic(linux)) order(stars+forks last-released-date) limit(all) page(3)');
  assert.equal(L.formatQuery(q.tree,q.order,'48',1),'AND(language(Go) topic(linux)) order(stars+forks last-released-date)');
  assert.equal(L.orderText(L.parseQuery('order(stars + forks asc(last-released-date))').order),'stars+forks asc(last-released-date)');
  assert.equal(L.parseQuery('text(code generation) limit(96)').limit,'96');
  for(const invalid of ['AND(language(Go) limit(24))','OR(order(stars) language(Go))','order(unknown)','order(stars+)','order(stars+name)','limit(0)','page(0)','page(1.2)'])assert.throws(()=>L.parseQuery(invalid));
});
test('ordering uses lexicographic criteria, sums, directions and missing values last',()=>{
  const a={name:'A',known:true,stars:10,forks:0,release:1},b={name:'B',known:true,stars:8,forks:6,release:2},c={name:'C',known:true,stars:8,forks:6,release:0};
  const sort=expr=>[c,b,a].sort(L.sortComparator(L.parseQuery(expr).order,86400000*10)).map(x=>x.name);
  assert.deepEqual(sort('order(stars forks)'),['A','B','C']);
  assert.deepEqual(sort('order(stars+forks last-released-date)'),['B','C','A']);
  assert.deepEqual(sort('order(days-since-last-release)'),['B','A','C']);
  assert.deepEqual(sort('order(asc(last-released-date))'),['A','B','C']);
});
test('full query URLs preserve top-level page, ordering and limit',()=>{
  const q=L.readQuery(new URLSearchParams({q:'=language(Go) order(stars+forks) limit(96) page(2)'}),'repos');
  assert.equal(L.stringify(q.tree),'language(Go)');
  assert.equal(q.limit,'96');assert.equal(q.page,2);assert.equal(L.orderText(q.order),'stars+forks');
});
