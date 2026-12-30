import test from 'node:test'
import assert from 'node:assert/strict'
import {reviewQuery} from '../src/sqlReview.js'

const join='SELECT a.dept, b.n FROM reports.units a LEFT OUTER JOIN "ops"."logs" AS "b" ON a.dept = b.org'
const codes=(sql,options)=>reviewQuery(sql,options).map(i=>i.code)
const both={coverage:'both',nulls:'null',grain:'部门'}

test('外连接过滤按别名、方向和行号提示，忽略字面量与伪造注释',()=>{
 const sql="-- JOIN ghost WHERE b.fake = 1\n"+join+"\nWHERE a.x = '🌿' AND (b.\"type\" <> 'internal') AND b.ok=1"
 const [issue]=reviewQuery(sql)
 assert.equal(issue.code,'outer-filter')
 assert.equal(issue.line,3)
 assert.equal(sql.slice(issue.start,issue.end),'"type"')
 assert.match(issue.message,/b\.type/)
 assert.deepEqual(codes(join.replace('LEFT','RIGHT')+' WHERE a.yr=2026'),['outer-filter'])
 assert.deepEqual(codes(join.replace('LEFT','FULL')+' WHERE b.n > 0 AND a.yr=2026'),['outer-filter','outer-filter'])
 assert.deepEqual(codes(join+' WHERE b.org IS NOT NULL'),['outer-filter'])
 assert.deepEqual(codes(join+' WHERE b.org IN (1,2)'),['outer-filter'])
})

test('保留空值、反连接、明确只取匹配行或不确定的表达式不提示过滤问题',()=>{
 for(const where of [
  'a.yr = 2026','b.org IS NULL','b.n IS DISTINCT FROM 0','b.n <=> NULL',
  'a.x=1 AND (b.ok=1 OR b.org IS NULL)','b.n > 0 OR a.yr=2026','COALESCE(b.n,0) = 0',
  'CASE WHEN b.ok=1 THEN 0 ELSE 1 END = 1','EXISTS (SELECT 1 FROM logs b WHERE b.ok=1)',
  "a.message='WHERE b.n > 2' /* b.n>1 */", 'b.n = 0 AND ('
 ])assert.deepEqual(reviewQuery(join+' WHERE '+where),[],where)
 assert.deepEqual(codes(join+' WHERE b.n > 0',{request:'仅保留匹配的部门'}),[])
})

test('外层连接与缺失值规则分开检查，按需保留部门与 NULL',()=>{
 const sql='SELECT COALESCE(a.dept,b.org) AS dept, a.n, COALESCE(b.n,0) AS n\n'+join.slice(join.indexOf('FROM'))
 const issues=reviewQuery(sql,both)
 assert.deepEqual(issues.map(i=>sql.slice(i.start,i.end)),['COALESCE','LEFT OUTER JOIN'])
 assert.deepEqual(issues.map(i=>i.line),[1,2])
 assert.deepEqual(codes(sql,{request:'两侧没有的部门各自为空，只要一方有部门就要显示部门'}),['missing-zero','join-coverage'])
 assert.deepEqual(codes(sql),[])
 assert.deepEqual(codes(sql.replace('LEFT OUTER JOIN','FULL JOIN').replace('COALESCE(b.n,0)','b.n'),both),[])
 assert.deepEqual(codes(sql.replace('LEFT OUTER JOIN','INNER JOIN'),both),['join-coverage'])
 assert.deepEqual(codes(sql.replace('b.n,0','a.n,0'),{nulls:'null'}),[])
 assert.deepEqual(codes(sql,{request:'缺失留空',nulls:'zero'}),[])
})

test('同一 CTE 内的外连接过滤应独立复核，双边保留和留空要求仅检查最终结果',()=>{
 const s='WITH sub AS ('+join+' WHERE b.ok=1), sup AS (SELECT * FROM ops.sup)\n'+
  'SELECT * FROM sub s FULL OUTER JOIN sup p ON s.dept=p.dept'
 assert.deepEqual(codes(s,both),['outer-filter'])
 assert.deepEqual(codes(s.replace('WHERE b.ok=1','AND b.ok=1'),both),[])
 assert.deepEqual(codes(join+' UNION ALL '+join.replace('LEFT','RIGHT'),both),[])
 assert.deepEqual(codes(join+'; '+join,both),[])
})

