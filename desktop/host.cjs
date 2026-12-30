'use strict'

const {CloudHost} = require('./cloud-host.cjs')
const teamEngine = require('./team-engine.cjs')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { Readable } = require('node:stream')
const { createInterface } = require('node:readline')
const { spawn, spawnSync } = require('node:child_process')
const { SYSTEM_PROMPT } = require('./prompts.cjs')

const ERROR_KINDS = {
  tags: 'tagError',
  saveRules: 'rulesError',
  saveFeedback: 'feedbackError',
  saveLineage: 'lineageError',
  saveEnums: 'enumError',
  edit: 'editError',
  generate: 'aiError',
  settings: 'settingsError',
  draft: 'draftError',
  load: 'loadError',
  restore: 'versionError',
  history: 'versionError',
  export: 'versionError',
  restoreTrash: 'trashError',
  purgeTrash: 'trashError',
  emptyTrash: 'trashError',
  teamConnect: 'teamError',
  teamChoose: 'teamError',
  teamSync: 'teamError',
  teamReload: 'teamError',
  teamOpenFolder: 'teamError',
  teamPublish: 'teamError',
  teamWrite: 'teamError',
  teamCloud: 'teamCloudError',
}

const ensureDir = dir => fs.mkdirSync(dir, { recursive: true })
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex')
const now = () => Date.now()
const isObject = value => value && typeof value === 'object' && !Array.isArray(value)

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return fallback
    throw new Error(`${path.basename(file)} 无法读取：${error.message}`)
  }
}

function writeJSON(file, value, pretty = false) {
  ensureDir(path.dirname(file))
  const tmp = file + '.tmp-' + process.pid + '-' + crypto.randomBytes(3).toString('hex')
  fs.writeFileSync(tmp, JSON.stringify(value, null, pretty ? 2 : 0))
  fs.renameSync(tmp, file)
}

function stableJSON(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(stableJSON).join(',') + ']'
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableJSON(value[key])).join(',') + '}'
}

const canonicalHash = value => sha256(stableJSON(value))

function safeName(name) {
  const cleaned = String(name || '').replace(/[^\p{L}\p{N}_.-]+/gu, '_').replace(/[. ]+$/g, '')
  const stem = [...cleaned.replace(/^\.+/, '')].slice(0, 45).join('') || 'item'
  return reservedName.test(stem) ? '_' + stem : stem
}

const reservedName = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i

function validWindowsName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 255 && name === path.basename(name)
    && !reservedName.test(name) && !name.startsWith('.')
    && !/[<>:"/\\|?*\x00-\x1f]/.test(name) && !/[. ]$/.test(name)
}

// Team repository paths are derived from IDs; keep them to a portable filename set.
const safeTeamId = value => typeof value === 'string' && value.length > 0 && value.length <= 120
  && !value.startsWith('.') && /^[A-Za-z0-9._-]+$/.test(value)

function endpoint(raw) {
  let url
  try {
    url = new URL(String(raw || '').trim())
  } catch {
    throw new Error('API 地址无效')
  }
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('请使用 HTTPS 地址或本机 HTTP 地址')
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname)) {
    throw new Error('请使用 HTTPS 地址或本机 HTTP 地址')
  }
  if (url.username || url.password) throw new Error('请勿在 API 地址中填写密钥或用户信息')
  if (url.search || url.hash) throw new Error('请勿在 API 地址中填写参数或片段')
  let pathname = url.pathname.replace(/\/+$/g, '')
  if (!pathname) pathname = '/v1'
  if (!pathname.endsWith('/chat/completions')) pathname += '/chat/completions'
  url.pathname = pathname
  return url.toString()
}

function modelsEndpoint(raw) {
  const url = new URL(endpoint(raw))
  url.pathname = url.pathname.replace(/\/chat\/completions$/, '/models')
  return url.toString()
}

function stripAnswer(text) {
  let answer = String(text || '').trim()
  for (const tag of ['think', 'thinking', 'reasoning', 'analysis']) {
    const open = `<${tag}>`
    const close = `</${tag}>`
    let start
    while ((start = answer.toLowerCase().indexOf(open)) >= 0) {
      const end = answer.toLowerCase().indexOf(close, start + open.length)
      if (end < 0) return answer.slice(0, start).trim()
      answer = answer.slice(0, start) + answer.slice(end + close.length)
    }
  }
  // Do not preview a partial model-internal tag split across network chunks.
  const i = answer.lastIndexOf('<')
  if (i >= 0 && ['<think>', '<thinking>', '<analysis>', '<reasoning>'].some(tag => tag.startsWith(answer.slice(i).toLowerCase()))) {
    answer = answer.slice(0, i)
  }
  return answer.trim()
}

function finished(choice) {
  if (choice?.finish_reason === 'length') throw new Error('输出达到模型长度限制，未覆盖原草稿。')
  if (choice?.finish_reason === 'content_filter') throw new Error('模型未返回完整 SQL。')
  return !!choice?.finish_reason
}

async function readAnswer(response, emit) {
  // Some compatible services return one JSON message even when a stream is requested.
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    const choice = (await response.json())?.choices?.[0]
    finished(choice)
    return stripAnswer(choice?.message?.content)
  }
  const input = Readable.fromWeb(response.body)
  const lines = createInterface({ input, crlfDelay: Infinity })
  let content = '', complete = false, last = 0
  try {
    for await (const line of lines) {
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (!data) continue
      if (data === '[DONE]') { complete = true; break }
      const chunk = JSON.parse(data)
      if (chunk.error) throw new Error('流式响应异常，请关闭流式输出后重试。')
      const choice = chunk.choices?.[0]
      if (finished(choice)) complete = true
      const part = (choice?.delta ?? choice?.message)?.content
      if (typeof part !== 'string') continue
      content += part
      if (Date.now() - last >= 90) {
        last = Date.now()
        const preview = stripAnswer(content)
        if (preview) emit('preview', preview)
      }
    }
  } finally {
    lines.close()
    input.destroy()
  }
  if (!complete) throw new Error('流式连接中断，原草稿已保留。')
  return stripAnswer(content)
}

function execFileP(file, args, options = {}) {
  return new Promise(resolve => {
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...(options.env || {}) },
      windowsHide: true,
      timeout: options.timeout || 120000,
    })
    let stdout = '', stderr = ''
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', data => { stdout += data })
    child.stderr?.on('data', data => { stderr += data })
    child.on('error', error => resolve({ status: -1, stdout, stderr: String(error.message || error) }))
    child.on('close', code => resolve({ status: code === null ? -1 : code, stdout, stderr }))
  })
}

