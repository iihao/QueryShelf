'use strict'

const path = require('node:path')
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

let win = null
let host = null
let closing = false

function emit(kind, data) {
  if (win && !win.isDestroyed()) win.webContents.send('host-reply', kind, data)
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
    title: 'QueryShelf',
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.loadFile(path.join(__dirname, 'dist', 'index.html'))
  win.on('close', event => {
    if (closing) return
    event.preventDefault()
    win.webContents.executeJavaScript('typeof window.finishEditing === "function" ? window.finishEditing() : true')
      .then(ok => {
        if (ok) {
          closing = true
          win.close()
        }
      })
      .catch(() => {
        closing = true
        win.close()
      })
  })
  win.on('closed', () => { win = null })
}

app.whenReady().then(() => {
  createMenu()
  host = new Host({
    dataDir: app.getPath('userData'),
    emit,
    dialog: { showOpenDialog: options => dialog.showOpenDialog(win, options) },
    shell: { openPath: target => shell.openPath(target), showItemInFolder: target => shell.showItemInFolder(target), trashItem: target => shell.trashItem(target) },
    clipboard: { readText: () => clipboard.readText(), readHTML: () => clipboard.readHTML(), writeText: text => clipboard.writeText(text) },
    encryption: {
      isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
      encryptString: text => safeStorage.encryptString(text).toString('base64'),
      decryptString: encoded => safeStorage.decryptString(Buffer.from(encoded, 'base64')),
    },
  })
  ipcMain.on('host', (_event, message) => {
    host.handle(message)
  })
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) { closing = false; createWindow() } })
})

app.on('window-all-closed', () => app.quit())