const ctes='WITH "订阅" AS (SELECT a.dept AS unit, a.system AS app, SUM(a.n) AS cnt FROM st a GROUP BY a.dept, a.system),\n'+
 'supply AS (SELECT org, code, COUNT(*) AS total FROM users GROUP BY org, code)\n'
const merge='SELECT s.cnt,b.total FROM "订阅" s FULL JOIN supply b ON s.unit=b.org'

test('识别 CTE 维度别名和关联键缺口，完整复合键与方向互换后均通过',()=>{
 const sql=ctes+merge
 const issues=reviewQuery(sql,both)
 assert.deepEqual(issues.map(i=>i.code),['join-grain','join-grain'])
 assert.match(issues[0].message,/app.*部门/)
 assert.match(issues[1].message,/code.*部门/)
 for(const issue of issues){
  assert.equal(issue.line,3)
  assert.equal(sql.slice(issue.start,issue.end),'FULL JOIN')
 }
 assert.deepEqual(codes(sql+' AND (b.code = s.app)',both),[])
 const using=sql.replace('org, code','org AS unit, code AS app').replace('ON s.unit=b.org','USING(unit)')
 assert.deepEqual(codes(using),['join-grain','join-grain'])
 assert.deepEqual(codes(using.replace('USING(unit)','USING(unit,app)')),[])
})

test('按目标维度汇总后不提示放大。对不明确的粒度或关联条件放弃推断',()=>{
 const sql=ctes+merge
 for(const query of [
  sql.replace(', a.system AS app','').replace(', a.system','').replaceAll(', code',''),
  sql.replace('a.dept, a.system','1, 2'),sql.replace('GROUP BY org, code','GROUP BY org, code HAVING COUNT(*)=1'),
  sql.replace('GROUP BY org, code',"WHERE code='A' GROUP BY org, code"),
  sql+' OR b.code = s.app',sql+" AND b.code='A'",sql.replace('s.unit','LOWER(s.unit)'),
  sql+' WHERE b.code IS NULL',sql+' JOIN c ON c.id=b.code',
  sql.replace('supply b','(SELECT * FROM supply) b'),
  sql.replace('s.unit=b.org','unit=org')
 ])assert.deepEqual(reviewQuery(query),[],query)
})

test('全连接仍须展示两侧的业务维度，缺少精确的维度要求则保守跳过',()=>{
 const query='SELECT a.dept AS "部门", a.n, b.n FROM units a FULL OUTER JOIN logs b ON b.org=a.dept'
 const [issue]=reviewQuery(query,both)
 assert.equal(issue.code,'join-dimension')
 assert.equal(query.slice(issue.start,issue.end),'dept')
 assert.match(issue.message,/COALESCE/)
 assert.deepEqual(reviewQuery(query,{coverage:'both'}),[])
 assert.deepEqual(reviewQuery(query.replace('a.dept AS','COALESCE(a.dept,b.org) AS'),both),[])
 assert.deepEqual(reviewQuery(query.replace('a.n,','b.org, a.n,'),both),[])
 assert.deepEqual(reviewQuery(query.replace('a.dept AS','b.org AS'),both).map(i=>i.code),['join-dimension'])
})

test('项目来源本身存在 JOIN，仍可按已投影的分组列判断粒度',()=>{
 const sql=ctes.replace('FROM st a','FROM st a LEFT JOIN projects p ON p.id=a.id')+merge
 assert.deepEqual(codes(sql,both),['join-grain','join-grain'])
 assert.deepEqual(codes(sql.replace('a.system AS app','p.system AS app'),both),[])
})

test('相反意图和 NULL 安全条件不触发提示，多段查询保留原行号',()=>{
 const sql=join.replace('b.n FROM','ISNULL(b.n,0) FROM')
 assert.deepEqual(codes(sql,{request:'缺失不留空，任一方有数据不展示'}),[])
 assert.deepEqual(codes(join+' WHERE b.n = 1 IS NOT TRUE'),[])
 const issues=reviewQuery("SELECT 'where b.n = 1';\n"+join+"\n WHERE b.ok = 1")
 assert.equal(issues.length,1)
 assert.equal(issues[0].line,3)
})
