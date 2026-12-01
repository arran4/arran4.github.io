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
  assert.equal(L.stringify(tree),'AND(OR(topic("linux"), topic("web")), language("Go"))');
  assert.deepEqual(rows.filter(r=>L.matches(tree,r)),[rows[0],rows[2]]);
  const negative=L.leaf('topic','cli');negative.not=true;
  assert.equal(L.stringify(L.smartAdd(tree,negative)),'AND(OR(topic("linux"), topic("web")), language("Go"), NOT(topic("cli")))');
});
test('strict expression round-trip, escaped characters and invalid input',()=>{
  const tree=L.group('or',[L.leaf('text','a,b) "quoted" \\ unicode Ω'),L.leaf('list','L_123')]);
  tree.children[0].disabled=true;tree.not=true;
  assert.equal(L.stringify(L.parse(L.stringify(tree))),L.stringify(tree));
  for(const bad of ['AND(topic("linux"),)','topic("x") trailing','topic(unquoted)','NOT()','AND(OR(','foo("x")','list("A")'])assert.throws(()=>L.parse(bad,['topic','language','text']));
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
