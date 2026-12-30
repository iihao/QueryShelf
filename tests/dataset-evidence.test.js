import test from 'node:test'
import assert from 'node:assert/strict'
import {datasetEvidence} from '../src/datasetEvidence.js'

test('extracts the outer projection and grain across CTEs, window functions, aliases and subqueries',()=>{
 const item=datasetEvidence(`WITH base AS (
   SELECT id, client, region, MAX(ts) AS latest FROM logs GROUP BY id, client, region
  )
  SELECT DISTINCT a.client AS "应用 系统", a.region, a."展示""字段",
   a.id::varchar 业务码, count(1) OVER (PARTITION BY a.region ORDER BY a.id) AS "访问量",
   COALESCE((SELECT MAX(score) FROM ranking WHERE id=a.id), 0) 评分,
   CAST(a.id AS VARCHAR(20)) AS 系统ID
  FROM base a
  GROUP BY a.client, a.region, a.id, a."展示""字段" HAVING COUNT(*)>1 ORDER BY 1`)
 assert.deepEqual(item.outputs,[
  {name:'应用 系统',expression:'a.client'},
  {name:'region',expression:'a.region'},
  {name:'展示"字段',expression:'a."展示""字段"'},
  {name:'业务码',expression:'a.id::varchar'},
  {name:'访问量',expression:'count(1) OVER (PARTITION BY a.region ORDER BY a.id)'},
  {name:'评分',expression:'COALESCE((SELECT MAX(score) FROM ranking WHERE id=a.id), 0)'},
  {name:'系统ID',expression:'CAST(a.id AS VARCHAR(20))'}
 ])
 assert.equal(item.grouping,'GROUP BY a.client, a.region, a.id, a."展示""字段"')
 assert.match(item.sql,/WITH base AS \( SELECT id/)
 assert.doesNotMatch(item.sql,/\n| {2}/)
 assert.ok(item.rawLength>item.sql.length)
})

test('redacts string literals, long numbers, report parameters and comments across all derived fields',()=>{
 const item=datasetEvidence([
  '-- secretNote',
  "SELECT a.title || 'secret'';value' || a.label AS 显示名, 123456789 AS 代号,",
  " $$secretSQL; SELECT * FROM secret$$ AS x, $tag$secret;value$tag$ AS y,",
  ' "field_123456" AS "标识符", flag::int >= 2 AS 完成',
  ' FROM logs a /* nested /* secret */ secret */ WHERE p=\'${secretParameter}\'',
  ' ${if(len(secretFilter)>0,"AND secret_field IN ({value});" + secretFilter, "")}',
  ' AND dt=${secretDate} GROUP BY COALESCE(a.title,\'secretGroup\'), a.label, "field_123456", flag'
 ].join('\n'))
 assert.doesNotMatch(JSON.stringify(item),/secret|123456789|\$\{|\$tag\$/)
 assert.match(item.sql,/p='\?' \/\*参数省略\*\/ AND dt=\? GROUP BY/)
 assert.match(item.sql,/"field_123456" AS "标识符", flag::int >= 2 AS 完成/)
 assert.equal(item.outputs[0].expression,"a.title || '?' || a.label")
 assert.equal(item.outputs[1].expression,'?')
 assert.equal(item.outputs[2].expression,"'?'")
 assert.equal(item.outputs[3].expression,"'?'")
 assert.match(item.grouping,/COALESCE\(a.title,'\?'\)/)
 const parameter='SELECT code FROM app WHERE name=${secretName}'
 const safe=datasetEvidence(parameter)
 assert.equal(safe.sql,'SELECT code FROM app WHERE name=?')
 assert.equal(safe.rawLength,parameter.length)
})

test('exposes only the read queries of mixed scripts and the final query’s output contract',()=>{
 const info=datasetEvidence(`CREATE TABLE private_ddl (x INT);
   INSERT INTO private_target(x) SELECT v FROM input;
   INSERT OVERWRITE TABLE private_snapshot SELECT snap FROM daily;
   DROP TABLE private_tmp;
   CREATE VIEW private_view AS (WITH q AS (SELECT a,b FROM source) SELECT a, max(b) AS qty FROM q GROUP BY a);
   DELETE FROM private_target;
   COMMENT ON TABLE private_view IS 'secret'`)
 assert.equal(info.sql,'SELECT v FROM input;\nSELECT snap FROM daily;\nWITH q AS (SELECT a,b FROM source) SELECT a, max(b) AS qty FROM q GROUP BY a')
 assert.equal(info.grouping,'GROUP BY a')
 assert.deepEqual(info.outputs,[{name:'a',expression:'a'},{name:'qty',expression:'max(b)'}])
})

test('never presents write-only or unsafe statements as a source query',()=>{
 for(const s of [
  'INSERT INTO dst VALUES ((SELECT a FROM source))',
  'INSERT INTO dst SELECT id FROM source ON CONFLICT (id) DO NOTHING',
  'SELECT * INTO temp FROM source',
  'SELECT id FROM a FOR UPDATE',
  'WITH moved AS (DELETE FROM a RETURNING *) SELECT * FROM moved',
  'WITH rows AS (SELECT id FROM a) UPDATE b SET x=1',
  'CREATE TABLE a (id int, INDEX b(id))',
  'CREATE FUNCTION a() RETURNS void AS $$SELECT secret FROM source$$ LANGUAGE SQL',
  'SELECT x FROM a WHERE x IN (SELECT id FROM b',
  'SELECT x FROM a WHERE secret=$tag$unclosed',
  'SELECT x FROM a ${if(missing, "sensitive", "")'
 ])assert.deepEqual(datasetEvidence(s),{sql:'',rawLength:0,outputs:[],grouping:''},s)
})

test('keeps operators and names intact, ignores expressions of unknown name and arm-specific grouping',()=>{
 const sql='SELECT t.*, t.id, a OR b, x + y, v :: text, f(a,b), t.qty - /* comment */ -1 AS delta, a->>b AS field FROM t GROUP BY t.id UNION ALL SELECT * FROM other'
 const item=datasetEvidence(sql)
 assert.deepEqual(item.outputs,[{name:'id',expression:'t.id'},{name:'delta',expression:'t.qty - -1'},{name:'field',expression:'a->>b'}])
 assert.equal(item.grouping,'')
 assert.equal(item.rawLength,sql.length)
 const nested=datasetEvidence('SELECT [Alias].[code] [Code], t.`label` FROM (SELECT n FROM t GROUP BY n) t')
 assert.equal(nested.grouping,'')
 assert.deepEqual(nested.outputs.map(x=>x.name),['Code','label'])
})