class Host {
  constructor({ dataDir, emit, dialog, shell, clipboard, encryption, gitBinary, platform = process.platform }) {
    this.dataDir = dataDir
    this.cloud = new CloudHost(this,canonicalHash,readJSON,writeJSON)
    this.emit = emit
    this.dialog = dialog
    this.shell = shell
    this.clipboard = clipboard
    this.encryption = encryption
    this.git = gitBinary || (platform === 'win32' ? 'git' : '/usr/bin/git')
    this.platform = platform
    this.root = path.join(dataDir, 'Library')
    this.draftsDir = path.join(dataDir, 'Drafts')
    this.sessionsDir = path.join(this.draftsDir, 'Sessions')
    this.backupsDir = path.join(dataDir, 'Backups')
    this.versionsDir = path.join(this.backupsDir, 'Versions')
    this.trashDir = path.join(this.root, '.trash')
    this.indexPath = path.join(this.root, '.library.json')
    this.trashIndex = path.join(this.root, '.trash.json')
    this.settingsPath = path.join(dataDir, 'settings.json')
    this.records = {}
    this.trash = {}
    this.enums = {}
    this.rules = []
    this.feedback = { version: 1, tables: {}, terms: {} }
    this.lineage = { version: 1, rows: {} }
    this.settings = readJSON(this.settingsPath, {}) || {}
    if (!isObject(this.settings)) this.settings = {}
    this.sessionKey = ''
    this.sessionURL = ''
    this.probeAbort = null
    this.generateAbort = null
    this.versions = []
    this.teamSyncing = false
  }

  publicSettings() {
    return {
      url: this.settings.apiURL || '',
      model: this.settings.apiModel || '',
      remember: this.settings.remember === true,
      refBudget: Number(this.settings.refBudget) || 0,
    }
  }

  saveSettings() {
    writeJSON(this.settingsPath, this.settings, true)
  }

  filePath(row) {
    if (!['SQL', 'MD', 'HTML', 'JSON'].includes(row?.kind) || !validWindowsName(row.file) || !row.file.endsWith('.' + row.kind.toLowerCase())) {
      throw new Error('文件名或类型不适用于 Windows，未操作该文件。')
    }
    return path.join(this.root, row.ddl === true ? 'Dictionary' : row.kind, row.file)
  }

  commitRecords(next) {
    writeJSON(this.indexPath, next)
    this.records = next
  }

  commitTrash(next) {
    writeJSON(this.trashIndex, { version: 1, rows: next })
    this.trash = next
  }

  keep(row, reason) {
    ensureDir(this.versionsDir)
    const bytes = JSON.stringify(row)
    const target = path.join(this.versionsDir, `${now()}-${reason}-${sha256(bytes)}.json`)
    if (!fs.existsSync(target)) fs.writeFileSync(target, JSON.stringify(row, null, 2))
  }

  readVersionFiles() {
    ensureDir(this.versionsDir)
    return fs.readdirSync(this.versionsDir).filter(name => name.endsWith('.json')).sort().reverse()
  }

  history() {
    const files = this.readVersionFiles()
    this.versions = files
    const result = []
    files.forEach((name, i) => {
      const parts = name.split('-')
      try {
        const row = JSON.parse(fs.readFileSync(path.join(this.versionsDir, name), 'utf8'))
        result.push({ i, time: Number(parts[0]) || 0, reason: parts[1] || '', file: row.file || name })
      } catch {}
    })
    this.emit('history', result)
  }

  readChats() {
    ensureDir(this.sessionsDir)
    const sessions = [], legacy = []
    let skipped = 0
    for (const name of fs.readdirSync(this.sessionsDir)) {
      if (!name.endsWith('.json')) continue
      try {
        const file = path.join(this.sessionsDir, name)
        const row = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (row.id !== name.slice(0, -5) || !Array.isArray(row.turns) || typeof row.sql !== 'string' || typeof row.request !== 'string') {
          skipped++; continue
        }
        sessions.push(row)
      } catch { skipped++ }
    }
    for (const name of fs.readdirSync(this.draftsDir)) {
      if (!name.endsWith('.json')) continue
      try {
        const file = path.join(this.draftsDir, name)
        if (!fs.statSync(file).isFile()) continue
        const row = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (typeof row.sql !== 'string' || typeof row.request !== 'string') continue
        if (!row.sql && !row.request) continue
        legacy.push({
          id: name, legacy: true, time: fs.statSync(file).mtimeMs,
          sql: row.sql, request: row.request, dialect: row.dialect || 'Vertica', turns: [],
        })
      } catch { skipped++ }
    }
    return { sessions, legacy, skipped }
  }

  loadAll() {
    ensureDir(this.root)
    ensureDir(this.draftsDir)
    ensureDir(this.sessionsDir)
    ensureDir(this.backupsDir)
    ensureDir(this.versionsDir)
    this.records = readJSON(this.indexPath, {})
    const trash = readJSON(this.trashIndex, {})
    // Also accept early Windows releases that saved the ID map directly.
    this.trash = trash?.version === 1 ? trash.rows : trash
    if (!isObject(this.records) || !isObject(this.trash)) throw new Error('资料库或回收站索引格式无效。')
    for (const [id, row] of Object.entries(this.records)) {
      if (row?.id !== id || typeof row.body !== 'string') throw new Error('资料库索引异常，已停止写入。')
      this.filePath(row)
    }
    for (const [id, row] of Object.entries(this.trash)) {
      if (row?.id !== id || Object.hasOwn(this.records, id)) throw new Error('回收站与资料库冲突，已停止写入。')
      this.filePath(row)
    }
    this.enums = readJSON(path.join(this.root, '.field-enums.json'), {}) || {}
    this.rules = readJSON(path.join(this.root, '.standards.json'), []) || []
    this.feedback = readJSON(path.join(this.root, '.retrieval-feedback.json'), { version: 1, tables: {}, terms: {} })
    this.lineage = readJSON(path.join(this.root, '.lineage.json'), { version: 1, rows: {} }) || { version: 1, rows: {} }
    if (!this.lineage.rows) this.lineage = { version: 1, rows: {} }
    this.emit('settings', this.publicSettings())
    if (typeof this.settings.shelfPreferences === 'string') this.emit('shelfPreferences', this.settings.shelfPreferences)
    this.emit('trash', Object.values(this.trash))
    this.emit('enums', this.enums)
    this.emit('rules', this.rules)
    this.emit('feedback', this.feedback)
    this.emit('lineage', this.lineage)
    this.emit('loaded', Object.values(this.records))
    this.emit('chats', this.readChats())
    this.emit('teamLoaded', this.teamPayload())
  }

