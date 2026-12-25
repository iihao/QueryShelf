'use strict'

const {contextBridge,ipcRenderer}=require('electron')

// No Electron objects or IPC event objects cross into the page.
contextBridge.exposeInMainWorld('queryShelf',{
  send(message){ipcRenderer.send('shelf:request',message)},
  onMessage(callback){
    ipcRenderer.on('shelf:response',(_event,kind,data)=>callback(kind,data))
  }
})
