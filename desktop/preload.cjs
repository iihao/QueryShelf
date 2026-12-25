'use strict'

const { ipcRenderer } = require('electron')

window.webkit = {
  messageHandlers: {
    host: {
      postMessage(message) {
        ipcRenderer.send('host', message)
      },
    },
  },
}

ipcRenderer.on('host-reply', (_event, kind, data) => {
  if (typeof window.receive === 'function') window.receive(kind, data)
})
