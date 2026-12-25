'use strict'

const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { app, BrowserWindow, Menu, dialog, shell, clipboard, ipcMain, safeStorage } = require('electron')
const { Host } = require('./host.cjs')

if (process.env.QUERYSHELF_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.QUERYSHELF_USER_DATA))
} else if (process.platform === 'win32') {
  app.setPath('userData', path.join(app.getPath('appData'), 'QueryShelf'))
} else {
  // Running the Electron shell on macOS is for development only. Keep it away
  // from the native Swift app's real Application Support directory by default.
  app.setPath('userData', path.join(app.getPath('appData'), 'QueryShelf-Desktop'))
}

const page = path.join(__dirname, 'dist', 'index.html')
const pageURL = pathToFileURL(page).href
const trusted = url => url?.split('#', 1)[0] === pageURL
let win = null
let host = null
let closing = false

function emit(kind, data) {
  if (win && !win.isDestroyed() && trusted(win.webContents.getURL())) win.webContents.send('shelf:response', kind, data)
}

function createMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { role: 'quit', label: '退出 QueryShelf' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    { label: '窗口', submenu: [{ role: 'minimize', label: '最小化' }, { role: 'close', label: '关闭' }] },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow() {
  win = new BrowserWindow({
    width: 1130,
    height: 730,
    minWidth: 900,
    minHeight: 580,
    title: 'QueryShelf · ' + app.getVersion(),
    icon: path.join(__dirname, 'dist', 'Brand.png'),
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  win.setMenuBarVisibility(false)
  const web = win.webContents
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.on('will-navigate', event => {
    event.preventDefault()
    if (!URL.canParse(event.url)) return
    const url = new URL(event.url)
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
      shell.openExternal(url.href).catch(() => emit('info', '无法打开外部链接'))
    }
  })
  web.on('will-redirect', event => event.preventDefault())
  web.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  web.session.setPermissionCheckHandler(() => false)
  web.session.on('will-download', event => event.preventDefault())
  win.loadFile(page).catch(error => dialog.showErrorBox('无法加载 QueryShelf', error.message))
  let saving = false
  win.on('close', event => {
    if (closing || web.isCrashed() || !trusted(web.getURL())) return
    event.preventDefault()
    if (saving) return
    saving = true
    web.executeJavaScript('typeof window.finishEditing === "function" ? window.finishEditing() : true')
      .then(ok => {
        if (ok) {
          closing = true
          win.close()
        }
      })
      .catch(error => dialog.showErrorBox('无法保存修改', error.message))
      .finally(() => { saving = false })
  })
  win.on('closed', () => { win = null })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  app.whenReady().then(start).catch(error => {
    dialog.showErrorBox('无法启动 QueryShelf', error.message)
    app.exit(1)
  })
}

function start() {
  createMenu()
  host = new Host({
    dataDir: app.getPath('userData'),
    emit,
    dialog: { showOpenDialog: options => dialog.showOpenDialog(win, options) },
    shell: { openPath: target => shell.openPath(target), showItemInFolder: target => shell.showItemInFolder(target), trashItem: target => shell.trashItem(target) },
    clipboard,
    encryption: {
      isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
      encryptString: text => safeStorage.encryptString(text).toString('base64'),
      decryptString: encoded => safeStorage.decryptString(Buffer.from(encoded, 'base64')),
    },
  })
  ipcMain.on('shelf:request', (event, message) => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) return
    if (!trusted(event.senderFrame?.url) || typeof message?.op !== 'string') return
    host.handle(message)
  })
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) { closing = false; createWindow() } })
}

app.on('window-all-closed', () => app.quit())
