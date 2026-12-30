import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../src/catalog.js'
import {observedFields} from '../src/observedFields.js'

function fixture(...statements){
 const rows=statements.map((raw,i)=>({id:String(i),kind:'SQL',raw}))
 const map=catalog(rows),hints=observedFields(map)
 const fields=key=>hints.get(map.get(key))||[]
 const names=key=>fields(key).map(f=>f.name).sort()
 return {map,rows,hints,fields,names}
}

test('collects qualified columns and direct projection labels with their real source rows',()=>{
 const {map,hints,rows,fields,names}=fixture(`
  SELECT s.person_no AS "学号", s.CLASS_NO 班级, c.name AS "班级 名称",
    COUNT(s.exam_id) AS 记录数, ambiguous, s.*
  FROM "EDU"."Student" AS s JOIN edu.class c ON s.CLASS_NO=c.id
  WHERE s.status='active' AND ambiguous=1
  GROUP BY s.person_no,s.CLASS_NO,c.name`,
  'SELECT edu.student.person_no AS 学生编号, student.person_no FROM edu.student')
 assert.deepEqual(names('edu.student').map(s=>s.toLowerCase()).sort(),['class_no','exam_id','person_no','status'])
 assert.deepEqual(names('edu.class'),['id','name'])
 const id=fields('edu.student').find(f=>f.name==='person_no')
 assert.deepEqual(new Set(id.sources),new Set(rows))
 assert.equal(id.sources.length,2)
 assert.match(id.chineseName,/学号/)
 assert.match(id.chineseName,/学生编号/)
 assert.equal(fields('edu.student').find(f=>f.name==='CLASS_NO').comment,'班级')
 assert.equal(fields('edu.class').find(f=>f.name==='name').comment,'班级 名称')
 assert.ok(fields('edu.class').every(f=>f.sources.length===1&&f.sources[0]===rows[0]))
 assert.equal(map.get('edu.student').fields.length,0)
 assert.equal(observedFields(map),hints)
})

test('single-table direct columns, predicates and grouping exclude aliases, casts, literals and functions',()=>{
 const {names}=fixture(`
  SELECT DISTINCT [person_no] AS "编号", name 姓名, city, COUNT(*) AS total,
   'fake.col' AS text, DATE '2024-01-01', current_date, CURRENT_TIMESTAMP, NULL, *
  FROM raw.person WHERE active=1 AND status IN ('X','Y') AND (code IS NOT NULL)
  GROUP BY department, city, 姓名, total ORDER BY area DESC, 编号`)
 assert.deepEqual(names('raw.person'),['active','area','city','code','department','name','person_no','status'])
})

test('CTEs, derived names and alias shadowing stay isolated across subqueries and statements',()=>{
 const {names}=fixture(`
  WITH report AS (SELECT s.code AS result FROM raw.source s)
  SELECT r.result, s.label, d.total FROM report r
   JOIN raw.outer_source s ON r.result=s.code
   JOIN (SELECT s.internal AS total FROM raw.child s) d ON d.total=s.qty
   WHERE EXISTS (SELECT s.local FROM raw.other s WHERE s.state=1)
   UNION ALL SELECT s.n FROM raw.alt s;
  SELECT s.original FROM report s;
  SELECT x.unknown FROM raw.one x JOIN raw.two x ON x.id=x.v`)
 assert.deepEqual(names('raw.source'),['code'])
 assert.deepEqual(names('report'),['original'])
 assert.deepEqual(names('raw.child'),['internal'])
 assert.deepEqual(names('raw.outer_source'),['code','label','qty'])
 assert.deepEqual(names('raw.other'),['local','state'])
 assert.deepEqual(names('raw.alt'),['n'])
 assert.deepEqual(names('raw.one'),[])
 assert.deepEqual(names('raw.two'),[])
})

test('ignores comments, dynamic templates, schema functions and types, DDL targets, dropped and known tables',()=>{
 const {names}=fixture(`
 CREATE TABLE dw.defined(id INT);
 DROP TABLE dw.retired;
 SELECT d.extra, r.flag FROM dw.defined d JOIN dw.retired r ON d.id=r.id;
 INSERT INTO dw.out SELECT p.code, p.fn(p.id), CAST(p.age AS p.some_type), p.name::p.word,
  'p.secret' AS s, $$p.secret2$$, p.* FROM dw.person p /* p.hidden */ -- p.private
  WHERE p.ok=1 \${if(x, "and p.template=1", "")};
 CREATE TABLE dw.out2 AS SELECT b.value FROM raw.bill b;
 DELETE FROM dw.person WHERE other=1;
 ALTER TABLE dw.person DROP COLUMN old_col;
 SELECT t.fake FROM dw.fn(1) t;`)
 assert.deepEqual(names('dw.defined'),[])
 assert.deepEqual(names('dw.retired'),[])
 assert.deepEqual(names('dw.out'),[])
 assert.deepEqual(names('dw.out2'),[])
 assert.deepEqual(names('raw.bill'),['value'])
 assert.deepEqual(names('dw.person'),['age','code','id','name','ok'])
})

test('a new catalog snapshot discards stale observations from replaced queries',()=>{
 const row={id:'query',kind:'SQL',raw:'SELECT a FROM src.t'}
 const before=catalog([row])
 assert.equal(observedFields(before).get(before.get('src.t'))[0].name,'a')
 row.raw='SELECT b FROM src.t'
 const after=catalog([row])
 assert.equal(observedFields(after).get(after.get('src.t'))[0].name,'b')
})

test('two-source USING and direct aggregate arguments are evidence, ambiguous or correlated bare names are not',()=>{
 const {names}=fixture(`
  SELECT * FROM dw.x x JOIN dw.y y USING (key_a, key_b)
   JOIN dw.z z ON z.team=x.team;
  SELECT COUNT(DISTINCT student_id), SUM(credit) AS credits FROM dw.score
   WHERE EXISTS (SELECT 1 FROM dw.other o WHERE candidate=1 AND o.match_id=score.id);
  SELECT bare_alias, COUNT(ambiguous) FROM dw.a a, dw.b b;
  SELECT * FROM dw.old old(col1,col2) WHERE old.col2=1`)
 assert.deepEqual(names('dw.x'),['key_a','key_b','team'])
 assert.deepEqual(names('dw.y'),['key_a','key_b'])
 assert.deepEqual(names('dw.z'),['team'])
 assert.deepEqual(names('dw.score'),['credit','student_id'])
 assert.deepEqual(names('dw.other'),['match_id'])
 assert.deepEqual(names('dw.a'),[])
 assert.deepEqual(names('dw.b'),[])
 assert.deepEqual(names('dw.old'),[])
})
