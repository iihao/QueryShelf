import {test} from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../src/catalog.js'
import {setTableComment,findRenameSource} from '../src/tableComment.js'

test('只更新完整表名对应的表级注释，不改同前缀的表、字段、分区或示例',()=>{
 const raw=[
  "-- COMMENT ON TABLE dw.users IS '示例';",
  "CREATE TABLE dw.users_daily (id int) COMMENT='日报';",
  "SELECT 'COMMENT ON TABLE dw.users IS ''无效'';' FROM dual;",
  "CREATE EXTERNAL TABLE IF NOT EXISTS DW.users (id int COMMENT '用户编号', note varchar(50) DEFAULT 'a;()') COMMENT /* 表名 */ = '用户' PARTITIONED BY (dt string COMMENT '日期');",
  "COMMENT ON COLUMN dw.users.note IS '备注';"
 ].join('\n')
 const next=setTableComment(raw,'dw.users',"学员 O'Neil")
 assert.equal(next,raw.replace("= '用户'","= '学员 O''Neil'"))
 const map=catalog([{raw:next,kind:'SQL'}])
 assert.equal(map.get('dw.users').comment,"学员 O'Neil")
 assert.equal(map.get('dw.users_daily').comment,'日报')
})

test('保留带引号的标识符及原有格式，支持 N 前缀和 NULL',()=>{
 const text='COMMENT ON TABLE "DW" . "User-Table" IS N\'旧名\';'
 assert.equal(setTableComment(text,'dw.user-table','用户表'),text.replace('旧名','用户表'))
 const view='COMMENT ON VIEW [DW].[Daily Report] IS NULL;'
 assert.equal(setTableComment(view,'dw.daily report','日报'),view.replace('NULL',"'日报'"))
 const escaped='COMMENT ON TABLE "tbl""name" IS \'旧名\';'
 assert.equal(setTableComment(escaped,'tbl"name','新名'),escaped.replace('旧名','新名'))
})

test('没有表级注释时补充分号并保留原引号和行尾注释',()=>{
 const raw="CREATE TABLE `Dw`.`User-Table` (id int COMMENT '编号') -- 保留"
 assert.equal(setTableComment(raw,'dw.user-table','用户'),raw.replace(') --','); --')+"\n\nCOMMENT ON TABLE `Dw`.`User-Table` IS '用户';\n")
 const view="CREATE OR REPLACE VIEW dw.v AS SELECT 'COMMENT' FROM dw.people;"
 assert.equal(setTableComment(view,'dw.v','员工'),view+"\n\nCOMMENT ON VIEW dw.v IS '员工';\n")
 const column="COMMENT ON COLUMN a.b.c IS '字段';"
 assert.equal(setTableComment(column,'a.b','表'),column+"\n\nCOMMENT ON TABLE a.b IS '表';\n")
})

test('多条记录选择最新生效的表注释，同一条内只替换最后一次设置',()=>{
 const rows=[
  "ALTER TABLE dw.users ADD extra int;",
  "CREATE TABLE dw.users(id int) COMMENT='注释'; COMMENT ON TABLE dw.users IS '最终注释';",
  "COMMENT ON TABLE dw.users IS '初始注释';"
 ].map((raw,i)=>({kind:'SQL',raw,time:3-i}))
 const entry=catalog(rows).get('dw.users')
 assert.equal(findRenameSource(entry),rows[1])
 const raw=rows[1].raw
 assert.equal(setTableComment(raw,'dw.users','人员'),raw.replace('最终注释','人员'))
 assert.equal(findRenameSource(catalog([rows[0]]).get('dw.users')),rows[0])
})

test('不能确认目标及注释范围时拒绝改写',()=>{
 for(const raw of [
  "CREATE TABLE dw.users_daily(id int) COMMENT='其他表';",
  "COMMENT ON TABLE dw.users IS '示例' || '文本';",
  "CREATE TABLE dw.users (id int COMMENT '字段';",
  "CREATE TABLE dw.users (id int) CREATE TABLE dw.other (id int) COMMENT='其他表';",
  "COMMENT ON TABLE dw.users IS '未闭合;",
  "SELECT * FROM dw.users;"
 ])assert.throws(()=>setTableComment(raw,'dw.users','人员'),/无法安全定位/)
})
