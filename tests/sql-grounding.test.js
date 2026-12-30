import assert from 'node:assert/strict'
import test from 'node:test'
import {catalog} from '../src/catalog.js'
import {checkGrounding} from '../src/sqlGrounding.js'

function dictionary(){
 const map=catalog([{kind:'SQL',raw:`
  CREATE TABLE dw.student (id int, name text COMMENT '姓名', dept_id int, status varchar(2));
  CREATE TABLE dw.department (id int, dept_name text);
  CREATE TABLE archive.department (dept_id int);
  CREATE TABLE dw.old_student (id int);
  DROP TABLE dw.old_student;
  ALTER TABLE dw.partial ADD COLUMN extra int;
  SELECT id FROM dw.external;`}])
 map.get('dw.student').fields.find(f=>f.name==='status').enums=[
  {value:'01',label:'在读'},{value:'02',label:'毕业'},{value:"A'B",label:'其他'}
 ]
 return map
}
const map=dictionary()
const check=sql=>checkGrounding(sql,map)

test('qualified projections and join keys report the exact token and the owning alias',()=>{
 const sql=`SELECT s.dept_name, s.id
 FROM dw.student AS s
 JOIN dw.department d ON s.dept_id=d.dept_id
 WHERE s.dept_name IS NOT NULL`
 const issues=check(sql)
 assert.deepEqual(issues.map(i=>[i.code,i.line,i.column,sql.slice(i.start,i.end)]),[
  ['unknown-column',1,10,'dept_name'],
  ['unknown-column',3,38,'dept_id']
 ])
 assert.ok(issues.every(i=>i.severity==='warning'&&i.col===i.column))
 assert.match(issues[0].message,/dw\.student.*s\.dept_name.*d\.dept_name/)
 assert.match(issues[1].message,/dw\.department.*d\.dept_id.*s\.dept_id/)
 assert.deepEqual(check('SELECT s.name, d.dept_name FROM dw.student s LEFT JOIN dw.department d ON s.dept_id = d.id'),[])
 assert.deepEqual(check('SELECT * FROM dw.student s, dw.department d WHERE s.dept_id = d.id'),[])
})

test('JOIN USING checks both sides of a two-table join',()=>{
 assert.deepEqual(check('SELECT * FROM dw.student s JOIN dw.department d USING (id)'),[])
 const issues=check('SELECT * FROM dw.student s JOIN dw.department d USING (id, dept_id)')
 assert.equal(issues.length,1)
 assert.match(issues[0].message,/d\.dept_id/)
})

test('resolves unique short names, quoted identifiers and Chinese field suggestions',()=>{
 const sql='SELECT "S".[姓名], "s".`deptId`, s.* FROM "student" AS [s]'
 const issues=check(sql)
 assert.deepEqual(issues.map(i=>sql.slice(i.start,i.end)),['[姓名]','`deptId`'])
 assert.match(issues[0].message,/s\.name/)
 assert.match(issues[1].message,/s\.dept_id/)
 assert.deepEqual(check('SELECT [s].[ID], `s`.`name`, "s"."dept_id" FROM [DW]."student" [s]'),[])
})

test('uses a fully qualified field path and looks past a query-only short-name entry',()=>{
 const catalogMap=catalog([{kind:'SQL',raw:'CREATE TABLE dw.student (id int); SELECT id FROM student'}])
 for(const sql of ['SELECT dw.student.missing FROM dw.student','SELECT student.missing FROM student']){
  const issues=checkGrounding(sql,catalogMap)
  assert.equal(issues.length,1)
  assert.match(issues[0].message,/dw\.student.*student\.missing/)
 }
 assert.deepEqual(checkGrounding('SELECT s.payload.nested FROM dw.student s',catalogMap),[])
})

test('no claims for ambiguous schemas or aliases, unknown tables, or ALTER-only definitions',()=>{
 assert.ok(map.get('dw.partial').fields.length)
 for(const source of ['department d','unknown.student d','dw.external d','dw.partial d','dw.student d JOIN dw.department d ON 1=1']){
  assert.deepEqual(check('SELECT d.missing FROM '+source),[],source)
 }
 assert.deepEqual(check('SELECT d.missing FROM dw.student d(x,y,z,w)'),[])
 const issues=check('SELECT old.missing FROM dw.old_student old')
 assert.deepEqual(issues.map(i=>i.code),['dropped-table'])
 assert.match(issues[0].message,/dw\.old_student/)
})

test('CTEs and derived tables shadow physical names while their own queries remain checked',()=>{
 const sql=`WITH RECURSIVE student(x) AS (
   SELECT s.wrong FROM dw.student s
   UNION ALL SELECT s.x FROM student s
 ), another AS MATERIALIZED (SELECT x FROM student)
 SELECT s.projected FROM (SELECT x AS projected FROM another) s`
 const issues=check(sql)
 assert.equal(issues.length,1)
 assert.match(issues[0].message,/s\.wrong/)
 assert.deepEqual(check('WITH student AS (SELECT 1 AS new_col) SELECT a.new_col FROM student a'),[])
})

