import {tables,processText,detect} from './src/process.js'
import assert from 'node:assert/strict'
const check=(s,n)=>assert.deepEqual(tables(s).map(t=>(t.write?'W':'R')+t.name),n)
check("WITH t AS (SELECT * FROM db.raw) select * from t; select * from t",['Rdb.raw','Rt'])
check("insert overwrite table ads.sales select a.id from dwd.orders a join dim.users b on a.id=b.id",['Wads.sales','Rdwd.orders','Rdim.users'])
check("select * from (select * from a,b) x join c on x.x=c.x where s='from bad' -- from nope",['Ra','Rb','Rc'])
check("merge into a using b on a.id=b.id when matched then update set a.x=b.x",['Wa','Rb'])
check("select extract(year from dt) from foo",['Rfoo'])
check('select * from "db"."foo" join `dw.bar` b on 1=1',['Rdb.foo','Rdw.bar'])
assert.equal((await processText('select * from a;')).key,(await processText(' SELECT  * FROM a ')).key)
assert.notEqual((await processText("select 'a  b'")).key,(await processText("select 'a b'")).key)
assert.equal((await processText('{"a":}')).body,'{"a":}')
assert.equal(detect('[123](abc)'),'MD')
console.log('Tests passed')
import {analyze,catalog,context} from './src/catalog.js'
const batch=[
"CREATE TABLE IF NOT EXISTS `dwd`.`orders` (id bigint not null, amount decimal(18,2) COMMENT '实付, 元', PRIMARY KEY (id)) COMMENT='订单表' PARTITIONED BY (dt STRING COMMENT '日期')",
"ALTER TABLE dwd.orders ADD COLUMN extra varchar(42); COMMENT ON COLUMN dwd.orders.id IS '编号';",
"insert into DWD.orders select * from raw.a; insert into ads.d select * from dwd.orders; select * from unrelated",
"CREATE OR REPLACE VIEW ads.v AS WITH x AS (select * from ads.d) select * from x join dim.z on x.id=z.id"
].map(raw=>({kind:'SQL',raw})).reverse()
let m=catalog(batch),o=m.get('dwd.orders')
assert.equal(o.fields.length,4)
assert.equal(o.fields[1].type,'DECIMAL(18, 2)')
assert.equal(o.fields[0].comment,'编号')
assert.equal(o.comment,'订单表')
assert.ok(o.fields[2].partition&&o.fields[0].pk)
assert.deepEqual(context(o).upstream.map(a=>a.table),['raw.a'])
assert.deepEqual(context(o).downstream.map(a=>a.table),['ads.d'])
assert.equal(m.get('ads.v').up.size,2)
assert.equal(m.get('unrelated').down.size,0)
assert.equal(m.get('ads.v').docs.size,1)
console.log('Catalog passed')
import {retrieve} from './src/retrieve.js'
const hits=retrieve('统计每日订单金额',m,batch.map(x=>({...x,name:'订单'})))
assert.ok(hits.some(x=>x.type==='表结构'&&x.name==='dwd.orders'))
assert.ok(hits.some(x=>x.type==='表血缘'&&x.text.includes('ads.d')))
assert.ok(hits.some(x=>x.type==='历史 SQL'))
assert.deepEqual(retrieve('zzzzzz',m,batch.map(x=>({...x,name:'无'}))),[])
console.log('Local retrieval passed')
const ddl="CREATE TABLE db.staff (id INT PRIMARY KEY, xm VARCHAR(255), score DECIMAL(8,2) NOT NULL DEFAULT 0); COMMENT ON TABLE db.staff IS '员工表'; COMMENT ON COLUMN db.staff.xm IS '姓名'; CREATE PROJECTION db.staff /*+createtype(L)*/ (id,xm,score) AS SELECT id,xm,score FROM db.staff SEGMENTED BY hash(id) ALL NODES KSAFE 1; SELECT MARK_DESIGN_KSAFE(1);"
const staff=catalog([{kind:'SQL',raw:ddl}]).get('db.staff')
assert.equal(staff.columns.length,3)
assert.equal(staff.chineseName,'员工表')
assert.equal(context(staff).focus.columns[1].chineseName,'姓名')
assert.equal(staff.columns[2].nullable,false)
assert.equal(staff.columns[2].defaultValue,'0')
assert.equal(staff.columns[0].nullable,false)
console.log('Projection regression passed')
import {attachNotes,enumKey} from './src/enums.js'
const staffMap=new Map([['db.staff',staff]])
attachNotes(staffMap,{[enumKey('DB.Staff','id')]:[{value:'01',label:'在职'}]})
const res=retrieve('从员工表查询在职员工的姓名',staffMap,[])
assert.match(res[0].text,/员工表 → db.staff/)
assert.match(res[0].text,/姓名 → xm/)
assert.match(res[0].text,/在职 → id = "01"/)
assert.equal(staff.columns[0].enums[0].value,'01')
console.log('Chinese matching and enums passed')
import {excel,codeTables,values,mergeItems,migrate,resolved} from './src/codebooks.js'
const items=excel('编码\t中文含义\r\n01\t在职\r\n02\t离职\r\n01\t在职\r\n')
assert.equal(items.length,2)
assert.throws(()=>excel('01\t在职\n01\t离职'))
assert.throws(()=>excel('01\t在职\t第三列'))
const codeDDL="CREATE TABLE dim.status (id int,mc varchar(20),dm varchar(2)); COMMENT ON TABLE dim.status IS '状态码表'; INSERT INTO dim.status (dm,mc,id) VALUES ('01','在职',1),('02','离职',2);"
const def=codeTables(codeDDL)[0]
assert.equal(def.code,'dm');assert.equal(def.label,'mc')
assert.deepEqual(values(codeDDL,def),items)
assert.deepEqual(values(codeDDL.split('INSERT')[0],def),[])
const oldDB={'["a","b"]':items}
assert.deepEqual(resolved(migrate(oldDB)),oldDB)
console.log('Codebook tests passed')
import {describeSQL} from './src/progress.js'
const facts35=describeSQL("SELECT region, SUM(amount) FROM dwd.orders WHERE status='01' GROUP BY region ORDER BY region DESC")
assert.deepEqual(facts35,[['读取表','dwd.orders'],['筛选条件',"status = '01'"],['分组字段','region'],['排序方式','region DESC']])
console.log('SQL summary passed')
import {fieldsOf,ruleMatches,checkRules} from './src/standards.js'
const policy={name:'限时优惠',enabled:true,aliases:['特别优惠'],sql:"b.kind IN ('A','B','C')"}
assert.deepEqual(fieldsOf(policy.sql),['kind'])
assert.equal(ruleMatches('统计特别优惠',[policy]).length,1)
assert.equal(ruleMatches('限时优惠',[{...policy,enabled:false}]).length,0)
assert.equal(checkRules("select * from t x where x.kind in ('B','C','A')",[policy])[0].ok,true)
assert.equal(checkRules("select * from t x where x.kind in ('B','A')",[policy])[0].ok,false)
console.log('Standards passed')
import {ancestry,revisionContext} from './src/conversations.js'
const branch={parent:2,turns:[{parent:-1,request:'first'},{parent:0,request:'other branch'},{parent:0,request:'new branch'}]}
assert.deepEqual(ancestry(branch).map(t=>t.request),['first','new branch'])
assert.deepEqual(revisionContext(branch,'edited').前序需求,['first','new branch'])
assert.deepEqual(revisionContext(branch,''),{})
console.log('Conversation branch isolation passed')
import {markdownTables} from './src/mdtables.js'
import {parseTags,tagsFor} from './src/tags.js'
const mdSample='附件\r\n一、学生\r\n#\t编码\t名称\r\n1\t01\t在读\r\n二、学院\r\n序号\t参评单位\r\nA1\t人文学院'
const doc39=await processText(mdSample,'MD')
assert.equal(doc39.body.match(/^\|[- :|]+\|$/gm).length,2)
assert.equal(doc39.raw,mdSample)
assert.equal((await processText(doc39.body,'MD')).body,doc39.body)
assert.ok(markdownTables('A\tB\tC\n01\ta|b\t"跨行\n内容"').includes('a\\|b | 跨行<br>内容'))
assert.ok(markdownTables('A,B\n1,"x,y"').includes('| 1 | x,y |'))
assert.equal(markdownTables('```\nA\tB\n1\t2\n```'),'```\nA\tB\n1\t2\n```')
assert.deepEqual(parseTags('学生，报表, 学生, SQL, sql'),['学生','报表','SQL'])
assert.equal(tagsFor([{tags:['学生']},{tags:['学生','报表']}])[0][1],2)
console.log('Markdown tables and tag tests passed')
import {renderMarkdown,renderHTML} from './src/preview.js'
const mdHTML=renderMarkdown('# 标题\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | **2** |\n\n- 项目\n- [x] 完成\n\n[链接](javascript:alert(1)) <script>x</script>\n\n```\n<tag>\n```')
assert.ok(mdHTML.includes('<h1>标题</h1>'))
assert.ok(mdHTML.includes('<strong>2</strong>')&&mdHTML.includes('<table>'))
assert.ok(mdHTML.includes('<li>项目</li>')&&mdHTML.includes('☑ 完成'))
assert.ok(!mdHTML.includes('<script>')&&mdHTML.includes('&lt;script&gt;'))
assert.ok(!mdHTML.includes('href="javascript'))
assert.ok(mdHTML.includes('&lt;tag&gt;'))
assert.ok(renderHTML('<b>x</b>',s=>s.replace(/</g,'&lt;').replace(/>/g,'&gt;')).includes('&lt;b&gt;'))
console.log('Markdown and HTML preview passed')
import {checkSQL} from './src/sqlcheck.js'
const badSQL='SELECT a，b FROM t WHERE c = 1 AND'
const si=checkSQL(badSQL)
assert.ok(si.some(x=>x.message.includes('中文标点「，」')&&x.line===1&&x.col===9))
assert.ok(si.some(x=>x.message.includes('AND')&&x.start===badSQL.length-3))
assert.equal(checkSQL("SELECT a, b FROM t WHERE c = '中文，可以' -- 注释，\nAND d = 2").length,0)
assert.ok(checkSQL('SELECT a, FROM t').some(x=>x.message.includes('尾随逗号')||x.message.includes('FROM')))
assert.ok(checkSQL('SELECT a FROM t WHERE (b = 1').some(x=>x.message.includes('缺少对应的右括号')))
assert.ok(checkSQL('SELECT a FROM t JOIN u').some(x=>x.message.includes('ON')))
assert.ok(checkSQL('SELECT a FROM t WHERE a BETWEEN 1 2').some(x=>x.message.includes('BETWEEN')))
assert.ok(checkSQL('SELECT a == b FROM t').some(x=>x.message.includes('==')))
assert.ok(checkSQL('INSERT INTO t (a,b) VALUES (1,2,3)').some(x=>x.message.includes('不一致')))
assert.ok(checkSQL('SELECT a FROM t WHERE b = 1；').some(x=>x.message.includes('「；」')))
const okSQL="SELECT a, CASE WHEN b=1 THEN 'x' ELSE 'y' END AS c FROM t LEFT JOIN u ON t.id=u.id AND u.dt BETWEEN '2024-01-01' AND '2024-02-01' WHERE t.id NOT IN (SELECT id FROM z) ORDER BY a DESC LIMIT 10 OFFSET 2"
assert.equal(checkSQL(okSQL).length,0)
console.log('SQL validation passed')
import {tableReference,docKind} from './src/retrieve.js'
const mdRows=[
 {kind:'MD',id:'m1',name:'SQL编写规范',tags:['规范'],body:'---\ntype: spec\n---\n# SQL 编写规范\n所有查询必须带 dt 分区条件，金额使用 amount 字段。',time:1},
 {kind:'MD',id:'m2',name:'学生数据说明',tags:[],body:'# 学生数据说明\n本科生与研究生通过 xslbm 区分，学号字段为 xh。',time:2},
 {kind:'MD',id:'m3',name:'取数技能',tags:['技能'],body:'---\nname: 取数技能\ndescription: 按学院统计人数\n---\n步骤：先按 zzjgdm 分组，再统计人数。',time:3}
]
assert.equal(docKind(mdRows[0]),'规范文档')
assert.equal(docKind(mdRows[1]),'说明文档')
assert.equal(docKind(mdRows[2]),'技能')
const mdMap=catalog([{kind:'SQL',raw:"CREATE TABLE db.m (id INT, nm VARCHAR(8), xslbm VARCHAR(8), xh VARCHAR(8), amount INT, dt DATE, zzjgdm VARCHAR(8)); COMMENT ON TABLE db.m IS '学生人数表';"}])
const mdHits=retrieve('统计各学院学生人数',mdMap,[...mdRows],[])
assert.equal(mdHits[0].type,'技能')
assert.ok(mdHits.some(x=>x.type==='规范文档'&&x.name==='SQL编写规范'&&x.text.includes('dt 分区条件')))
assert.ok(mdHits.some(x=>x.type==='说明文档'&&x.name==='学生数据说明'))
assert.ok(mdHits.findIndex(x=>x.type==='技能')<mdHits.findIndex(x=>x.type==='表结构'))
const noMd=retrieve('统计各学院学生人数',mdMap,[mdRows[1]],[])
assert.ok(noMd.some(x=>x.type==='说明文档'))
assert.ok(!retrieve('完全无关的词组',mdMap,[mdRows[1]],[]).some(x=>x.type==='说明文档'))
console.log('MD doc and skill reference passed')
const projRows=[
 {kind:'SQL',raw:'CREATE TABLE db.t (id INT, name VARCHAR(8));'},
 {kind:'SQL',raw:'CREATE PROJECTION db.p AS SELECT id FROM db.t; CREATE PROJECTION db.t AS SELECT id FROM db.t;'}
]
const pm=catalog(projRows)
assert.ok(pm.has('db.t'))
assert.equal(pm.get('db.t').fields.length,2)
assert.ok(!pm.has('db.p'))
const many=[{kind:'SQL',raw:Array.from({length:12},(_,i)=>`CREATE TABLE db.m${i} (id INT, nm VARCHAR(8));`).join(' ')}]
const mm=catalog(many)
const mh=retrieve(Array.from({length:12},(_,i)=>`db.m${i} nm`).join(' '),mm,[])
const structures=mh.filter(x=>x.type==='表结构')
assert.equal(structures.length,10)
assert.ok(structures.every(x=>x.text.includes('nm')))
assert.ok(tableReference(mm.get('db.m0')).text.includes('物理表 db.m0'))
assert.ok(tableReference(mm.get('db.m0')).text.includes('nm'))
console.log('Table selection and dictionary projection exclusion passed')
import {manualReference} from './src/retrieve.js'
const focusRef=manualReference(mm.get('db.m0'))
assert.equal(focusRef.manual,true)
assert.equal(focusRef.name,'db.m0')
assert.ok(focusRef.preview.includes('2 个字段'))
assert.ok(focusRef.text.includes('nm'))
assert.deepEqual(retrieve('unrelated_keyword',mm,[]),[])
assert.ok(retrieve('db.m1 nm',mm,[]).some(x=>x.type==='表结构'&&x.name==='db.m1'))
console.log('On-demand manual reference passed')
import {ruleReferences} from './src/standards.js'
const schoolRule={id:'school',name:'正常在校学生',aliases:['正常在校生'],enabled:true,sql:"b.ryztmc in ('在读','取得学籍')"}
const schoolRefs=q=>ruleReferences(q,[schoolRule,{...schoolRule,id:'off',enabled:false}])
assert.equal(schoolRefs('').length,1)
assert.ok(schoolRefs('')[0].cached)
for(const q of ['统计正常在校学生','正常在校生人数'])assert.equal(schoolRefs(q)[0].cached,false)
for(const q of ['统计在校生人数','在校学生'])assert.ok(schoolRefs(q)[0].suggested&&schoolRefs(q)[0].cached)
const schoolMap=catalog([{kind:'SQL',raw:'CREATE TABLE db.x (ryztmc varchar(30))'}])
assert.equal(retrieve('',schoolMap,[],fieldsOf(schoolRule.sql))[0].name,'db.x')
console.log('Standard references and linked tables passed')
import {dictionaryEntry} from './src/catalog.js'
// Non-table DDL must not crash archive navigation: no dictionary entry,
// so app.js select() falls back to the plain detail view.
for(const sql of [
 'CREATE PROJECTION db.p AS SELECT id FROM db.t',
 'CREATE INDEX idx1 ON db.t(id)',
 'CREATE UNIQUE INDEX IF NOT EXISTS idx2 ON sch.tbl(col1)',
 'CREATE SEQUENCE seq1 START 1',
 'CREATE FUNCTION f1() RETURNS INT AS $$ SELECT 1 $$',
 'GRANT SELECT ON TABLE g1 TO role1',
 'CREATE SCHEMA myschema'
]){
 const row={kind:'SQL',raw:sql}
 const m=catalog([row])
 assert.equal(dictionaryEntry(m,row.analysis),null,sql)
}
{
 // Mixed definitions: navigation picks the first real table/view entry.
 const row={kind:'SQL',raw:'CREATE PROJECTION db.p AS SELECT id FROM db.t; CREATE TABLE db.real(id INT COMMENT \'编号\'); CREATE INDEX i1 ON db.real(id)'}
 const m=catalog([row])
 assert.equal(dictionaryEntry(m,row.analysis).name,'db.real')
 assert.ok(!m.has('db.p')&&!m.has('i1'))
 assert.deepEqual(row.analysis.refs.map(r=>(r.write?'W':'R')+r.name),['Rdb.t','Wdb.real','Rdb.real'])
}
console.log('Non-table DDL archive regression passed')
// --- Multi-dataset SQL: many statements, lineage isolated per statement ---
{
 const sql=[
  "CREATE TABLE a.x(id INT COMMENT '编号',nm VARCHAR(9)) COMMENT='甲表'",
  "CREATE TABLE b.y(id INT)",
  "CREATE TEMP TABLE tmp1(id INT)",
  "CREATE VIEW v1 AS SELECT * FROM a.x JOIN b.y ON a.x.id=b.y.id",
  "INSERT INTO t1 SELECT * FROM s1",
  "INSERT INTO t2 SELECT * FROM s2 JOIN s3 ON s2.id=s3.id",
  "CREATE TABLE t3 AS SELECT * FROM s4",
  "CREATE TABLE n2 LIKE a.x"
 ].join(';\n')
 const row={kind:'SQL',raw:sql},m=catalog([row]),a=row.analysis
 assert.equal(a.datasets.length,8)
 assert.deepEqual(a.datasets.map(d=>d.writes),[['a.x'],['b.y'],['tmp1'],['v1'],['t1'],['t2'],['t3'],['n2']])
 assert.deepEqual(a.datasets[5].reads,['s2','s3'])
 assert.deepEqual(a.edges,[['a.x','v1'],['b.y','v1'],['s1','t1'],['s2','t2'],['s3','t2'],['s4','t3'],['a.x','n2']])
 assert.equal(m.get('a.x').comment,'甲表')
 assert.equal(m.get('a.x').fields[0].comment,'编号')
 assert.deepEqual(m.get('n2').fields.map(f=>f.name),['id','nm']) // LIKE copies known fields
 assert.deepEqual([...m.get('v1').up.keys()].map(e=>e.name).sort(),['a.x','b.y'])
 assert.ok(m.get('tmp1').docs.has(row))
}
{
 // Set operations, CTEs (chain/recursive/column list/shadowing), nesting,
 // comma joins and every JOIN flavour.
 const refsOf=s=>analyze(s).refs.map(r=>(r.write?'W':'R')+r.name)
 assert.deepEqual(refsOf('SELECT * FROM a UNION ALL SELECT * FROM b EXCEPT SELECT * FROM c INTERSECT SELECT * FROM d'),['Ra','Rb','Rc','Rd'])
 assert.deepEqual(refsOf('WITH a AS (SELECT * FROM real1), b(x,y) AS (SELECT * FROM a JOIN real2 ON 1=1) SELECT * FROM b JOIN real3 ON 1=1'),['Rreal1','Rreal2','Rreal3'])
 assert.deepEqual(refsOf('WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM r JOIN base ON 1=1) SELECT * FROM r'),['Rbase'])
 assert.deepEqual(refsOf('WITH orders AS (SELECT * FROM raw_orders) SELECT * FROM orders'),['Rraw_orders'])
 assert.deepEqual(refsOf('SELECT * FROM (SELECT * FROM inner1 JOIN inner2 ON 1=1) x JOIN outer1 ON 1=1, comma1, comma2'),['Rinner1','Rinner2','Router1','Rcomma1','Rcomma2'])
 assert.deepEqual(refsOf('SELECT * FROM a LEFT JOIN b ON 1=1 CROSS JOIN c NATURAL JOIN d FULL OUTER JOIN e ON 1=1, LATERAL (SELECT * FROM lat1) l'),['Ra','Rb','Rc','Rd','Re','Rlat1'])
 assert.deepEqual(refsOf('SELECT * FROM a JOIN b USING (id) JOIN c USING (id)'),['Ra','Rb','Rc'])
 assert.deepEqual(refsOf('SELECT * FROM a WHERE id IN (SELECT id FROM b WHERE x IN (SELECT x FROM c))'),['Ra','Rb','Rc'])
 assert.deepEqual(refsOf('WITH s AS (SELECT * FROM src) INSERT INTO tgt SELECT * FROM s'),['Rsrc','Wtgt'])
}
{
 // Writes: UPDATE..FROM / DELETE USING / DELETE alias / MERGE / REPLACE / COPY.
 const a=analyze([
  'UPDATE t SET x=1 FROM src WHERE t.id=src.id',
  'DELETE FROM d USING u WHERE d.id=u.id',
  'DELETE d2 FROM d2 JOIN j ON d2.id=j.id',
  'MERGE INTO tgt USING src2 ON tgt.id=src2.id WHEN MATCHED THEN UPDATE SET x=1',
  'REPLACE INTO rt SELECT * FROM rs',
  'COPY cp FROM STDIN'
 ].join(';\n'))
 assert.deepEqual(a.datasets.map(d=>[d.writes,d.reads]),[
  [['t'],['src']],[['d'],['u']],[['d2'],['j']],[['tgt'],['src2']],[['rt'],['rs']],[['cp'],[]]
 ])
 assert.deepEqual(a.edges,[['src','t'],['u','d'],['j','d2'],['src2','tgt'],['rs','rt']])
}
{
 // Multi-name DDL, ALTER/COMMENT, quoted identifiers, string/comment traps.
 const a=analyze('DROP TABLE IF EXISTS a, b.c, d; TRUNCATE TABLE e, f; DROP VIEW v1, v2')
 assert.deepEqual(a.defs.map(d=>d.action+'/'+d.kind+'/'+d.name),
  ['drop/table/a','drop/table/b.c','drop/table/d','truncate/table/e','truncate/table/f','drop/view/v1','drop/view/v2'])
 const row={kind:'SQL',raw:"CREATE TABLE a.x(id INT); ALTER TABLE a.x ADD COLUMN c INT COMMENT '新列', RENAME COLUMN c TO cc; COMMENT ON TABLE a.x IS '甲'; COMMENT ON COLUMN a.x.cc IS '列'"}
 const m=catalog([row])
 assert.deepEqual(m.get('a.x').fields.map(f=>f.name+':'+f.comment),['id:','cc:列'])
 assert.equal(m.get('a.x').comment,'甲')
 assert.deepEqual(analyze('SELECT * FROM "My Schema"."Order Table" JOIN `dw`.`bar` ON 1=1 JOIN [dbo].[Users] ON 1=1').refs.map(r=>r.name),
  ['My Schema.Order Table','dw.bar','dbo.Users'])
 const trapped=analyze("INSERT INTO t VALUES ('a; DROP TABLE x; -- nope'); SELECT $$x;from fake$$ FROM real_dollar WHERE y=';from nah' /* ; from nope */ -- ; from nah\n")
 assert.deepEqual(trapped.datasets.length,2)
 assert.deepEqual(trapped.refs.map(r=>(r.write?'W':'R')+r.name),['Wt','Rreal_dollar'])
 const renamed=catalog([{kind:'SQL',raw:"CREATE TABLE old_t(id INT COMMENT '编号'); ALTER TABLE old_t RENAME TO new_t; RENAME TABLE p TO q, r TO s"}])
 assert.deepEqual(renamed.get('new_t').fields.map(f=>f.name),['id'])
 assert.equal(renamed.get('old_t').dropped,true)
 assert.ok(renamed.has('q')&&renamed.has('s'))
 const types=analyze("CREATE TABLE t(a INT CHECK (a < 10), b MAP<STRING,INT>, c ARRAY<STRING>, d INT, CONSTRAINT pk PRIMARY KEY(a))")
 assert.deepEqual(types.defs[0].fields.map(f=>f.name),['a','b','c','d'])
 assert.equal(types.defs[0].fields[1].type,'MAP<STRING, INT>')
}
console.log('Multi-dataset SQL parsing passed')
// --- Large SQL stress: hundreds of datasets, counts verified, timed ---
{
 const parts=[]
 for(let i=0;i<300;i++)parts.push(`CREATE TABLE db.t${i}(id BIGINT COMMENT '编号',nm VARCHAR(50),amt DECIMAL(18,2),dt STRING) COMMENT '表${i}'`)
 for(let i=0;i<300;i++)parts.push(`INSERT INTO ads.o${i} SELECT a.id FROM dwd.a${i} a JOIN dim.b${i} b ON a.id=b.id JOIN dim.c${i} c ON a.id=c.id WHERE a.dt='2026-01-01'`)
 parts.push('SELECT * FROM u0'+Array.from({length:99},(_,i)=>` UNION ALL SELECT * FROM u${i+1}`).join(''))
 const big=parts.join(';\n')
 const t0=performance.now()
 const row={kind:'SQL',raw:big},m=catalog([row]),a=row.analysis
 const ms=Math.round(performance.now()-t0)
 assert.equal(a.datasets.length,601)
 assert.equal(a.defs.length,300)
 assert.equal(a.edges.length,900)
 assert.equal(a.refs.length,1600)
 assert.equal(m.size,1600)
 assert.equal(m.get('db.t299').fields.length,4)
 assert.equal(m.get('db.t299').comment,'表299')
 assert.equal(a.datasets[600].reads.length,100)
 assert.ok(ms<5000,'large SQL analysis too slow: '+ms+'ms')
 console.log('Large SQL stress passed ('+big.length+' chars, 601 datasets, '+ms+' ms)')
}
{
 // Oversized SQL skips the formatter but still parses references.
 const chunk='INSERT INTO ads.big SELECT a.id FROM dwd.src a JOIN dim.d b ON a.id=b.id WHERE a.dt=\'2026-01-01\';\n'
 const big=chunk.repeat(Math.ceil(160000/chunk.length))
 const r=await processText(big,'SQL')
 assert.ok(big.length>150000)
 assert.equal(r.body,big.trim())
 assert.ok(r.tips.some(t=>t.includes('跳过格式化')))
 assert.deepEqual(r.refs.map(x=>(x.write?'W':'R')+x.name),['Wads.big','Rdwd.src','Rdim.d'])
 console.log('Oversized SQL formatter guard passed ('+big.length+' chars)')
}
import {referenceChars,selectWithinLimit} from './src/retrieve.js'
{
 assert.equal(referenceChars([]),0)
 assert.equal(referenceChars([{text:'abc'},{text:'de'}]),5)
 const exact=[{text:'x'.repeat(30000)},{text:'y'.repeat(30000)}]
 // 默认不限制：全部保留
 assert.equal(selectWithinLimit(exact).length,2)
 assert.equal(selectWithinLimit([{text:'x'.repeat(60001)}]).length,1)
 // 显式字符上限仍按前缀语义
 assert.equal(selectWithinLimit(exact,60000).length,2)
 assert.equal(selectWithinLimit([{text:'x'.repeat(30000)},{text:'y'.repeat(30001)}],60000).length,1)
 assert.deepEqual(selectWithinLimit([{text:'x'.repeat(50000)},{text:'y'.repeat(20000)},{text:'z'.repeat(5000)}],60000).map(x=>x.text.length),[50000])
 console.log('Reference size helpers passed')
}
import {estimateTokens,referenceTokens,selectWithinBudget,REFERENCE_TOKEN_WARN,recordFeedback,retrievalCacheStats} from './src/retrieve.js'
// --- 4.3 教育同义词：口语说法命中学院/教职工/在职/薪酬，本科生不误召研究生 ---
const eduRows=[{kind:'SQL',name:'字典',raw:`
CREATE TABLE dwd.teacher_basic (teacher_id BIGINT COMMENT '职工号', xm VARCHAR(50) COMMENT '姓名', org_id BIGINT COMMENT '所在单位编号', org_name VARCHAR(100) COMMENT '所在学院', zcmc VARCHAR(50) COMMENT '职称名称', dt STRING COMMENT '日期') COMMENT '教职工基本信息';
CREATE TABLE dwd.teacher_status (teacher_id BIGINT COMMENT '职工号', zt VARCHAR(10) COMMENT '在职状态', dt STRING COMMENT '日期') COMMENT '教职工状态';
CREATE TABLE dwd.salary (teacher_id BIGINT COMMENT '职工号', yfxc DECIMAL(12,2) COMMENT '应发薪酬', dt STRING COMMENT '日期') COMMENT '薪酬发放明细';
CREATE TABLE dwd.undergrad (student_id BIGINT COMMENT '学号', xm VARCHAR(50) COMMENT '姓名', major_name VARCHAR(100) COMMENT '专业名称') COMMENT '本科生基本信息';
CREATE TABLE dwd.grad (student_id BIGINT COMMENT '学号', xm VARCHAR(50) COMMENT '姓名', mentor VARCHAR(50) COMMENT '指导教师') COMMENT '研究生基本信息';
`}]
const eduMap=catalog(eduRows)
eduMap.get('dwd.teacher_status').fields[1].enums=[{value:'01',label:'在职'},{value:'02',label:'离职'}]
{
 const tablesOf=q=>retrieve(q,eduMap,eduRows).filter(x=>x.type==='表结构')
 const onDuty=tablesOf('每个院系现在有多少老师在岗')
 assert.ok(onDuty.slice(0,3).some(x=>x.name==='dwd.teacher_basic'),'院系/老师应命中教职工表')
 assert.ok(onDuty.slice(0,3).some(x=>x.name==='dwd.teacher_status'),'在岗应命中在职状态表')
 assert.ok(onDuty.some(x=>x.reasons?.some(r=>r.includes('学院←院系')||r.includes('在职←在岗'))),'应给出同义词命中理由')
 assert.ok(onDuty[0].preview.includes('命中'),'preview 应显示命中理由')
 const pay=tablesOf('不同职称老师的薪资中位数')
 assert.equal(pay[0].name,'dwd.salary','薪资应优先命中薪酬表')
 assert.ok(pay[0].reasons.some(r=>r.includes('薪酬←薪资')))
 assert.ok(!tablesOf('本科生按专业分布').some(x=>x.name==='dwd.grad'),'本科生不应误召研究生表')
 assert.equal(tablesOf('研究生导师名单')[0].name,'dwd.grad')
 console.log('Education synonyms passed')
}
// --- 4.3 字段裁剪：100 字段表只发送相关+键字段，枚举截断注明 ---
{
 const cols=["id BIGINT PRIMARY KEY COMMENT '编号'","org_id BIGINT COMMENT '单位编号'",
  "org_name VARCHAR(100) COMMENT '所在学院'","salary_amt DECIMAL(12,2) COMMENT '薪酬金额'",
  "zt VARCHAR(10) COMMENT '在职状态'","dt STRING COMMENT '日期'","secret_col VARCHAR(50) COMMENT '机密备注'"]
 for(let i=cols.length;i<100;i++)cols.push(`f${i} VARCHAR(50) COMMENT '无关字段${i}'`)
 const wideRows=[{kind:'SQL',name:'宽表',raw:`CREATE TABLE dwd.wide (${cols.join(',')}) COMMENT '教职工宽表'`}]
 const wideMap=catalog(wideRows)
 wideMap.get('dwd.wide').fields.find(f=>f.name==='zt').enums=
  [{value:'01',label:'在职'},...Array.from({length:19},(_,i)=>({value:String(i+2).padStart(2,'0'),label:'含义'+(i+2)}))]
 const hit=retrieve('在职老师按学院汇总薪资',wideMap,wideRows).find(x=>x.name==='dwd.wide')
 assert.ok(hit,'宽表应被命中')
 assert.ok(hit.text.includes('salary_amt')&&hit.text.includes('org_name'),'相关字段应发送')
 assert.ok(hit.text.includes('org_id')&&hit.text.includes('id '),'键字段应发送')
 assert.ok(!hit.text.includes('secret_col')&&!hit.text.includes('f99'),'无关字段不应发送')
 const pruned=hit.text.match(/裁剪 (\d+)\/100/)
 assert.ok(pruned&&Number(pruned[1])<=40,'应注明裁剪 X/100 且不超过核心表上限')
 assert.ok(hit.text.includes('在职')&&hit.text.includes('枚举共 20 个，已截断'),'枚举匹配优先并注明截断')
 assert.ok(!hit.text.includes('含义20'),'超出上限的枚举值不应发送')
 console.log('Field pruning passed')
}
// --- 4.3 token 预算打包 ---
{
 assert.equal(REFERENCE_TOKEN_WARN,80000)
 assert.equal(estimateTokens(''),0)
 assert.equal(estimateTokens('学院'),2)
 assert.equal(estimateTokens('abcd'),1)
 assert.equal(estimateTokens('学院abcd'),3)
 assert.equal(referenceTokens([{text:'学院'},{text:'abcd'}]),3)
 // 默认不限制：全部保留
 assert.equal(selectWithinBudget([{text:'学'.repeat(30000)},{text:'学'.repeat(30000)},{text:'学'.repeat(30000)}]).length,3)
 // 显式 token 预算：装不下可跳过继续小项（区别于 selectWithinLimit 的前缀语义）
 const skipped=selectWithinBudget([{text:'学'.repeat(15000)},{text:'学'.repeat(10000)},{text:'学'.repeat(4000)}],20000)
 assert.deepEqual(skipped.map(x=>x.text.length),[15000,4000])
 // 显式字符上限同时生效
 const charCapped=selectWithinBudget([{text:'a'.repeat(50000)},{text:'b'.repeat(20000)},{text:'c'.repeat(5000)}],{tokenBudget:999999,charBudget:60000})
 assert.deepEqual(charCapped.map(x=>x.text.length),[50000,5000])
 console.log('Token budget passed')
}
// --- 4.3 反馈加权与 recordFeedback 修剪 ---
{
 const fbRows=[{kind:'SQL',name:'字典',raw:`
  CREATE TABLE dwd.teacher_a (teacher_id BIGINT COMMENT '职工号', xm VARCHAR(50) COMMENT '教师姓名') COMMENT '教师信息';
  CREATE TABLE dwd.teacher_b (teacher_id BIGINT COMMENT '职工号', xm VARCHAR(50) COMMENT '教师姓名') COMMENT '教师信息';`}]
 const fbMap=catalog(fbRows)
 const before=retrieve('老师名单',fbMap,fbRows).filter(x=>x.type==='表结构')
 assert.equal(before[0].name,'dwd.teacher_a')
 const feedback=recordFeedback(null,{query:'老师名单',added:['dwd.teacher_b'],removed:['dwd.teacher_a'],time:1000})
 assert.equal(feedback.tables['dwd.teacher_b'].added,1)
 assert.equal(feedback.terms['老师']['dwd.teacher_b'],1)
 const after=retrieve('老师名单',fbMap,fbRows,[],feedback).filter(x=>x.type==='表结构')
 assert.equal(after[0].name,'dwd.teacher_b','反馈应改变排名')
 assert.ok(after[0].reasons.includes('曾手动选用'))
 assert.ok(Array.isArray(retrieve('老师名单',fbMap,fbRows,[],{tables:'x',terms:42})),'损坏反馈不应崩溃')
 // 纯函数：不修改入参；计数封顶
 const snapshot=JSON.stringify(feedback)
 let capped=feedback
 for(let i=0;i<30;i++)capped=recordFeedback(capped,{query:'老师名单',added:['dwd.teacher_b'],time:2000+i})
 assert.equal(JSON.stringify(feedback),snapshot)
 assert.equal(capped.tables['dwd.teacher_b'].added,20)
 assert.equal(capped.terms['老师']['dwd.teacher_b'],20)
 // 规模修剪：表 <=500，term 关联 <=2000
 const manyTables={version:1,tables:{},terms:{}}
 for(let i=0;i<600;i++)manyTables.tables['db.t'+i]={added:1,removed:0,kept:0,last:i}
 assert.ok(Object.keys(recordFeedback(manyTables,{query:'老师',added:['db.new'],time:9999}).tables).length<=500)
 const manyTerms={version:1,tables:{},terms:{}}
 for(let i=0;i<2100;i++)manyTerms.terms['词'+i]={[ 'db.t'+i ]:1}
 const trimmed=recordFeedback(manyTerms,{query:'老师',added:['db.new'],time:9999})
 assert.ok(Object.values(trimmed.terms).reduce((n,a)=>n+Object.keys(a).length,0)<=2000)
 console.log('Feedback weighting passed')
}
// --- 4.3 索引性能、缓存与 rows 变化失效 ---
{
 const ddl=Array.from({length:1000},(_,i)=>
  `CREATE TABLE db.t${i} (id BIGINT COMMENT '编号', teacher_name VARCHAR(50) COMMENT '教师姓名', org_name VARCHAR(100) COMMENT '所在学院', salary_amt DECIMAL(12,2) COMMENT '薪酬金额', dt STRING COMMENT '日期') COMMENT '教师表${i}'`).join(';\n')
 const bigRows=[{kind:'SQL',name:'千表字典',raw:ddl}]
 const bigMap=catalog(bigRows)
 const stats0=retrievalCacheStats()
 const t0=performance.now()
 const first=retrieve('各学院老师薪资',bigMap,bigRows)
 const firstMs=performance.now()-t0
 assert.ok(first.some(x=>x.type==='表结构'))
 assert.ok(firstMs<5000,'1000 表首次检索（含建索引）过慢: '+Math.round(firstMs)+'ms')
 const stats1=retrievalCacheStats()
 assert.equal(stats1.builds,stats0.builds+1,'首次应建索引')
 const t1=performance.now()
 retrieve('各学院老师薪资',bigMap,bigRows)
 const secondMs=performance.now()-t1
 const stats2=retrievalCacheStats()
 assert.equal(stats2.builds,stats1.builds,'二次查询应走缓存不重建')
 assert.ok(stats2.hits>stats1.hits)
 assert.ok(secondMs<1000,'二次查询过慢: '+Math.round(secondMs)+'ms')
 // rows 变化使索引失效：新增历史 SQL 后应能命中
 const noHistory=retrieve('紫微星老师统计',eduMap,[])
 assert.ok(!noHistory.some(x=>x.type==='历史 SQL'))
 const withHistory=retrieve('紫微星老师统计',eduMap,
  [{kind:'SQL',name:'紫微星老师统计',raw:'SELECT teacher_id FROM dwd.teacher_basic',analysis:{queries:['dwd.teacher_basic']}}])
 assert.ok(withHistory.some(x=>x.type==='历史 SQL'&&x.name==='紫微星老师统计'),'rows 变化后应重建索引')
 console.log('Index performance passed (1000 tables, build+query '+Math.round(firstMs)+' ms, cached query '+Math.round(secondMs)+' ms)')
}
// --- 4.4 SQL 拆分：只拆 SELECT / CTE 查询 ---
import {splitSQLGroups,splitSQLStatements,shouldSplitSQL,planSQLSplit,sqlStatementCount,splitSQLQueries} from './src/catalog.js'
{
 // 多条 SELECT/CTE：每条完整查询一段（CTE 整体一条、嵌套子查询不拆）
 const sql=[
  "-- 查询一：明细",
  "SELECT * FROM dw.a WHERE id IN (SELECT id FROM dw.b);",
  "/* 查询二 */",
  "WITH x AS (SELECT * FROM dw.c), y AS MATERIALIZED (SELECT * FROM x JOIN dw.d ON 1=1)",
  "SELECT * FROM y UNION ALL SELECT * FROM dw.e;"
 ].join('\n')
 const parts=planSQLSplit(sql)
 assert.equal(parts.length,2)
 assert.ok(parts[0].text.startsWith('-- 查询一')&&parts[0].text.includes('IN (SELECT id FROM dw.b)'))
 assert.ok(parts[1].text.startsWith('/* 查询二 */')&&parts[1].text.includes('WITH x AS')&&parts[1].text.includes('UNION ALL SELECT * FROM dw.e'))
 assert.equal(parts[0].statements,1)
 assert.equal(sqlStatementCount(sql),2)
 // DDL、COMMENT 等不拆：整段保留
 const comments=Array.from({length:31},(_,i)=>"COMMENT ON COLUMN ads.t.c"+i+" IS '列"+i+"';").join('\n')
 assert.deepEqual(splitSQLQueries(comments),[])
 assert.equal(planSQLSplit(comments),null)
 const ddl="CREATE TABLE dw.dim_user (id INT COMMENT '编号;分号');\nCOMMENT ON TABLE dw.dim_user IS '用户表';\nCOMMENT ON COLUMN dw.dim_user.id IS '编号';"
 assert.equal(planSQLSplit(ddl),null)
 // 单条 SELECT 及嵌套、DDL+单条 SELECT 不拆
 assert.equal(planSQLSplit('SELECT * FROM dw.a WHERE EXISTS (SELECT 1 FROM dw.b);'),null)
 assert.equal(planSQLSplit("CREATE TABLE dw.x (id INT);\nSELECT * FROM dw.x;"),null)
 // 混合：多条 SELECT 才拆，非查询语句并入相邻查询片段，不单独成片段
 const mixed="SET search_path=dw;\nINSERT INTO dw.t SELECT * FROM dw.s;\nSELECT * FROM dw.t WHERE note='a;b';\nUSE dw;\nWITH q AS (SELECT * FROM dw.u) SELECT * FROM q;\nANALYZE dw.t;"
 const mp=planSQLSplit(mixed)
 assert.equal(mp.length,2)
 assert.ok(mp[0].text.startsWith('SET search_path=dw;')&&mp[0].text.includes('INSERT INTO dw.t')&&mp[0].text.includes('SELECT * FROM dw.t'))
 assert.ok(mp[1].text.includes('WITH q AS')&&mp[1].text.includes('ANALYZE dw.t;'))
 // 仅 INSERT / CTAS 不拆（即使多条）
 const dml="INSERT INTO dw.a SELECT * FROM dw.s; INSERT INTO dw.b SELECT * FROM dw.a; CREATE TABLE dw.c AS SELECT * FROM dw.b;"
 assert.equal(planSQLSplit(dml),null)
 // 函数体美元引号内分号不误切
 const fn="CREATE FUNCTION dw.f() RETURNS INT AS $$ SELECT 1; SELECT 2 $$; SELECT * FROM dw.a; SELECT * FROM dw.b;"
 assert.equal(sqlStatementCount(fn),3)
 const fp=planSQLSplit(fn)
 assert.equal(fp.length,2)
 assert.ok(fp[0].text.includes('$$ SELECT 1; SELECT 2 $$'))
 // 单条纯查询：splitSQLQueries 有 1 段，plan 不拆；无查询返回空
 assert.equal(splitSQLQueries('SELECT * FROM dw.a;').length,1)
 assert.equal(splitSQLQueries('SET a=1; USE dw;').length,0)
 assert.equal(shouldSplitSQL([1,2],3),true)
 assert.equal(splitSQLGroups('SELECT * FROM dw.a; SELECT * FROM dw.b;').length,2)
 assert.equal(splitSQLStatements(ddl).length,0)
 console.log('SQL split groups passed')
}
import {buildVectorIndex,vectorScores,VECTOR_DIM} from './src/vector.js'
const vIndex=buildVectorIndex(['学生成绩统计说明 本科生与研究生平均成绩','教师薪资发放表 在职老师工资','留学生招生名单 外国人'])
const vq=vectorScores(vIndex,'学生考试成绩')
assert.equal(vIndex.dim,VECTOR_DIM)
assert.ok(vq[0]>vq[1]&&vq[0]>vq[2])
assert.ok(vq.every(x=>x>=0&&x<=1))
assert.ok(vectorScores(vIndex,'').every(x=>x===0))
const vHits=retrieve('本科生考试成绩汇总',catalog([]),[
 {kind:'MD',id:'v1',name:'成绩统计文档',tags:[],body:'本科生与研究生课程考试成绩按学期汇总，平均分与不及格情况。',time:1},
 {kind:'MD',id:'v2',name:'校园生活说明',tags:[],body:'校园地图与食堂开放时间，宿舍入住流程。',time:2}
],[])
const vTop=vHits.find(x=>x.name==='成绩统计文档')
assert.ok(vTop&&vTop.preview.includes('向量相似'))
console.log('Local vector hybrid retrieval passed')
import {lineageDirective,applyLineage} from './src/catalog.js'
assert.deepEqual(lineageDirective('-- 下游表：ads.x'),{downstream:['ads.x']})
assert.deepEqual(lineageDirective('-- @upstream: raw.a, raw.b\n-- @downstream: ods.c'),{upstream:['raw.a','raw.b'],downstream:['ods.c']})
assert.equal(lineageDirective('SELECT 1'),null)
assert.deepEqual(applyLineage(analyze('SELECT * FROM raw.a'),{downstream:['ads.b']}).edges,[['raw.a','ads.b']])
const lr1={id:'l1',kind:'SQL',name:'ODS 抽取',raw:'-- @upstream: raw.raw_student, raw.raw_dept\n-- @downstream: ods.ods_student\nSELECT * FROM raw.raw_student;',time:2}
const lr2={id:'l2',kind:'SQL',name:'DWD 汇总',raw:'-- 上游表：ods.ods_student\n-- 下游表：dwd.dwd_student\nSELECT * FROM ods.ods_student;',time:1}
const lr3={id:'l3',kind:'SQL',name:'无下游查询',raw:'SELECT * FROM dwd.dwd_student;',time:3}
const lmap=catalog([lr1,lr2,lr3],{l3:{upstream:['dwd.dwd_student'],downstream:['ads.ads_student']}})
assert.ok(lmap.get('ods.ods_student').up.has(lmap.get('raw.raw_student')))
assert.ok(lmap.get('raw.raw_dept').down.has(lmap.get('ods.ods_student')))
assert.ok(lmap.get('ods.ods_student').down.has(lmap.get('dwd.dwd_student')))
assert.ok(lmap.get('dwd.dwd_student').down.has(lmap.get('ads.ads_student')))
assert.ok(lmap.get('dwd.dwd_student').up.has(lmap.get('ods.ods_student')))
assert.equal(lmap.get('ods.ods_student').sql.size,2)
assert.equal(lmap.get('ads.ads_student').docs.size,0)
assert.deepEqual(lr1.analysis.edges,[['raw.raw_student','ods.ods_student'],['raw.raw_dept','ods.ods_student']])
console.log('ETL lineage directives and overrides passed')
import {lineageGraph} from './src/lineageModel.js'
import {NODE,COLUMN} from './src/lineageGeometry.js'
import {sqlSteps,queryDiagram,tableDiagram,connectionPath,tracePaths} from './src/diagram.js'
{
 const mk=(name,up=[],down=[])=>({name,up:new Map(up.map(u=>[u,new Set()])),down:new Map(down.map(d=>[d,new Set()])),sql:new Set(),docs:new Set(),fields:[],comment:'',chineseName:''})
 const a=mk('raw.a'),b=mk('ods.b'),c=mk('dwd.c'),d=mk('ads.d')
 for(const [from,to] of [[a,b],[b,c],[c,d]]){from.down.set(to,new Set());to.up.set(from,new Set())}
 const map=new Map([a,b,c,d].map(e=>[e.name,e]))
 const g=lineageGraph(b,{depth:3,direction:'both'})
 assert.equal(g.tableCount,4);assert.equal(g.edgeCount,3);assert.equal(g.edges.length,3)
 assert.equal(g.nodes.find(n=>n.entry===a).x,-COLUMN)
 assert.equal(g.nodes.find(n=>n.entry===b).x,0)
 assert.equal(g.nodes.find(n=>n.entry===c).x,COLUMN)
 const row={id:'r1',name:'q',raw:'',analysis:{datasets:[{reads:['raw.a','ods.b'],writes:['dwd.c']}]}}
 assert.equal(sqlSteps(row).length,1)
 const q=queryDiagram(row,sqlSteps(row)[0],map,new Set())
 assert.equal(q.nodes.find(n=>n.id==='sql:r1').x,0)
 assert.equal(q.nodes.filter(n=>n.level===-1).length,2)
 assert.equal(q.edges.length,3)
 assert.ok(q.edges.every(e=>e.rows.has(row)))
 const x1=mk('ods.x1'),x2=mk('ods.x2'),tgt=mk('dwd.tgt')
 const row2={id:'r2',name:'q2',raw:'',analysis:{datasets:[{reads:['ods.x1','ods.x2'],writes:['dwd.tgt']}]}}
 for(const x of [x1,x2]){x.down.set(tgt,new Set([row2]));tgt.up.set(x,new Set([row2]))}
 x1.sql.add(row2);x2.sql.add(row2)
 const tm=new Map([x1,x2,tgt].map(e=>[e.name,e]))
 const td=tableDiagram(tgt,{depth:3,direction:'both',map:tm})
 assert.ok(td.nodes.some(n=>n.row===row2&&Math.abs(n.level)===0.5))
 assert.equal(NODE.w,216)
 const path=connectionPath({x:-COLUMN,y:0},{x:0,y:0},-100)
 assert.ok(path.startsWith('M ')&&path.includes('C '))
 assert.equal(tracePaths(g.edges,g.nodes.find(n=>n.entry===c)).size,3)
 // 同库大量上游归为一组
 const focus=mk('dwd.focus'),ups=Array.from({length:8},(_,i)=>mk('ods.t'+i))
 for(const e of ups){e.down.set(focus,new Set());focus.up.set(e,new Set())}
 const gm=new Map([focus,...ups].map(e=>[e.name,e]))
 const gg=lineageGraph(focus,{depth:1,direction:'up'})
 const group=gg.nodes.find(n=>n.group)
 assert.ok(group&&group.members.length===8)
 assert.equal(gg.nodes.filter(n=>n.entry).length,1)
 console.log('Lineage model and diagram passed')
}
import {trashPage as trashPageHTML} from './src/trash.js'
{
 const escT=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 const trRows=[
  {id:'t1',name:'<script>旧报表</script>',file:'old.sql',kind:'SQL',ddl:false,body:'select * from a',trashedAt:1000,tags:['旧']},
  {id:'t2',name:'员工表',file:'emp.sql',kind:'SQL',ddl:true,body:'CREATE TABLE emp (id int)',trashedAt:2000}
 ]
 const th=trashPageHTML({rows:trRows,q:'',esc:escT,icon:()=>'',date:()=> '12/25'})
 assert.ok(th.includes('共 2 项')&&th.includes('恢复')&&th.includes('彻底删除')&&th.includes('清空回收站'))
 assert.ok(!th.includes('<script>')&&th.includes('&lt;script&gt;'))
 assert.ok(th.indexOf('员工表')<th.indexOf('旧报表'))
 const qh=trashPageHTML({rows:trRows,q:'员工',esc:escT,icon:()=>'',date:()=>''})
 assert.ok(qh.includes('员工表')&&!qh.includes('旧报表'))
 const eh=trashPageHTML({rows:[],q:'',esc:escT,icon:()=>'',date:()=>''})
 assert.ok(eh.includes('回收站是空的')&&!eh.includes('清空回收站')&&!eh.includes('data-trash-action'))
 console.log('Recycle bin page passed')
}

const jsonDoc=await processText('{"a":1,"b":{"c":[1,2,3]},"n":12345678901234567890}','JSON')
assert.equal(jsonDoc.kind,'JSON')
assert.ok(jsonDoc.body.includes('\n  "a": 1,'))
assert.ok(jsonDoc.body.includes('\n  "b": {\n'))
assert.ok(jsonDoc.body.includes('\n    "c": [\n      1,\n      2,\n      3\n    ]'))
assert.ok(jsonDoc.body.includes('12345678901234567890'))
assert.equal((await processText(jsonDoc.body,'JSON')).body,jsonDoc.body)
console.log('JSON pretty formatting passed')
