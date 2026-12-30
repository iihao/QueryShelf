import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../src/catalog.js'
import {joinEvidence,checkCompositeJoins} from '../src/joinEvidence.js'

const schema=`
 create table DW.Student (StudentID int, school_id int, major_id int, status int);
 create table dw.score (sid int, school_id int, score int);
 create table DIM.Major (id int, school_id int);
`
const dictionary=(extra='')=>catalog([{kind:'SQL',raw:schema+extra}])
const map=dictionary()
const base='select s.StudentID from DW.Student s join dw.score r on '
const expected={left:'DW.Student',right:'dw.score',pairs:[['StudentID','sid']]}

test('preserves catalog spelling, composite keys and direction across aliases and quoting',()=>{
 const sql='SELECT count(*) FROM "dw"."student" AS s LEFT OUTER JOIN `dw`.`score` R '+
  'ON ((r.[sid] = s.studentId) and s.school_id = R.school_id) '+
  'inner join DIM.Major as m on m.id = s.major_id WHERE r.score > 60 OR s.status = 1'
 assert.deepEqual(joinEvidence(sql,map),[
  {...expected,pairs:[['StudentID','sid'],['school_id','school_id']]},
  {left:'DW.Student',right:'DIM.Major',pairs:[['major_id','id']]}
 ])
})

test('supports physical qualifiers and resolves short names only when unambiguous',()=>{
 assert.deepEqual(joinEvidence('select * from DW.student join dw.score on dw.student.studentid=score.sid',map),[expected])
 const sql='insert into report select * from student s join score r on s.studentid=r.sid'
 assert.deepEqual(joinEvidence(sql,map),[expected])
 const ambiguous=dictionary('create table other.student (StudentID int);')
 assert.deepEqual(joinEvidence(sql,ambiguous),[])
 assert.deepEqual(joinEvidence(base+'s.studentid=r.sid',ambiguous),[expected])
 ambiguous.get('other.student').dropped=true
 assert.deepEqual(joinEvidence(sql,ambiguous),[expected])
})

test('rejects missing or dropped tables, ambiguous bindings and unknown fields',()=>{
 for(const sql of [
  base+'s.fake = r.sid',base+'s.studentid = missing.sid',base+'studentid = r.sid',
  base+'s.studentid = r.sid and s.school_id=r.missing',base+'s.studentid = s.school_id',
  base.replace('dw.score r','dw.score s')+'s.studentid=s.sid',
  base.replace('dw.score r','DW.Student r')+'s.studentid=r.studentid',
  base.replace('dw.score r','absent r')+'s.studentid=r.sid'
 ])assert.deepEqual(joinEvidence(sql,map),[],sql)
 assert.deepEqual(joinEvidence(base+'s.studentid=r.sid',dictionary('drop table dw.score;')),[])
})

test('does not turn conditional joins or incomplete composite keys into evidence',()=>{
 for(const condition of [
  's.studentid=r.sid or s.school_id=r.school_id',
  's.studentid=r.sid and (s.school_id=r.school_id or s.status=1)',
  "s.studentid=r.sid and s.status='?'",
  's.studentid=r.sid and r.score>0', 's.studentid=cast(r.sid as bigint)',
  's.studentid=r.sid and', 's.studentid=r.sid …', 's.studentid=r.sid ...',
  's.studentid=r.sid where','s.studentid=r.sid /* incomplete',
  '(s.studentid=r.sid','s.studentid=r.sid and s.school_id = r.',
  's.studentid=r.sid join DIM.Major m on m.id=s.major_id and m.school_id=r.school_id'
 ])assert.deepEqual(joinEvidence(base+condition,map),[],condition)
})

test('associates each join with the referenced table, including a chain via the second table',()=>{
 const sql=base+'r.sid=s.studentid right join dim.major m on m.school_id=r.school_id'
 assert.deepEqual(joinEvidence(sql,map),[
  expected,{left:'dw.score',right:'DIM.Major',pairs:[['school_id','school_id']]}
 ])
})

test('skips CTEs, subqueries, snippets and implicit join keys',()=>{
 for(const sql of [
  'with score as (select * from dw.score) '+base+'s.studentid=r.sid',
  base.replace('dw.score r','(select sid from dw.score) r')+'s.studentid=r.sid',
  base+'s.studentid=r.sid where exists (select 1 from DIM.Major)',
  '… '+base+'s.studentid=r.sid', 'from DW.Student s join dw.score r on s.studentid=r.sid',
  'select * from student join score using(school_id)',
  'select * from student, score where student.school_id=score.school_id',
  'select * from student natural join score'
 ])assert.deepEqual(joinEvidence(sql,map),[],sql)
})

test('isolates complete statements and ignores apparent joins inside comments and strings',()=>{
 const sql="select 'join dw.score on s.studentid=r.sid;' from student; -- join dim.major\n"+
  base+'s.studentid = /* and r.score>0 */ r.sid; select * from student;'
 assert.deepEqual(joinEvidence(sql,map),[expected])
})

test('warns only when a generated ON clause omits part of an unambiguous composite key',()=>{
 const sql='SELECT a.sid FROM edu.students a JOIN edu.grades b ON a.sid=b.learner'
 const map=catalog([{kind:'SQL',raw:'CREATE TABLE edu.students (sid int, yr int); CREATE TABLE edu.grades (learner int, term int, term2 int);'}])
 const sent=joinEvidence(sql+' AND b.term=a.yr',map)
 const issues=checkCompositeJoins(sql,map,sent)
 assert.equal(issues.length,1)
 assert.match(issues[0].message,/edu.grades.term=edu.students.yr/)
 assert.deepEqual(checkCompositeJoins('SELECT x.learner FROM edu.grades x JOIN edu.students y ON y.sid=x.learner',map,sent),issues)
 for(const query of [sql+' AND a.yr=b.term',sql+' AND a.yr=b.term2',sql+' OR a.yr=b.term',sql+' AND a.yr>2024']){
  assert.deepEqual(checkCompositeJoins(query,map,sent),[])
 }
 assert.deepEqual(checkCompositeJoins(sql,map,[...sent,...joinEvidence(sql,map)]),[])
 assert.deepEqual(checkCompositeJoins(sql,map,[]),[])
})
