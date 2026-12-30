// Synthetic, offline regression benchmark. Optional argument points to an
// earlier retrieve.js (and its sibling vector.js) for local latency comparisons.
import {pathToFileURL} from 'node:url'
import {catalog} from '../src/catalog.js'
import {snapshotRetriever,referenceTokens,estimateTokens} from '../src/retrieve.js'
import {ruleReferences,fieldsOf} from '../src/standards.js'
import {planReferences,modelPrompt} from '../src/sqlContext.js'

const previous=process.argv[2]?(await import(pathToFileURL(process.argv[2]))).retrieve:null
const rows=[]
function add(name,raw){rows.push({name,raw,kind:'SQL',id:String(rows.length)})}
const fields=Array.from({length:115},(_,i)=>'attr_'+i+' VARCHAR(100) COMMENT \'扩展属性'+i+'\'')
add('学籍宽表',`CREATE TABLE edu.students (${fields.join(',')}, sid BIGINT PRIMARY KEY COMMENT '学号',
 school_year INT COMMENT '学年', org_code CHAR(6) COMMENT '院系代码', stu_state CHAR(2) COMMENT '学籍状态',
 snapshot_dt DATE COMMENT '快照日期') COMMENT '学籍信息'`)
add('成绩宽表',`CREATE TABLE edu.marks (${fields.join(',')}, learner BIGINT COMMENT '学生编号',
 term_year INT COMMENT '学年', course_no VARCHAR(32) COMMENT '课程编号', score INT COMMENT '期末成绩',
 exam_day DATE COMMENT '考试日期') COMMENT '考试记录'`)
add('院系',`CREATE TABLE edu.organizations (code CHAR(6) PRIMARY KEY COMMENT '院系代码',
 org_name VARCHAR(64) COMMENT '学院名称') COMMENT '组织机构'`)
add('教工',`CREATE TABLE edu.staff (worker_id INT PRIMARY KEY COMMENT '工号',
 duty CHAR(2) COMMENT '在职状态', title VARCHAR(24) COMMENT '职称', org_name VARCHAR(64) COMMENT '学院名称') COMMENT '教职工信息'`)
add('发薪',`CREATE TABLE edu.pay (worker_id INT COMMENT '工号', salary DECIMAL(12,2) COMMENT '应发薪酬',
 pay_day DATE COMMENT '发放日期') COMMENT '工资明细'`)
add('历年学生成绩汇总',`SELECT s.sid,s.org_code,AVG(m.score) FROM edu.students s JOIN edu.marks m
 ON s.sid=m.learner AND s.school_year=m.term_year GROUP BY s.sid,s.org_code`)
add('学籍与组织',`SELECT s.sid,o.org_name FROM edu.students s JOIN edu.organizations o ON s.org_code=o.code`)
add('薪酬台账',`SELECT t.worker_id,t.title,p.salary FROM edu.staff t JOIN edu.pay p ON t.worker_id=p.worker_id`)
// Additional short tables and historical queries exercise index reuse.
for(let i=0;i<995;i++){
 const cols=Array.from({length:16},(_,j)=>'field_'+j+' INT').join(',')
 add('归档字典'+i,`CREATE TABLE archive.source_${i} (event_key INT, stat_dt DATE, region_id INT, amount INT, ${cols}) COMMENT '历史流水${i}'`)
 if(i%3===0)add('汇总流水'+i,`SELECT region_id, SUM(amount) FROM archive.source_${i} GROUP BY region_id`)
}
const map=catalog(rows)
map.get('edu.students').fields.at(-1).partition=true
map.get('edu.students').fields.at(-2).enums=[...Array.from({length:12},(_,i)=>({value:String(i+10),label:'其他状态'+i})),{value:'01',label:'在读'}]
map.get('edu.staff').fields[1].enums=[{value:'01',label:'在职'},{value:'02',label:'离职'}]
const rules=[{enabled:true,id:'current',aliases:['在读'],name:'在读生',sql:"s.stu_state IN ('01','04')"}]
const cases=[
 ['统计在读学生人数',['edu.students','sid','snapshot_dt','01','stu_state',"IN ('01','04')"]],
 ['按学院名称统计在读学生人数',['edu.students','org_code','edu.organizations','org_name','edu.students.org_code=edu.organizations.code']],
 ['分学年统计在读学生期末平均分',['edu.students','edu.marks','score','edu.students.sid=edu.marks.learner AND edu.students.school_year=edu.marks.term_year']],
 ['各院系在岗老师人数',['edu.staff','duty','org_name','01']],
 ['按职称汇总应发薪酬',['edu.staff','title','edu.pay','salary','edu.staff.worker_id=edu.pay.worker_id']],
 ['按考试日期统计课程的平均成绩',['edu.marks','exam_day','course_no','score']]
]
const inputs=cases.map(([topic,expected])=>{
 const standards=ruleReferences(topic,rules).filter(it=>!it.cached)
 return {topic,expected,standards,fields:standards.flatMap(it=>fieldsOf(it.rule.sql))}
})
const retrieve=snapshotRetriever(map,rows)
const lookup=(search,input)=>[...input.standards,...search(input.topic,input.fields)]
const compact=input=>planReferences(lookup(retrieve,input),{map,topic:input.topic})
const results=inputs.map(input=>{
 const {topic,expected}=input,raw=lookup(retrieve,input),plan=compact(input)
 const text=plan.refs.map(it=>it.text).join('\n')
 const missing=expected.filter(value=>!text.includes(value))
 if(missing.length)process.exitCode=1
 const size=refs=>estimateTokens(modelPrompt({},topic,'Vertica',refs))
 return {topic,raw:referenceTokens(raw),compact:plan.tokens,rawJSON:size(raw),compactJSON:size(plan.refs),missing:missing.join(', ')}
})
console.table(results)
for(const key of ['raw','compact','rawJSON','compactJSON'])console.log(key,results.reduce((sum,r)=>sum+r[key],0))
function bench(run){
 const dt=[]
 for(let i=0;i<90;i++){
  const input=inputs[i%inputs.length],start=performance.now()
  run(input)
  if(i>=18)dt.push(performance.now()-start)
 }
 dt.sort((a,b)=>a-b)
 return {median:dt[36].toFixed(2),p95:dt[68].toFixed(2)}
}
console.log('Local warm search in ms, '+map.size+' tables, '+(rows.length-map.size)+' queries')
if(previous)console.log('baseline',bench(input=>lookup((q,fields)=>previous(q,map,rows,fields),input)))
console.log('current',bench(input=>lookup(retrieve,input)))
console.log('current incl. context planning',bench(compact))
