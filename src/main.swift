import Cocoa
import WebKit
import UniformTypeIdentifiers
typealias Row = [String:Any]
class App: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate {
 let fm = FileManager.default
 let root = FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("QueryShelf/Library")
 let client=Client()
 var versions=[URL]()
 var enums=Row()
 var enumBaseline:Data?
 var sessionHashes=[String:String]()
 var ruleBase:Data?
 var rulesReady=false
 var feedbackBase:Data?
 var feedbackReady=false
 var lineageBase:Data?
 var lineageReady=false
 var trash=[String:Row]()
 var trashBaseline:Data?
 var trashReady=false
 var teamBusy=false
 var cloudLogin:Progress?
 var baseline:Data?
 var window:NSWindow!
 var web:WKWebView!
 var records=[String:Row]()
 func applicationDidFinishLaunching(_ n:Notification){
  NSApp.appearance=NSAppearance(named:.aqua)
  let bar=NSMenu()
  NSApp.mainMenu=bar
  for (title,items) in [("QueryShelf",[("退出 QueryShelf","terminate:","q")]),("编辑",[("撤销","undo:","z"),("剪切","cut:","x"),("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")]),("窗口",[("最小化","performMiniaturize:","m"),("关闭","performClose:","w")])] {
   let menu=NSMenu(title:title)
   bar.addItem(withTitle:title,action:nil,keyEquivalent:"").submenu=menu
   for (t,a,k) in items {menu.addItem(withTitle:t,action:Selector(a),keyEquivalent:k)}
  }
  let config=WKWebViewConfiguration()
  config.userContentController.add(self,name:"host")
  web=WKWebView(frame:.zero,configuration:config)
  web.navigationDelegate=self
  web.uiDelegate=self
  window=NSWindow(contentRect:NSMakeRect(0,0,1130,730),styleMask:[.titled,.resizable,.closable,.miniaturizable],backing:.buffered,defer:false)
  let version=Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String
  window.title="QueryShelf"+(version.map{"   ·   "+$0} ?? "")
  window.minSize=NSMakeSize(900,580)
  window.delegate=self
  window.contentView=web
  window.center()
  window.setFrameAutosaveName("Library")
  window.makeKeyAndOrderFront(nil)
  NSApp.activate(ignoringOtherApps:true)
  let url=Bundle.main.url(forResource:"index",withExtension:"html")!
  web.loadFileURL(url,allowingReadAccessTo:url.deletingLastPathComponent())
 }
 var closing=false
 func windowShouldClose(_ sender:NSWindow)->Bool{
  if closing || !ready {return true}
  NSApp.terminate(nil)
  return false
 }
 func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {
  if !ready || closing {return .terminateNow}
  web.callAsyncJavaScript("return await window.finishEditing()",arguments:[:],in:nil,in:.page){ result in
   if case .success(let ok)=result,ok as? Bool == true {self.closing=true}
   sender.reply(toApplicationShouldTerminate:self.closing)
  }
  return .terminateLater
 }
 func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{true}
 func emit(_ kind:String,_ data:Any){
  web.callAsyncJavaScript("window.receive(kind,data)",arguments:["kind":kind,"data":data],in:nil,in:.page){ result in
   if case .failure(let e)=result {NSLog("%@",e.localizedDescription)}
  }
 }
 func isBundleResource(_ url:URL)->Bool{
  guard url.isFileURL,let dir=Bundle.main.resourceURL?.standardizedFileURL.path else{return false}
  let path=url.standardizedFileURL.path
  guard path.hasPrefix(dir+"/") else{return false}
  let name=String(path.dropFirst(dir.count+1))
  return !name.isEmpty && !name.contains("/")
 }
 func isLocalIndex(_ url:URL?)->Bool{
  guard let url=url,url.isFileURL,url.lastPathComponent=="index.html" else{return false}
  return isBundleResource(url)
 }
 func openExternal(_ url:URL){
  if let scheme=url.scheme?.lowercased(),scheme=="http" || scheme=="https"{NSWorkspace.shared.open(url)}
 }
 func webView(_ webView:WKWebView,decidePolicyFor navigationAction:WKNavigationAction,decisionHandler:@escaping (WKNavigationActionPolicy)->Void){
  guard let url=navigationAction.request.url else{decisionHandler(.cancel);return}
  if navigationAction.targetFrame != nil && isBundleResource(url){decisionHandler(.allow);return}
  decisionHandler(.cancel)
  openExternal(url)
 }
 func webView(_ webView:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,for navigationAction:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView?{
  if let url=navigationAction.request.url{openExternal(url)}
  return nil
 }
 func file(_ r:Row)->URL{root.appendingPathComponent(r["ddl"] as? Bool == true ? "Dictionary" : r["kind"] as! String).appendingPathComponent(r["file"] as! String)}
 var index:URL{root.appendingPathComponent(".library.json")}
 func commit(_ next:[String:Row]) throws {
  try checkIndex()
  var paths=Set<String>()
  for (key,row) in next{
   guard valid(row),row["id"] as? String==key else{throw Failure("记录格式无效，已停止写入。")}
   let dir=row["ddl"] as? Bool == true ? "Dictionary" : row["kind"] as! String
   guard paths.insert(dir+"/"+(row["file"] as! String)).inserted else{throw Failure("文件名冲突，已停止写入。")}
  }
  let bytes=try JSONSerialization.data(withJSONObject:next)
  try bytes.write(to:index,options:.atomic)
  baseline=bytes
  records=next
 }
 var ready=false
 func userContentController(_ c:WKUserContentController,didReceive m:WKScriptMessage){
  guard m.frameInfo.isMainFrame,isLocalIndex(m.frameInfo.request.url),let d=m.body as? Row,let op=d["op"] as? String else{return}
  do {
   if op=="load" {
    try directory(root)
    emit("settings",client.settings)
    if let prefs=UserDefaults.standard.string(forKey:"shelfPreferences"){emit("shelfPreferences",prefs)}
    if fm.fileExists(atPath:index.path){
     let bytes=try Data(contentsOf:index)
     guard let loaded=try JSONSerialization.jsonObject(with:bytes) as? [String:Row] else {throw CocoaError(.fileReadCorruptFile)}
     guard loaded.allSatisfy({valid($0.value) && $0.key==$0.value["id"] as? String}) else{throw Failure("索引异常，已停止写入。")}
     baseline=bytes
     records=loaded
    }
    if baseline==nil && (try? fm.contentsOfDirectory(atPath:root.path).contains(where:{!$0.hasPrefix(".")}))==true{throw Failure("索引缺失，已暂停写入，请从备份恢复。")}
    let imported=home.appendingPathComponent("Backups/.initialized-v3")
    if !fm.fileExists(atPath:imported.path){
     try directory(vault)
     for row in records.values{try keep(row,"升级前")}
     try Data().write(to:imported,options:.withoutOverwriting)
    }
    do{try loadEnums()}catch{emit("enumError","枚举备注读取失败，已暂停修改备注。")}
    do{try loadRules()}catch{emit("rulesError","口径读取失败，已保护原文件。")}
    do{try loadFeedback()}catch{emit("feedbackError","检索反馈读取失败，已保护原文件。")}
    do{try loadLineage()}catch{emit("lineageError","血缘配置读取失败，已保护原文件。")}
    ready=true
    emit("loaded",Array(records.values))
    do{try loadTrash()}catch{emit("trashError","回收站读取失败，已保护原文件。")}
    do{try loadConversations()}catch{emit("draftError","会话读取失败，原文件已保留。")}
    emitTeamLoaded()
    if CommandLine.arguments.contains("--trash"){emit("openTrash",true)}
    if CommandLine.arguments.contains("--ai"){emit("openAI",true)}
    if CommandLine.arguments.contains("--chats"){emit("openChats",true)}
    if CommandLine.arguments.contains("--lineage"){emit("openLineage",true)}
    if CommandLine.arguments.contains("--rules"){emit("openRules",true)}
    if CommandLine.arguments.contains("--books"){emit("openBooks",true)}
    if CommandLine.arguments.contains("--dictionary"){emit("openDictionary",true)}
    return
   }
   if op=="backups"{try directory(home.appendingPathComponent("Backups"));NSWorkspace.shared.open(home.appendingPathComponent("Backups"));return}
   guard ready else {emit("error","索引未加载，写入已暂停");return}
   let id=d["id"] as? String ?? ""
   var next=records
   if ["save","saveMany","edit","delete","star","tags","restore"].contains(op){try checkIndex()}
   switch op {
   case "teamCloud","teamConnect","teamChoose","teamSync","teamReload","teamOpenFolder","teamPublish","teamWrite":teamReceive(d)
   case "shelfPreferences":
    if let value=d["value"] as? String {UserDefaults.standard.set(value,forKey:"shelfPreferences")}
   case "saveRules":try saveRules(d)
   case "saveFeedback":try saveFeedback(d)
   case "saveLineage":try saveLineage(d)
   case "saveEnums":try updateEnums(d)
   case "cancelProbe":client.cancelProbe()
   case "probe":
    let token=d["token"] as? Int ?? -1
    do{try client.probe(d){[weak self] result in
     var response=result;response["token"]=token;self?.emit("probeResult",response)
    }}catch{emit("probeResult",["token":token,"error":error.localizedDescription])}
   case "settings": emit("configured",try client.configure(d))
   case "generate":
    let token=d["token"] as? Int ?? 0
    do {try client.generate(d){[weak self] k,v in self?.emit("generation",["token":token,"kind":k,"value":v])}}
    catch {emit("generation",["token":token,"kind":"aiError","value":error.localizedDescription])}
   case "stop": client.task?.cancel()
   case "draft": if let value=d["value"] as? Row{try saveDraft(value);emit("draftSaved",d["seq"] ?? 0)}
   case "export":try exportPanel()
   case "history": try history()
   case "restore":try recover(d["i"] as? Int ?? -1)
   case "draftFolder":try directory(draft.deletingLastPathComponent());NSWorkspace.shared.open(draft.deletingLastPathComponent())
   case "paste":
    let board=NSPasteboard.general
    emit("paste",["text":board.string(forType:.string) ?? "","html":board.string(forType:.html) ?? ""])
   case "upload":
    let panel=NSOpenPanel()
    panel.canChooseFiles=true
    panel.canChooseDirectories=false
    panel.allowsMultipleSelection=true
    panel.title="选择要归档的文档"
    panel.message="支持 Markdown、SQL、HTML、JSON 文本文件，最大 1MB；读取后按类型归档到本地资料库。"
    panel.prompt="上传归档"
    panel.allowedContentTypes=["md","markdown","txt","sql","html","htm","json"].compactMap{UTType(filenameExtension:$0)}
    if panel.runModal() == .OK{
     var files=[Row]()
     for url in panel.urls{
      guard url.resolvingSymlinksInPath().path==url.path else{throw Failure("所选文件含符号链接，已取消上传")}
      let size=try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0
      guard size<=1_000_000 else{throw Failure("文件过大（上限 1MB）："+url.lastPathComponent)}
      let data=try Data(contentsOf:url)
      guard let text=String(data:data,encoding:.utf8) else{throw Failure("仅支持 UTF-8 文本文件："+url.lastPathComponent)}
      files.append(["name":url.lastPathComponent,"text":text])
     }
     emit("upload",files)
    }
   case "copy":
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(d["text"] as? String ?? "",forType:.string)
    emit("info","已复制")
   case "folder": NSWorkspace.shared.open(root)
   case "show":
    if let r=records[id]{NSWorkspace.shared.activateFileViewerSelecting([file(r)])}
   case "saveMany":try saveMany(d)
   case "save":
    guard var r=d["row"] as? Row, let k=r["kind"] as? String,["SQL","MD","HTML","JSON"].contains(k),let body=r["body"] as? String,let name=r["name"] as? String,!name.isEmpty else{emit("error","保存内容格式无效，未保存");return}
    if r["time"]==nil{r["time"]=Date().timeIntervalSince1970*1000}
    let uid=UUID().uuidString
    r["id"]=uid
    let safe=String(name.replacingOccurrences(of:"[^\\p{L}\\p{N}_.-]+",with:"_",options:.regularExpression).prefix(45))
    r["file"]="\(safe)-\(uid.prefix(8)).\(k.lowercased())"
    guard valid(r) else{emit("error","保存内容格式无效，未保存");return}
    if let tags=r["tags"] as? [String],!tagsOK(tags){emit("error","标签格式无效，未保存");return}
    if let source=r["teamSourceId"] as? String,!source.isEmpty,records.values.contains(where:{$0["teamSourceId"] as? String==source}){emit("error","该团队片段已加入我的片段，未重复保存");return}
    let url=file(r)
    try directory(url.deletingLastPathComponent())
    try keep(r,"归档")
    try Data(body.utf8).write(to:url,options:.withoutOverwriting)
    next[uid]=r
    do {try commit(next)} catch {try? fm.removeItem(at:url);throw error}
    emit("saved",r)
   case "edit":
    guard let old=records[id],let k=old["kind"] as? String,var r=d["row"] as? Row,
          let name=r["name"] as? String,let filename=r["file"] as? String,
          !name.isEmpty,!filename.hasPrefix("."),!filename.contains("/"),!filename.contains(":"),
          filename.hasSuffix("."+k.lowercased()),filename.utf8.count<=255,
          let text=r["body"] as? String else {emit("editError","文件名无效或过长");return}
    r["id"]=id;r["kind"]=k;r["time"]=old["time"];r["star"]=old["star"];r["tags"]=old["tags"];r["group"]=old["group"];r["groupName"]=old["groupName"];r["groupIndex"]=old["groupIndex"];r["groupTotal"]=old["groupTotal"]
    if r["raw"]==nil{r["raw"]=old["raw"]}
    if r["refs"]==nil{r["refs"]=old["refs"]}
    if r["ddl"]==nil{r["ddl"]=old["ddl"]}
    if r["modified"]==nil{r["modified"]=Date().timeIntervalSince1970*1000}
    guard valid(r) else{emit("editError","记录格式无效，未保存");return}
    let src=file(old),dst=file(r)
    guard src.resolvingSymlinksInPath().path==src.path else{throw Failure("拒绝修改符号链接")}
    let prior=try Data(contentsOf:src)
    guard prior==Data((old["body"] as! String).utf8) else {emit("editError","磁盘文件已在外部修改，请先另存外部版本。");return}
    try keep(old,"修改前")


    let fresh=Data(text.utf8)
    try directory(dst.deletingLastPathComponent())
    next[id]=r
    if src.path != dst.path && fm.fileExists(atPath:dst.path){throw Failure("文件名已存在，请换一个名称")}
    try keep(r,"编辑版本")
    if src.path==dst.path{
     try fresh.write(to:src,options:.atomic)
     do {try commit(next)} catch {try prior.write(to:src,options:.atomic);throw error}
    }else{
     guard !fm.fileExists(atPath:dst.path) else {emit("editError","文件名已存在，请换一个名称");return}
     try fresh.write(to:dst,options:.withoutOverwriting)
     do {try commit(next)} catch {try? fm.removeItem(at:dst);throw error}
     do {guard try Data(contentsOf:src)==prior else{throw Failure("外部修改")};try fm.removeItem(at:src)} catch {emit("info","旧文件未能移除，请检查目录")}
    }

    emit("edited",r)
   case "tags":
    guard let ids=d["ids"] as? [String],!ids.isEmpty,Set(ids).count==ids.count,
          let add=d["add"] as? [String],let remove=d["remove"] as? [String] else{throw Failure("标签修改请求无效")}
    guard ids.count<=1000 else{throw Failure("一次最多修改 1000 条片段，请分批选择。")}
    let deleted=Set(remove)
    guard tagsOK(add),deleted.isDisjoint(with:add) else{throw Failure("标签格式无效（最多 50 个，每个不超过 100 字）")}
    // Apply just the requested edits to each original. Validate the full batch
    // before writing any snapshots, then swap the index once.
    var updated=[(before:Row,after:Row)]()
    for target in ids{
     guard let row=records[target] else{throw Failure("找不到原文件，请重新选择。")}
     if row["ddl"] as? Bool == true{continue}
     let original=row["tags"] as? [String] ?? []
     var tags=original.filter{!deleted.contains($0)}
     for tag in add where !tags.contains(tag){tags.append(tag)}
     if tags==original{continue}
     guard tagsOK(tags) else{throw Failure("「"+(row["name"] as? String ?? target)+"」的标签超过限制，整批未保存。每条片段最多 50 个标签，每个不超过 100 字。")}
     var changed=row
     changed["tags"]=tags
     next[target]=changed
     updated.append((row,changed))
    }
    if !updated.isEmpty{
     for change in updated{
      try keep(change.before,"标签修改前")
      try keep(change.after,"标签修改后")
     }
     try commit(next)
    }
    emit("tagged",["rows":updated.map{$0.after}])
   case "star":
    guard var row=records[id],let star=d["star"] as? Bool else{emit("error","收藏状态无效，未保存");return}
    row["star"]=star
    next[id]=row
    try commit(next);emit("changed",Array(records.values))
   case "delete":
    guard trashReady else{throw Failure("回收站未加载，已停止移除")}
    guard let r=records[id] else{return}
    let url=file(r)
    guard url.resolvingSymlinksInPath().path==url.path,try Data(contentsOf:url)==Data((r["body"] as! String).utf8) else{throw Failure("磁盘文件有变化，已停止移入回收站")}
    guard trash[id]==nil else{throw Failure("回收站中已存在同一条目")}
    let dest=trashURL(id)
    guard !fm.fileExists(atPath:dest.path) else{throw Failure("回收站文件已存在，未移入")}
    try checkIndex();try checkTrash()
    try keep(r,"删除前")
    var row=r
    row["trashedAt"]=Date().timeIntervalSince1970*1000
    var oldTrash=trash
    oldTrash[id]=nil
    var nextTrash=trash;nextTrash[id]=row
    var nextRecords=records;nextRecords.removeValue(forKey:id)
    let oldTrashBase=trashBaseline
    try directory(trashDir)
    try fm.moveItem(at:url,to:dest)
    do{
     try commitTrash(nextTrash)
     try commit(nextRecords)
    }catch{
     trash=oldTrash
     try? restoreTrashBaseline(oldTrashBase)
     try? fm.moveItem(at:dest,to:url)
     throw error
    }
    emit("trash",Array(trash.values))
    emit("changed",Array(records.values))
   case "restoreTrash":
    guard trashReady else{throw Failure("回收站未加载，已停止恢复")}
    guard let r=trash[id] else{throw Failure("回收站中没有该条目")}
    guard records[id]==nil else{throw Failure("资料库中已存在相同条目，未恢复")}
    let src=trashURL(id),dest=file(r)
    guard fm.fileExists(atPath:src.path) else{throw Failure("回收站文件缺失，无法恢复")}
    guard src.resolvingSymlinksInPath().path==src.path,dest.resolvingSymlinksInPath().path==dest.path else{throw Failure("路径异常，已停止恢复")}
    guard !fm.fileExists(atPath:dest.path) else{throw Failure("资料库原位置已有同名文件，请先处理后再恢复")}
    let bytes=try Data(contentsOf:src)
    guard bytes==Data((r["body"] as! String).utf8) else{throw Failure("回收站文件内容异常，未恢复")}
    try checkIndex();try checkTrash()
    var row=r;row.removeValue(forKey:"trashedAt")
    var nextTrash=trash;nextTrash.removeValue(forKey:id)
    var nextRecords=records;nextRecords[id]=row
    let oldTrash=trash,oldTrashBase=trashBaseline
    try directory(dest.deletingLastPathComponent())
    try fm.moveItem(at:src,to:dest)
    do{
     try commitTrash(nextTrash)
     try commit(nextRecords)
    }catch{
     trash=oldTrash
     try? restoreTrashBaseline(oldTrashBase)
     try? fm.moveItem(at:dest,to:src)
     throw error
    }
    emit("trash",Array(trash.values))
    emit("changed",Array(records.values))
    emit("restoredTrash",id)
   case "purgeTrash":
    guard trashReady else{throw Failure("回收站未加载，已停止删除")}
    guard let r=trash[id] else{return}
    let src=trashURL(id)
    try checkTrash()
    if fm.fileExists(atPath:src.path){
     guard src.resolvingSymlinksInPath().path==src.path else{throw Failure("回收站文件路径异常，未删除")}
     try keep(r,"彻底删除前")
     try fm.trashItem(at:src,resultingItemURL:nil)
    }
    var nextTrash=trash;nextTrash.removeValue(forKey:id)
    try commitTrash(nextTrash)
    emit("trash",Array(trash.values))
   case "emptyTrash":
    guard trashReady else{throw Failure("回收站未加载，已停止清空")}
    try checkTrash()
    var nextTrash=trash,removed=0
    var failed=[String]()
    for (key,r) in trash{
     let src=trashURL(key)
     do{
      if fm.fileExists(atPath:src.path){
       guard src.resolvingSymlinksInPath().path==src.path else{throw Failure("路径异常")}
       try keep(r,"彻底删除前")
       try fm.trashItem(at:src,resultingItemURL:nil)
      }
      nextTrash.removeValue(forKey:key);removed+=1
     }catch{failed.append((r["name"] as? String ?? key)+"："+error.localizedDescription)}
    }
    if removed>0{try commitTrash(nextTrash)}
    emit("trash",Array(trash.values))
    if !failed.isEmpty{throw Failure("已彻底删除 "+String(removed)+" 项，"+String(failed.count)+" 项失败："+failed.prefix(2).joined(separator:"；"))}
   default: break
   }
  }catch{
   let errors=["tags":"tagError","saveRules":"rulesError","saveFeedback":"feedbackError","saveLineage":"lineageError","saveEnums":"enumError","edit":"editError","generate":"aiError","settings":"settingsError","draft":"draftError","load":"loadError","restore":"versionError","history":"versionError","export":"versionError","restoreTrash":"trashError","purgeTrash":"trashError","emptyTrash":"trashError"]
   emit(errors[op] ?? "error",error.localizedDescription)
  }
 }
}
umask(0o077)
let app=NSApplication.shared
let delegate=App()
app.delegate=delegate
app.setActivationPolicy(.regular)
app.run()