test('independent aliases across nested SELECTs, set operators and statement boundaries',()=>{
 const sql=`SELECT s.name FROM dw.student s
 WHERE EXISTS (SELECT s.dept_name FROM dw.department s)
 AND EXISTS (SELECT x.id FROM dw.department x WHERE x.id = s.dept_id)
 UNION ALL SELECT s.dept_name FROM dw.department s;
 SELECT s.dept_name FROM dw.student s;`
 const issues=check(sql)
 assert.equal(issues.length,1)
 assert.equal(issues[0].line,5)
 assert.match(issues[0].message,/s\.dept_name/)
})

test('comments, quoted strings, functions, schema-qualified types and system fields stay opaque',()=>{
 assert.deepEqual(check(`SELECT 's.nope; select', $$s.fake$$, $body$s.fake$body$, s.fn(s.id),
  extract(year FROM s.id), cast(s.id AS s.some_type), s.id::s.type, s.rowid
  /* s.invalid /* s.nested */ */ FROM dw.student s -- s.other
  WHERE s.id IS DISTINCT FROM s.dept_id`),[])
 assert.deepEqual(check('SELECT s.result FROM dw.student(1,2,3) AS s'),[])
 assert.deepEqual(check('SELECT s.output FROM (SELECT 1 AS output) s'),[])
})

test('codebook validates standalone literals, preserving leading zeros, labels and quotes',()=>{
 const sql=`SELECT s.id FROM dw.student s WHERE s.status = '在读'
  OR s.status NOT IN ('01', '1', '02', 'A''B', '99')
  OR status <> '毕业' OR status != 2`
 const issues=check(sql)
 assert.ok(issues.every(i=>i.code==='enum-value'))
 assert.deepEqual(issues.map(i=>sql.slice(i.start,i.end)),["'在读'","'1'","'99'","'毕业'",'2'])
 assert.match(issues[0].message,/s\.status.*在读.*'01'/)
 assert.match(issues[1].message,/'01'/)
 assert.match(issues[3].message,/'02'/)
 assert.match(issues[4].message,/'02'/)
})

test('valid values, expressions and ambiguous references are not treated as invalid codes',()=>{
 for(const condition of [
  "status='01'","s.status IN ('01','02')","s.status='A''B'","s.status = other_status",
  "s.status IN (SELECT d.dept_name FROM dw.department d)","s.status = '0'||'1'",
  "s.status = '2'::text","s.status = ?","s.status = :param","s.status = '{{value}}'","s.status = ':code'",
  "s.status = 1.2","s.status = 1+2","upper(s.status)='Y'","s.id = '在读'"
 ])assert.deepEqual(check('SELECT * FROM dw.student s WHERE '+condition),[],condition)
 assert.deepEqual(check("SELECT * FROM dw.student s JOIN other o ON s.id = o.id WHERE status = '在读'"),[])
})

test('codebook changes are visible immediately and ambiguous labels do not suggest a code',()=>{
 const local=dictionary(),field=local.get('dw.student').fields.find(f=>f.name==='status')
 const sql="SELECT * FROM dw.student WHERE status='在读'"
 field.enums.push({value:'03',label:'在读'})
 assert.doesNotMatch(checkGrounding(sql,local)[0].message,/'01'|'03'/)
 field.enums=[{value:'在读',label:'在读'}]
 assert.deepEqual(checkGrounding(sql,local),[])
})

test('missing inputs and unfinished syntax are safe and repeated issues stay bounded',()=>{
 assert.deepEqual(checkGrounding('SELECT * FROM t'),[])
 assert.deepEqual(check(null),[])
 assert.deepEqual(check('SELECT (s.missing FROM dw.student s'),[])
 assert.deepEqual(check('SELECT s.missing FROM dw.student s)'),[])
 const many=Array.from({length:100},(_,i)=>'s.fake'+i)
 assert.equal(check('SELECT '+many.join(',')+' FROM dw.student s').length,30)
})

test('simple single-table projections and filters can be checked without aliases',()=>{
 const sql='SELECT name, dep_t_id AS unit FROM dw.student WHERE wrong_status IN (1,2)'
 assert.deepEqual(check(sql).map(i=>sql.slice(i.start,i.end)),['dep_t_id','wrong_status'])
 for(const text of [
  'SELECT 1, NULL, current_date, true, sysdate FROM dw.student',
  'SELECT name AS nickname, count(*) FROM dw.student GROUP BY nickname ORDER BY nickname',
  'SELECT id FROM dw.student s JOIN dw.department d ON s.dept_id=d.id',
  'SELECT row_number() over(order by id) AS seq FROM dw.student',
  'WITH x AS (SELECT id FROM dw.student) SELECT abc FROM x'
 ])assert.deepEqual(check(text),[],text)
})