  detailError(error) {
    if (error && error.name === 'AbortError') return '已停止生成，原草稿已保留。'
    const code = error && error.cause && error.cause.code
    if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'ETIMEDOUT') return '连接失败 · 请检查网络和 API 地址'
    return error && error.message ? error.message : String(error)
  }

  keyFor(url, supplied) {
    if (typeof supplied === 'string' && supplied) return supplied
    if (this.sessionKey && this.sessionURL === url) return this.sessionKey
    if (this.settings.apiURL === url && this.settings.remember && this.settings.apiKeyEnc && this.encryption) {
      try { return this.encryption.decryptString(this.settings.apiKeyEnc) } catch {}
    }
    return ''
  }

  async configure(d) {
    const url = endpoint(d.url || '')
    const model = String(d.model || '').trim()
    if (!model) throw new Error('请输入模型名称')
    const refBudget = Math.max(0, Math.min(1000000, Number(d.refBudget) || 0))
    const key = d.forget ? '' : this.keyFor(url, d.key)
    const next = { ...this.settings, apiURL: url, apiModel: model, refBudget, remember: !!key && d.remember === true }
    // Persist only an explicitly remembered key for this exact endpoint.
    delete next.apiKeyEnc
    if (next.remember) {
      if (!this.encryption?.isEncryptionAvailable()) throw new Error('Windows 加密不可用，请取消勾选后重试。')
      next.apiKeyEnc = this.encryption.encryptString(key)
    }
    writeJSON(this.settingsPath, next, true)
    this.settings = next
    this.sessionKey = key
    this.sessionURL = url
    this.emit('configured', this.publicSettings())
  }

  async probe(d) {
    if (this.probeAbort) this.probeAbort.abort()
    const controller = new AbortController()
    this.probeAbort = controller
    const token = Number(d.token)
    const list = d.action === 'models' || !String(d.model || '').trim()
    let target
    try {
      const raw = String(d.url || '')
      target = list ? modelsEndpoint(raw) : endpoint(raw)
    } catch (error) {
      this.emit('probeResult', { token, error: error.message })
      this.probeAbort = null
      return
    }
    const key = this.keyFor(endpoint(d.url || ''), typeof d.key === 'string' ? d.key : '')
    const started = Date.now()
    try {
      let response
      if (list) {
        response = await fetch(target, {
          headers: key ? { Accept: 'application/json', Authorization: 'Bearer ' + key } : { Accept: 'application/json' },
          redirect: 'error', signal: controller.signal,
        })
      } else {
        response = await fetch(target, {
          method: 'POST',
          headers: {
            Accept: 'application/json', 'Content-Type': 'application/json',
            ...(key ? { Authorization: 'Bearer ' + key } : {}),
          },
          body: JSON.stringify({ model: d.model, messages: [{ role: 'user', content: 'Reply only OK.' }], stream: false }),
          redirect: 'error', signal: controller.signal,
        })
      }
      const ms = Date.now() - started
      if (!response.ok) {
        this.emit('probeResult', { token, error: `HTTP ${response.status} · 请检查接口地址、模型名称和请求权限` })
        return
      }
      const json = await response.json().catch(() => null)
      if (!json) {
        this.emit('probeResult', { token, error: '响应不是 JSON，请检查 API 地址是否正确。' })
        return
      }
      if (list) {
        const entries = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : null
        if (!entries) {
          this.emit('probeResult', { token, error: '未识别模型列表，可手动填写模型 ID。' })
          return
        }
        const models = [...new Set(entries.map(x => typeof x === 'string' ? x : x?.id || x?.name).filter(x => typeof x === 'string').map(x => x.trim()).filter(Boolean))].sort()
        if (!models.length) {
          this.emit('probeResult', { token, error: '服务可达，但未返回可用模型。可手动填写模型 ID。' })
          return
        }
        this.emit('probeResult', { token, models, message: `已获取 ${models.length} 个模型 · ${ms} ms。请选择模型后测试对话。` })
      } else {
        const answer = json?.choices?.[0]?.message?.content
        if (typeof answer !== 'string' || !answer.trim()) {
          this.emit('probeResult', { token, error: '服务可达，但未收到有效的对话文本。' })
        } else {
          this.emit('probeResult', { token, message: `对话测试成功 · ${ms} ms · ${d.model}` })
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        this.emit('probeResult', { token, error: error.name === 'TypeError' && /redirect/i.test(error.message) ? '不跟随重定向，请填写最终地址' : '连接失败 · ' + this.detailError(error) })
      }
    } finally {
      if (this.probeAbort === controller) this.probeAbort = null
    }
  }

  async generate(d) {
    if (this.generateAbort) this.generateAbort.abort()
    const controller = new AbortController()
    this.generateAbort = controller
    const token = Number(d.token)
    const emitGeneration = (kind, value) => this.emit('generation', { token, kind, value })
    try {
      const url = endpoint(d.url || this.settings.apiURL)
      const model = String(d.model || this.settings.apiModel || '')
      const key = this.keyFor(url, '')
      if (!model || model !== this.settings.apiModel || url !== this.settings.apiURL) throw new Error('请先保存 API 地址和模型设置')
      const stream = d.stream === true
      emitGeneration('phase', 'sent')
      const timer = setTimeout(() => controller.abort(), 180000)
      let response
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { Accept: stream ? 'text/event-stream, application/json' : 'application/json', 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
          body: JSON.stringify({
            model,
            messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: d.prompt }],
            stream,
          }),
          redirect: 'error', signal: controller.signal,
        })
        if (!response.ok) {
          let hint = '请检查服务地址和模型状态。'
          if (response.status === 401 || response.status === 403) hint = '请检查密钥与模型权限。'
          if (response.status === 429) hint = '请求受限，请检查额度或稍后重试。'
          if (response.status === 400 || response.status === 422) hint = '请检查模型名称和接口参数。'
          throw new Error(`HTTP ${response.status} · ${hint}`)
        }
        emitGeneration('phase', 'connected')
        const sql = await readAnswer(response, emitGeneration)
        controller.signal.throwIfAborted()
        if (!sql) throw new Error('未收到 SQL 正文，原草稿已保留。')
        emitGeneration('generated', sql)
      } finally {
        clearTimeout(timer)
      }
    } catch (error) {
      if (controller.signal.aborted) emitGeneration('aiError', '已停止生成，原草稿已保留。')
      else emitGeneration('aiError', this.detailError(error))
    } finally {
      if (this.generateAbort === controller) this.generateAbort = null
    }
  }

  async exportBackup() {
    const result = await this.dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: '选择备份位置', buttonLabel: '导出备份' })
    if (result.canceled || !result.filePaths || !result.filePaths[0]) return
    const folder = fs.realpathSync(result.filePaths[0])
    const rel = path.relative(fs.realpathSync(this.dataDir), folder)
    if (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)) throw new Error('请选择 QueryShelf 数据目录之外的备份位置')
    const target = path.join(folder, `QueryShelf-${Math.floor(Date.now() / 1000)}-${crypto.randomBytes(3).toString('hex')}`)
    fs.mkdirSync(target, { recursive: true })
    const sums = {}
    for (const name of ['Library', 'Drafts', 'Backups']) {
      const src = path.join(this.dataDir, name)
      if (!fs.existsSync(src)) continue
      fs.cpSync(src, path.join(target, name), { recursive: true })
      const walk = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) walk(full)
          else if (entry.isFile()) {
            const rel = path.relative(target, full)
            sums[rel] = sha256(fs.readFileSync(full))
          }
        }
      }
      walk(path.join(target, name))
    }
    writeJSON(path.join(target, 'SHA256.json'), sums, true)
    this.emit('versionError', '已完成逐文件校验 · ' + path.basename(target))
    this.shell.showItemInFolder?.(path.join(target, 'SHA256.json'))
  }

  // ----- Team knowledge library (local clone + explicit Git sync) -----

  gitArgs(args) {
    return ['-c', 'core.hooksPath=/dev/null', '--no-pager', ...args]
  }

  gitSync(args, cwd, timeout = 8000) {
    return spawnSync(this.git, this.gitArgs(args), {
      cwd, encoding: 'utf8', timeout, windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', LC_ALL: 'C', LANG: 'C' },
    })
  }

  gitAsync(args, cwd, timeout = 120000) {
    return execFileP(this.git, this.gitArgs(args), { cwd, timeout })
  }

  teamRepoURL() {
    if (this.settings.teamRepoPath) return fs.existsSync(this.settings.teamRepoPath) ? fs.realpathSync(this.settings.teamRepoPath) : path.resolve(this.settings.teamRepoPath)
    const fallback = path.join(this.dataDir, 'Team')
    if (fs.existsSync(path.join(fallback, 'queryshelf.team.json'))) return fs.realpathSync(fallback)
    return ''
  }

  teamRead(file) {
    const info = fs.lstatSync(file)
    if (!info.isFile() || info.size > 2000000 || fs.realpathSync(file) !== path.resolve(file)) throw Error('文件过大或路径包含链接')
    return fs.readFileSync(file, 'utf8')
  }

  teamFiles(dir) {
    if (!fs.existsSync(dir)) return []
    if (!fs.lstatSync(dir).isDirectory()) throw Error('团队目录不是普通目录')
    return fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort()
  }

  readTeamManifest(repo) {
    const manifestFile = path.join(repo, 'queryshelf.team.json')
    if (!fs.existsSync(manifestFile)) throw new Error('团队仓库缺少 queryshelf.team.json')
    const manifest = JSON.parse(this.teamRead(manifestFile))
    if (!manifest || manifest.format !== 'queryshelf-team' || manifest.schemaVersion !== 1 || !manifest.teamName) {
      throw new Error('团队清单格式无效：需要 queryshelf-team v1。')
    }
    return manifest
  }

  teamState(repo) {
    const state = { git: false, dirty: 0, branch: '', upstream: '', ahead: 0, behind: 0, lastCommit: '', lastCommitAt: 0, lastSync: Number(this.settings.teamSyncTimes?.[repo]) || 0, remote: '', author: '' }
    const inside = this.gitSync(['rev-parse', '--is-inside-work-tree'], repo)
    if (inside.status !== 0 || String(inside.stdout || '').trim() !== 'true') return state
    state.git = true
    state.branch = String(this.gitSync(['branch', '--show-current'], repo).stdout || '').trim()
    const author = this.gitSync(['config', '--local', 'user.name'], repo)
    if (author.status === 0) state.author = String(author.stdout || '').trim()
    const remote = this.gitSync(['remote', 'get-url', 'origin'], repo)
    if (remote.status === 0) {
      state.remote = String(remote.stdout || '').trim().split(/[?#]/)[0].replace(/^((?:https?|ssh|git):\/\/)[^/@]+@/i, '$1')
    }
    const upstream = this.gitSync(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], repo)
    if (upstream.status === 0) {
      state.upstream = String(upstream.stdout || '').trim()
      const counts = this.gitSync(['rev-list', '--left-right', '--count', 'HEAD...@{u}'], repo)
      if (counts.status === 0) {
        const parts = String(counts.stdout || '').trim().split(/\s+/).map(Number)
        if (parts.length >= 2) { state.ahead = parts[0] || 0; state.behind = parts[1] || 0 }
      }
    }
    const dirty = this.gitSync(['status', '--porcelain=v1', '--untracked-files=normal'], repo)
    if (dirty.status === 0) state.dirty = String(dirty.stdout || '').split('\n').filter(Boolean).length
    const log = this.gitSync(['log', '-1', '--format=%h%n%ct%n%s'], repo)
    if (log.status === 0) {
      const lines = String(log.stdout || '').trim().split('\n')
      if (lines.length >= 2) { state.lastCommit = lines[0]; state.lastCommitAt = (Number(lines[1]) || 0) * 1000 }
      if (lines.length >= 3) state.lastCommitTitle = lines[2]
    }
    const logRows = this.gitSync(['log', '-12', '--format=%H%x09%h%x09%ct%x09%an%x09%s'], repo)
    state.history = String(logRows.stdout||'').trim().split('\n').filter(Boolean).map(line => {
      const [sha, id, at, author, ...rest] = line.split('\t')
      return { id, sha, at: Number(at)*1000, author, title: rest.join('\t') }
    })
    return state
  }

  teamPayload() {
    const repo = this.teamRepoURL()
    if (!repo) return { configured: false }
    try {
      if (this.cloud.active(repo)) {
        const cache=this.cloud.snapshot(repo)
        if (!cache) throw Error('缓存不存在，请重新连接 GitHub。')
        return {configured:true,path:repo,manifest:cache.manifest,state:cache.state,cloudFiles:cache.files}
      }
      const manifest = this.readTeamManifest(repo)
      const rows = [], standards = [], books = []
      const bindings = {}, lineage = {}, problems = []
      const list = dir => this.teamFiles(dir)
      for (const name of list(path.join(repo, 'rows'))) {
        try {
          const row = JSON.parse(this.teamRead(path.join(repo, 'rows', name)))
          const id = name.slice(0, -5)
          if (row.id !== id || !['SQL', 'MD', 'HTML', 'JSON'].includes(row.kind) || typeof row.name !== 'string' || !row.name.trim()) throw new Error('记录标识、类型或名称为空')
          const body = typeof row.body === 'string' ? row.body : typeof row.raw === 'string' ? row.raw : ''
          if (!body.trim()) throw new Error('正文为空')
          if (typeof row.raw !== 'string') row.raw = body
          if (typeof row.body !== 'string') row.body = body
          row.team = true
          rows.push(row)
        } catch (error) { problems.push(`rows/${name}：${error.message}`) }
      }
      for (const name of list(path.join(repo, 'standards'))) {
        try {
          const row = JSON.parse(this.teamRead(path.join(repo, 'standards', name)))
          const id = name.slice(0, -5)
          if (row.id !== id || typeof row.name !== 'string' || !row.name.trim() || typeof row.sql !== 'string' || !row.sql.trim()) throw new Error('口径标识、名称或条件缺失')
          if (!Array.isArray(row.aliases)) row.aliases = []
          if (typeof row.note !== 'string') row.note = ''
          if (row.enabled === undefined) row.enabled = true
          row.team = true
          standards.push(row)
        } catch (error) { problems.push(`standards/${name}：${error.message}`) }
      }
      for (const name of list(path.join(repo, 'codebooks'))) {
        try {
          const row = JSON.parse(this.teamRead(path.join(repo, 'codebooks', name)))
          const id = name.slice(0, -5)
          if (row.id !== id || typeof row.name !== 'string' || !row.name.trim() || !Array.isArray(row.items) || !row.items.every(i => i && typeof i.value === 'string' && typeof i.label === 'string')) throw new Error('码表标识、名称或码值缺失')
          if (typeof row.source !== 'string') row.source = ''
          row.team = true
          books.push(row)
        } catch (error) { problems.push(`codebooks/${name}：${error.message}`) }
      }
      const bookIds = new Set(books.map(b => b.id))
      for (const name of list(path.join(repo, 'bindings'))) {
        try {
          const row = JSON.parse(this.teamRead(path.join(repo, 'bindings', name)))
          if (typeof row.key !== 'string' || !bookIds.has(row.bookId)) throw new Error('绑定缺少字段键或码表')
          bindings[row.key] = row.bookId
        } catch (error) { problems.push(`bindings/${name}：${error.message}`) }
      }
      for (const name of list(path.join(repo, 'lineage'))) {
        try {
          const row = JSON.parse(this.teamRead(path.join(repo, 'lineage', name)))
          const id = name.slice(0, -5)
          if (row.rowId !== id || !Array.isArray(row.upstream) || !Array.isArray(row.downstream)) throw new Error('血缘标识或上下游缺失')
          lineage[id] = { upstream: row.upstream.map(String), downstream: row.downstream.map(String) }
        } catch (error) { problems.push(`lineage/${name}：${error.message}`) }
      }
      return { configured: true, path: repo, manifest, state: this.teamState(repo), rows, standards, books, bindings, lineage, problems }
    } catch (error) {
      return { configured: false, path: repo, error: error.message, problems: [error.message] }
    }
  }

  emitTeamLoaded() {
    this.emit('teamLoaded', this.teamPayload())
  }

  canonicalRow(row, id) {
    const out = {
      schemaVersion: 1, id, kind: row.kind, name: row.name, body: row.body,
      raw: typeof row.raw === 'string' ? row.raw : row.body,
      ddl: row.ddl === true, time: row.time || 0,
      ...(Number.isFinite(row.modified) ? { modified: row.modified } : {}),
    }
    if (typeof row.createdBy === 'string' && row.createdBy.trim()) out.createdBy = row.createdBy.trim()
    return out
  }

  teamAutoFiles() {
    const out = {}
    const autoIds = new Set()
    for (const row of Object.values(this.records)) if (row.ddl === true && safeTeamId(row.id)) autoIds.add(row.id)
    const lineageRows = isObject(this.lineage && this.lineage.rows) ? this.lineage.rows : {}
    for (const [id, spec] of Object.entries(lineageRows)) {
      if (!safeTeamId(id) || !isObject(spec) || !this.records[id]) continue
      if (this.records[id]) autoIds.add(id)
    }
    for (const id of [...autoIds].sort()) {
      if (this.records[id]) out[`rows/${id}.json`] = this.canonicalRow(this.records[id], id)
    }
    for (const rule of Array.isArray(this.rules) ? this.rules : []) {
      if (!rule || !safeTeamId(rule.id) || typeof rule.name !== 'string' || !rule.name || typeof rule.sql !== 'string' || !rule.sql) continue
      out[`standards/${rule.id}.json`] = {
        id: rule.id, name: rule.name, sql: rule.sql,
        aliases: Array.isArray(rule.aliases) ? rule.aliases : [],
        note: typeof rule.note === 'string' ? rule.note : '',
        enabled: rule.enabled !== false,
      }
    }
    const books = Array.isArray(this.enums && this.enums.books) ? this.enums.books : []
    const bookIds = new Set()
    for (const book of books) {
      if (!book || !safeTeamId(book.id) || typeof book.name !== 'string' || !book.name || !Array.isArray(book.items)) continue
      const items = book.items.filter(i => i && typeof i.value === 'string' && typeof i.label === 'string').map(i => ({ value: i.value, label: i.label }))
      out[`codebooks/${book.id}.json`] = { id: book.id, name: book.name, items, source: typeof book.source === 'string' ? book.source : '' }
      bookIds.add(book.id)
    }
    for (const [key, bookId] of Object.entries((this.enums && this.enums.bindings) || {})) {
      if (!bookIds.has(bookId)) continue
      out[`bindings/${sha256(key)}.json`] = { schemaVersion: 1, key, bookId }
    }
    for (const [id, spec] of Object.entries(lineageRows)) {
      if (!safeTeamId(id) || !isObject(spec) || !this.records[id]) continue
      out[`lineage/${id}.json`] = { schemaVersion: 1, rowId: id, upstream: Array.isArray(spec.upstream) ? spec.upstream.map(String) : [], downstream: Array.isArray(spec.downstream) ? spec.downstream.map(String) : [] }
    }
    return out
  }

  saveTeamAutoBase(repo, map) {
    if (!isObject(this.settings.teamAutoBases)) this.settings.teamAutoBases = {}
    this.settings.teamAutoBases[repo] = map
    this.saveSettings()
  }

  teamStep(repo, op) {
    if (op.base) {
      this.saveTeamAutoBase(repo, op.base)
    } else if (op.snapshot) {
      this.readTeamManifest(repo)
      const files = {}
      for (const dir of ['rows','standards','codebooks','bindings','lineage']) {
        for (const name of this.teamFiles(path.join(repo, dir))) files[dir+'/'+name] = this.teamRead(path.join(repo,dir,name))
      }
      return {files}
    } else {
      if (!teamEngine.resource.test(op.path)) throw Error('无效的共享路径')
      const target = path.join(repo,op.path)
      ensureDir(path.dirname(target))
      if (fs.realpathSync(path.dirname(target)) !== path.dirname(target)) throw Error('共享目录包含链接')
      const original = fs.existsSync(target) ? this.teamRead(target) : null
      if (original !== op.before) throw Error('文件已变化，请重新预览 '+op.path)
      if (op.after === null) fs.unlinkSync(target)
      else {
        if (Buffer.byteLength(op.after) > 2000000) throw Error('文件超过 2 MB '+op.path)
        const tmp = target+'.'+crypto.randomUUID()
        fs.writeFileSync(tmp,op.after,{flag:'wx'})
        try { fs.renameSync(tmp,target) } finally { fs.rmSync(tmp,{force:true}) }
      }
    }
    return {}
  }

  async githubMetadata(name,repo) {
    return execFileP('gh',['api','--hostname','github.com','repos/'+name,
      '--jq','[.full_name,.visibility,.permissions.push,.archived,.default_branch]|@tsv'],
      {cwd:repo,timeout:30000,env:{GH_PROMPT_DISABLED:'1',GH_NO_UPDATE_NOTIFIER:'1'}})
  }

  async runTeamEngine(input) {
    const {repo}=input
    if (this.cloud.active(repo)) return this.cloud.run(input)
    const engine=teamEngine.run(input,canonicalHash)
    let reply=engine.next()
    while (!reply.done) {
      const op=reply.value
      let value
      try {
        if (op.github) {
          value = await this.githubMetadata(op.github,repo)
        } else value=op.git ? await this.gitAsync(op.git,repo) : this.teamStep(repo,op)
      } catch (error) { value={error:error.message} }
      reply=engine.next(value)
    }
    return reply.value
  }

  async githubConnect(d) {
    const root=path.join(this.dataDir,'Teams')
    ensureDir(root)
    const repo=fs.mkdtempSync(path.join(fs.realpathSync(root),'github-'))
    const result=await this.runTeamEngine({repo,request:{mode:'github',url:d.url,author:d.author,protocol:d.protocol}})
    if (!result.ok) {
      fs.rmSync(repo,{recursive:true,force:true})
      throw Error(result.message)
    }
    this.settings.teamRepoPath=repo
    this.saveSettings()
    this.emit('teamLoaded',{...this.teamPayload(),github:result.github})
  }

  async teamConnect(d) {
    if (this.teamSyncing) throw Error('正在同步，请稍候')
    const create = d.mode === 'create'
    const author = String(d.author||'').trim(), name = String(d.name||'').trim()
    if (!author || author.length>60 || /[<>\r\n]/.test(author) || (create && (!name || name.length>80))) throw Error('请填写有效的署名和团队名称')
    this.teamSyncing = true
    try {
      if (d.mode==='github') return await this.githubConnect(d)
      const result = await this.dialog.showOpenDialog({properties:['openDirectory'], title:create?'选择新团队库的共享父目录':'选择共享目录中的 QueryShelf-Team.git'})
      if (result.canceled || !result.filePaths?.length) { this.emit('teamConnectCancelled',{}); return }
      const folder = fs.realpathSync(result.filePaths[0])
      let remote = path.join(folder,'QueryShelf-Team.git')
      if (!create && !fs.existsSync(remote)) remote = folder
      const root = path.join(this.dataDir,'Teams')
      ensureDir(root)
      const repo = path.join(fs.realpathSync(root),sha256(remote).slice(0,24))
      const git = async (...args) => {
        const result = await this.gitAsync(args,root)
        if (result.status !== 0) throw Error('Git '+args[0]+' 失败，请检查 Git 安装、共享盘连接和目录权限。'+String(result.stderr||'').slice(0,250))
        return result.stdout.trim()
      }
      if (create) {
        if (fs.existsSync(remote) || fs.existsSync(repo)) throw Error('团队目录已存在，请加入已有团队或选择新的父目录。')
        fs.mkdirSync(remote)
        await git('init','--bare','--shared=group','--initial-branch=main',remote)
      } else if (!fs.existsSync(path.join(remote,'HEAD')) || !fs.existsSync(path.join(remote,'objects'))) {
        throw Error('请选择团队的共享 Git 目录。已有本地克隆请用「选择本地克隆目录」。')
      }
      if (!fs.existsSync(repo)) await git('clone','--no-local','--',remote,repo)
      else {
        const origin=await git('-C',repo,'remote','get-url','origin')
        if (path.resolve(origin)!==path.resolve(remote)) throw Error('本地克隆的来源已变更，已停止切换')
        this.readTeamManifest(repo)
      }
      await git('-C',repo,'config','--local','user.name',author)
      await git('-C',repo,'config','--local','user.email','member@queryshelf.invalid')
      if (create) {
        await git('-C',repo,'symbolic-ref','HEAD','refs/heads/main')
        const manifest = 'queryshelf.team.json'
        fs.writeFileSync(path.join(repo,manifest),JSON.stringify({format:'queryshelf-team',schemaVersion:1,teamName:name,createdAt:new Date().toISOString()},null,2)+'\n',{flag:'wx'})
        await git('-C',repo,'add','--',manifest)
        await git('-C',repo,'commit','-m','Create QueryShelf team')
        await git('-C',repo,'push','-u','origin','HEAD:refs/heads/main')
      }
      this.readTeamManifest(repo)
      this.settings.teamRepoPath=fs.realpathSync(repo)
      this.saveSettings()
      this.emitTeamLoaded()
    } finally { this.teamSyncing=false }
  }

  async teamChoose() {
    if (this.teamSyncing) throw Error("正在同步，请稍候")
    const result = await this.dialog.showOpenDialog({ properties: ['openDirectory'], title: '选择本地克隆目录', message: '选择本机已克隆的私有团队内容目录' })
    if (result.canceled || !result.filePaths || !result.filePaths[0]) return
    const repo = fs.realpathSync(result.filePaths[0])
    this.readTeamManifest(repo)
    this.settings.teamRepoPath = repo
    this.saveSettings()
    this.emitTeamLoaded()
  }

  async teamSync(selection, request = {mode:'direct'}) {
    if (this.teamSyncing) throw Error('正在同步，请稍候')
    const repo = this.teamRepoURL()
    if (!repo) throw Error('请先选择本地克隆目录')
    if (!this.cloud.active(repo)) this.readTeamManifest(repo)
    this.teamSyncing = true
    try {
      const readOnly = ['pull','verify','rollback'].includes(request.mode)
      const snippets = {}, auto = readOnly ? {} : this.teamAutoFiles()
      if (!readOnly) for (const [id,row] of Object.entries(this.records)) {
        if (!row.ddl && safeTeamId(id)) snippets['rows/'+id+'.json'] = this.canonicalRow(row,id)
      }
      const prior = this.settings.teamAutoBases?.[repo] || {}
      const result = await this.runTeamEngine({repo, prior, auto, snippets, request:{...request,selection}})
      if (!this.cloud.active(repo) && result.ok && !result.review && !['publish','verify'].includes(request.mode)) {
        this.settings.teamSyncTimes = {...this.settings.teamSyncTimes,[repo]:Date.now()}
        this.saveSettings()
      }
      return result
    } finally { this.teamSyncing = false }
  }

  async teamPublish(d) {
    if (!safeTeamId(d.id) || !validWindowsName(d.id + '.json') || !this.records[d.id]) throw Error('找不到当前个人片段')
    const result = await this.teamSync([d.id], {mode:'publish'})
    this.emit('teamPublishResult',result)
    this.emitTeamLoaded()
  }

  // Map binding edits keyed by field key to the team repository's
  // bindings/<hash>.json files, reusing an existing file when present.
  teamWriteFiles(d) {
    const repo = this.teamRepoURL()
    const files = {...(isObject(d.files) ? d.files : {})}
    if (!isObject(d.bindings)) return files
    const existing = new Map()
    for (const name of this.teamFiles(path.join(repo, 'bindings'))) {
      try {
        const row = JSON.parse(this.teamRead(path.join(repo, 'bindings', name)))
        if (typeof row.key === 'string' && !existing.has(row.key)) existing.set(row.key, 'bindings/' + name)
      } catch {}
    }
    for (const [key, bookId] of Object.entries(d.bindings)) {
      const rel = existing.get(key) || 'bindings/' + sha256(key) + '.json'
      files[rel] = bookId === null ? null : { schemaVersion: 1, key, bookId: String(bookId) }
    }
    return files
  }

  async teamWrite(d) {
    let locked = false
    try {
      if (this.teamSyncing) throw Error('正在同步，请稍候')
      const repo = this.teamRepoURL()
      if (!repo) throw Error('请先选择本地克隆目录')
      if (!this.cloud.active(repo)) this.readTeamManifest(repo)
      this.teamSyncing = true
      locked = true
      const files = this.teamWriteFiles(d)
      const result = await this.runTeamEngine({repo,prior:{},auto:{},snippets:{},request:{
        mode:'edit',files,message:d.message||'Update team content',head:d.head,repo:d.repo,remote:d.remote
      }})
      if (!this.cloud.active(repo) && result.ok && result.pushed) {
        this.settings.teamSyncTimes = {...(this.settings.teamSyncTimes || {}), [repo]: Date.now()}
        this.saveSettings()
      }
      return result
    } catch (error) {
      return {ok: false, message: error.message || String(error)}
    } finally {
      if (locked) this.teamSyncing = false
    }
  }

  async handle(d) {
    const op = d && d.op
    const id = d && d.id
    try {
      switch (op) {
        case 'load':
          this.loadAll()
          break
        case 'shelfPreferences':
          if (typeof d.value === 'string') {
            this.settings.shelfPreferences = d.value
            this.saveSettings()
          }
          break
        case 'saveRules':
          this.rules = Array.isArray(d.rows) ? d.rows : []
          writeJSON(path.join(this.root, '.standards.json'), this.rules, true)
          this.emit('rulesSaved', this.rules)
          break
        case 'saveFeedback':
          this.feedback = d.feedback || { version: 1, tables: {}, terms: {} }
          writeJSON(path.join(this.root, '.retrieval-feedback.json'), this.feedback, true)
          this.emit('feedbackSaved', this.feedback)
          break
        case 'saveLineage':
          this.lineage = d.lineage || { version: 1, rows: {} }
          writeJSON(path.join(this.root, '.lineage.json'), this.lineage, true)
          this.emit('lineageSaved', this.lineage)
          break
        case 'saveEnums':
          this.enums = d.db || {}
          writeJSON(path.join(this.root, '.field-enums.json'), this.enums, true)
          this.emit('enumSaved', this.enums)
          break
        case 'settings':
          await this.configure(d)
          break
        case 'probe':
          await this.probe(d)
          break
        case 'cancelProbe':
          if (this.probeAbort) this.probeAbort.abort()
          break
        case 'generate':
          await this.generate(d)
          break
        case 'stop':
          if (this.generateAbort) this.generateAbort.abort()
          break
        case 'paste': {
          // Electron 45 exposes asynchronous ClipboardItems, not readHTML().
          const items = await this.clipboard.read()
          const content = async type => {
            const item = items.find(entry => entry.types.includes(type))
            return item ? (await item.getType(type)).text() : ''
          }
          const [text, html] = await Promise.all([content('text/plain'), content('text/html')])
          this.emit('paste', { text, html })
          break
        }
        case 'copy':
          await this.clipboard.writeText(d.text || '')
          this.emit('info', '已复制')
          break
        case 'folder':
          await this.shell.openPath(this.root)
          break
        case 'show': {
          const row = this.records[id]
          if (row && this.shell.showItemInFolder) this.shell.showItemInFolder(this.filePath(row))
          break
        }
        case 'upload':
          await this.upload()
          break
        case 'save':
          this.save(d.row)
          break
        case 'saveMany':
          this.saveMany(d.rows)
          break
        case 'edit':
          this.edit(id, d.row)
          break
        case 'tags':
          this.tags(d)
          break
        case 'star': {
          const row = this.records[id]
          if (!row) break
          row.star = d.star === true
          this.commitRecords(this.records)
          this.emit('changed', Object.values(this.records))
          break
        }
        case 'delete':
          this.deleteToTrash(id)
          break
        case 'restoreTrash':
          this.restoreFromTrash(id)
          break
        case 'purgeTrash':
          await this.purgeTrash(id)
          break
        case 'emptyTrash':
          await this.emptyTrash()
          break
        case 'draft':
          this.saveDraft(d)
          break
        case 'draftFolder':
          await this.shell.openPath(this.sessionsDir)
          break
        case 'history':
          this.history()
          break
        case 'restore':
          this.restore(Number(d.i))
          break
        case 'export':
          await this.exportBackup()
          break
        case 'backups':
          await this.shell.openPath(this.backupsDir)
          break
        case 'teamCloud':
          await this.cloud.connect(d)
          break
        case 'teamConnect':
          await this.teamConnect(d)
          break
        case 'teamChoose':
          await this.teamChoose()
          break
        case 'teamSync': {
          const mode = ['pull','verify','confirm','rollback'].includes(d.mode) ? d.mode : 'preview'
          const result = await this.teamSync(d.selection, {mode,remote:d.remote,repo:d.repo,management:d.management, remove:d.remove,
            token:d.token, target:d.target, head:d.head, resolutions:mode==='confirm' ? d.resolutions : {}})
          this.emit('teamSyncResult',{...result, mode, payload:this.teamPayload()})
          break
        }
        case 'teamReload':
          this.emitTeamLoaded()
          break
        case 'teamOpenFolder': {
          const repo = this.teamRepoURL()
          if (repo) await this.shell.openPath(repo)
          break
        }
        case 'teamPublish':
          await this.teamPublish(d)
          break
        case 'teamWrite': {
          const result = await this.teamWrite(d)
          this.emit('teamWriteResult',{...result, payload:this.teamPayload()})
          break
        }
        default:
          break
      }
    } catch (error) {
      const kind = ERROR_KINDS[op] || 'error'
      this.emit(kind, this.detailError(error))
    }
  }

  save(row) {
    if (!row || !['SQL', 'MD', 'HTML', 'JSON'].includes(row.kind) || typeof row.body !== 'string' || typeof row.name !== 'string' || !row.name.trim()) {
      this.emit('error', '保存内容格式无效，未保存')
      return
    }
    if (typeof row.teamSourceId === 'string' && row.teamSourceId && Object.values(this.records).some(r => r.teamSourceId === row.teamSourceId)) {
      this.emit('error', '该团队片段已加入我的片段，未重复保存')
      return
    }
    const next = { ...this.records }
    const uid = crypto.randomUUID()
    const safe = safeName(row.name)
    const created = { ...row, id: uid, file: `${safe}-${uid.slice(0, 8)}.${row.kind.toLowerCase()}`, time: row.time || now() }
    if (!created.raw) created.raw = created.body
    if (!Array.isArray(created.refs)) created.refs = []
    if (!Array.isArray(created.tips)) created.tips = []
    const target = this.filePath(created)
    ensureDir(path.dirname(target))
    this.keep(created, '归档')
    fs.writeFileSync(target, created.body, { encoding: 'utf8', flag: 'wx' })
    try {
      next[uid] = created
      this.commitRecords(next)
    } catch (error) {
      try { fs.unlinkSync(target) } catch {}
      throw error
    }
    this.emit('saved', created)
  }

  saveMany(rows) {
    if (!Array.isArray(rows) || !rows.length) throw Error('没有可保存的片段')
    const next = { ...this.records }
    const created = [], targets = []
    try {
      for (const row of rows) {
        if (!row || !['SQL', 'MD', 'HTML', 'JSON'].includes(row.kind) || typeof row.body !== 'string' || typeof row.name !== 'string' || !row.name.trim()) {
          throw Error('保存内容格式无效，未保存')
        }
        const uid = crypto.randomUUID()
        const safe = safeName(row.name)
        const item = { ...row, id: uid, file: `${safe}-${uid.slice(0, 8)}.${row.kind.toLowerCase()}`, time: row.time || now() }
        if (!item.raw) item.raw = item.body
        if (!Array.isArray(item.refs)) item.refs = []
        if (!Array.isArray(item.tips)) item.tips = []
        if (!validWindowsName(item.file)) throw Error('文件名无效或过长')
        if (typeof item.teamSourceId === 'string' && item.teamSourceId && Object.values(next).some(r => r.teamSourceId === item.teamSourceId)) continue
        const target = this.filePath(item)
        next[uid] = item; created.push(item); targets.push({ item, target })
      }
      if (!created.length) { this.emit('savedBatch', []); return }
      for (const { item, target } of targets) {
        ensureDir(path.dirname(target))
        this.keep(item, '归档')
        fs.writeFileSync(target, item.body, { encoding: 'utf8', flag: 'wx' })
      }
      this.commitRecords(next)
    } catch (error) {
      for (const { target } of targets) { try { fs.unlinkSync(target) } catch {} }
      throw error
    }
    this.emit('savedBatch', created)
  }

  edit(id, incoming) {
    const old = this.records[id]
    if (!old || !incoming || typeof incoming.body !== 'string') {
      this.emit('editError', '文件名无效或过长')
      return
    }
    const kind = old.kind
    const name = String(incoming.name || '')
    const filename = String(incoming.file || '')
    if (!name || !validWindowsName(filename) || !filename.endsWith('.' + kind.toLowerCase())) {
      this.emit('editError', '文件名无效或过长')
      return
    }
    const row = { ...incoming, id, kind, file: filename, time: old.time, star: old.star, tags: old.tags }
    for (const key of ['group', 'groupName', 'groupIndex', 'groupTotal']) if (old[key] !== undefined) row[key] = old[key]
    if (row.raw === undefined) row.raw = old.raw
    if (row.refs === undefined) row.refs = old.refs
    if (row.ddl === undefined) row.ddl = old.ddl
    if (row.modified === undefined) row.modified = now()
    const src = this.filePath(old), dst = this.filePath(row)
    let prior
    try { prior = fs.readFileSync(src, 'utf8') } catch { prior = null }
    if (prior === null || prior !== old.body) {
      this.emit('editError', '磁盘文件已在外部修改，请先另存外部版本。')
      return
    }
    if (src !== dst && fs.existsSync(dst)) {
      this.emit('editError', '文件名已存在，请换一个名称')
      return
    }
    this.keep(old, '修改前')
    ensureDir(path.dirname(dst))
    this.keep(row, '编辑版本')
    fs.writeFileSync(dst, incoming.body, { encoding: 'utf8', flag: src === dst ? 'w' : 'wx' })
    try {
      this.commitRecords({ ...this.records, [id]: row })
    } catch (error) {
      if (src === dst) fs.writeFileSync(src, prior)
      else fs.unlinkSync(dst)
      throw error
    }
    this.emit('edited', row)
    if (src !== dst) {
      try { fs.unlinkSync(src) } catch { this.emit('info', '新文件已保存，旧文件未能移除，请检查目录。') }
    }
  }

  tags(d) {
    const ids = Array.isArray(d.ids) ? d.ids : []
    const add = Array.isArray(d.add) ? d.add : []
    const remove = new Set(Array.isArray(d.remove) ? d.remove : [])
    if (!ids.length || ids.length > 1000) throw new Error('标签修改请求无效')
    const updated = []
    for (const id of ids) {
      const row = this.records[id]
      if (!row || row.ddl === true) continue
      const before = Array.isArray(row.tags) ? row.tags : []
      const tags = before.filter(t => !remove.has(t))
      for (const tag of add) if (!tags.includes(tag)) tags.push(tag)
      if (tags.length === before.length && tags.every((t, i) => t === before[i])) continue
      const next = { ...row, tags }
      this.keep(row, '标签修改前')
      this.keep(next, '标签修改后')
      this.records[id] = next
      updated.push(next)
    }
    if (updated.length) this.commitRecords(this.records)
    this.emit('tagged', { rows: updated })
  }

  moveTrashFile(src, dst, trash, records) {
    const previous = this.trash
    fs.renameSync(src, dst)
    try {
      this.commitTrash(trash)
      this.commitRecords(records)
    } catch (error) {
      try { fs.renameSync(dst, src) } finally {
        if (this.trash !== previous) this.commitTrash(previous)
      }
      throw error
    }
    this.emit('trash', Object.values(this.trash))
    this.emit('changed', Object.values(this.records))
  }

  deleteToTrash(id) {
    const row = this.records[id]
    if (!row) return
    const src = this.filePath(row)
    if (!fs.existsSync(src) || fs.readFileSync(src, 'utf8') !== row.body) throw new Error('磁盘文件有变化，已停止移入回收站')
    ensureDir(this.trashDir)
    const dest = path.join(this.trashDir, sha256(id))
    if (fs.existsSync(dest) || this.trash[id]) throw new Error('回收站中已存在同一条目')
    this.keep(row, '删除前')
    const trashed = { ...row, trashedAt: now() }
    const nextTrash = { ...this.trash, [id]: trashed }
    const nextRecords = { ...this.records }
    delete nextRecords[id]
    this.moveTrashFile(src, dest, nextTrash, nextRecords)
  }

  restoreFromTrash(id) {
    const row = this.trash[id]
    if (!row) throw new Error('回收站中没有该条目')
    if (this.records[id]) throw new Error('资料库中已存在相同条目，未恢复')
    const src = path.join(this.trashDir, sha256(id)), dst = this.filePath(row)
    if (!fs.existsSync(src)) throw new Error('回收站文件缺失，无法恢复')
    if (fs.existsSync(dst)) throw new Error('资料库原位置已有同名文件，请先处理后再恢复')
    if (fs.readFileSync(src, 'utf8') !== row.body) throw new Error('回收站文件内容异常，未恢复')
    ensureDir(path.dirname(dst))
    const restored = { ...row }
    delete restored.trashedAt
    const nextTrash = { ...this.trash }
    delete nextTrash[id]
    this.moveTrashFile(src, dst, nextTrash, { ...this.records, [id]: restored })
    this.emit('restoredTrash', id)
  }

  async purgeTrash(id) {
    const row = this.trash[id]
    if (!row) return
    const src = path.join(this.trashDir, sha256(id))
    if (fs.existsSync(src)) {
      this.keep(row, '彻底删除前')
      await this.shell.trashItem(src)
    }
    const next = { ...this.trash }
    delete next[id]
    this.commitTrash(next)
    this.emit('trash', Object.values(this.trash))
  }

  async emptyTrash() {
    const next = { ...this.trash }
    for (const id of Object.keys(next)) {
      const src = path.join(this.trashDir, sha256(id))
      try {
        if (fs.existsSync(src)) {
          this.keep(next[id], '彻底删除前')
          await this.shell.trashItem(src)
        }
        delete next[id]
      } catch {}
    }
    this.commitTrash(next)
    this.emit('trash', Object.values(this.trash))
    if (Object.keys(next).length) throw new Error('部分文件无法移入 Windows 回收站，仍保留在应用回收站中。')
  }

  saveDraft(d) {
    const value = d && d.value
    if (!value || typeof value.id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value.id) || !Array.isArray(value.turns) || typeof value.sql !== 'string' || typeof value.request !== 'string') {
      throw new Error('会话格式不完整，已停止保存')
    }
    ensureDir(this.sessionsDir)
    writeJSON(path.join(this.sessionsDir, value.id + '.json'), value, true)
    this.emit('draftSaved', Number(d.seq) || 0)
  }

  restore(i) {
    const files = this.versions.length ? this.versions : this.readVersionFiles()
    if (!Number.isInteger(i) || i < 0 || i >= files.length) throw new Error('请刷新版本列表')
    const row = JSON.parse(fs.readFileSync(path.join(this.versionsDir, files[i]), 'utf8'))
    const id = crypto.randomUUID()
    const recovered = {
      ...row, id, time: now(), name: '恢复 · ' + (row.name || ''),
      file: `Recovered-${id}.${String(row.kind || 'sql').toLowerCase()}`,
    }
    const target = this.filePath(recovered)
    ensureDir(path.dirname(target))
    fs.writeFileSync(target, recovered.body || '')
    this.records[id] = recovered
    this.commitRecords(this.records)
    this.emit('restored', recovered)
  }

  async upload() {
    const result = await this.dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      title: '选择要归档的文档',
      message: '支持 Markdown、SQL、HTML、JSON 文本文件，最大 1MB。',
      filters: [{ name: 'QueryShelf 支持的文本', extensions: ['md', 'markdown', 'txt', 'sql', 'html', 'htm', 'json'] }],
    })
    if (result.canceled || !result.filePaths) return
    const files = []
    for (const file of result.filePaths) {
      const stat = fs.statSync(file)
      if (stat.size > 1000000) throw new Error('文件过大（上限 1MB）：' + path.basename(file))
      const text = fs.readFileSync(file, 'utf8')
      files.push({ name: path.basename(file), text })
    }
    this.emit('upload', files)
  }
}

module.exports = { Host }
