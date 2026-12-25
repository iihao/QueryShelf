import Cocoa

private let teamManifestName="queryshelf.team.json"

private func teamTrim(_ value:String)->String{value.trimmingCharacters(in:.whitespacesAndNewlines)}
private func teamSafeID(_ value:String)->Bool{
 guard !value.isEmpty,value.count<=120 else{return false}
 let allowed=CharacterSet(charactersIn:"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
 return value.unicodeScalars.allSatisfy{allowed.contains($0)} && !value.hasPrefix(".")
}
private func teamSanitizedRemote(_ raw:String)->String{
 if var components=URLComponents(string:raw){
  components.user=nil;components.password=nil
  return components.string ?? ""
 }
 return raw
}

extension App {
 func teamRepoURL()->URL?{
  let defaults=UserDefaults.standard
  if let path=defaults.string(forKey:"teamRepoPath"),!path.isEmpty{
   return URL(fileURLWithPath:path).resolvingSymlinksInPath().standardizedFileURL
  }
  let fallback=home.appendingPathComponent("Team").resolvingSymlinksInPath().standardizedFileURL
  if fm.fileExists(atPath:fallback.appendingPathComponent(teamManifestName).path){return fallback}
  return nil
 }

 func readTeamManifest(_ repo:URL)throws->Row{
  let url=repo.appendingPathComponent(teamManifestName)
  guard url.resolvingSymlinksInPath().standardizedFileURL.path==url.standardizedFileURL.path,
        let attrs=try? fm.attributesOfItem(atPath:url.path),attrs[.type] as? FileAttributeType == .typeRegular else{throw Failure("团队仓库缺少 queryshelf.team.json，或文件不是普通文件。")}
  guard let data=try? Data(contentsOf:url),data.count<=1_000_000 else{throw Failure("团队清单无法读取或超出大小限制。")}
  guard let obj=try JSONSerialization.jsonObject(with:data) as? Row,
        obj["format"] as? String=="queryshelf-team",obj["schemaVersion"] as? Int==1,
        let name=obj["teamName"] as? String,!name.isEmpty else{throw Failure("团队清单格式无效：需要 queryshelf-team v1。")}
  return obj
 }

 func runTeamCommand(_ args:[String],cwd:URL,timeout:TimeInterval=120)->(status:Int32,stdout:String,stderr:String){
  let process=Process()
  process.executableURL=URL(fileURLWithPath:"/usr/bin/git")
  process.arguments=["-c","core.hooksPath=/dev/null","--no-pager"]+args
  process.currentDirectoryURL=cwd
  var env=ProcessInfo.processInfo.environment
  env["GIT_TERMINAL_PROMPT"]="0";env["GCM_INTERACTIVE"]="never";env["LC_ALL"]="C";env["LANG"]="C"
  process.environment=env
  let out=Pipe(),err=Pipe()
  process.standardOutput=out;process.standardError=err;process.standardInput=FileHandle.nullDevice
  do{try process.run()}catch{return (-1,"",error.localizedDescription)}
  let lock=NSLock(),group=DispatchGroup()
  var outData=Data(),errData=Data()
  func capture(_ pipe:Pipe,_ isOut:Bool){
   group.enter()
   DispatchQueue.global().async{
    let data=pipe.fileHandleForReading.readDataToEndOfFile()
    lock.lock();if isOut{outData.append(data)}else{errData.append(data)};lock.unlock()
    group.leave()
   }
  }
  capture(out,true);capture(err,false)
  if group.wait(timeout:.now()+timeout) == .timedOut{process.terminate();_=group.wait(timeout:.now()+3)}
  process.waitUntilExit()
  return (process.terminationStatus,String(decoding:outData,as:UTF8.self),String(decoding:errData,as:UTF8.self))
 }

 func teamStatus(_ repo:URL)->Row{
  var state:Row=["git":false,"dirty":0,"branch":"","upstream":"","ahead":0,"behind":0,"lastCommit":"","lastCommitAt":0.0,"lastSync":UserDefaults.standard.double(forKey:"teamLastSync"),"remote":""]
  let inside=runTeamCommand(["rev-parse","--is-inside-work-tree"],cwd:repo,timeout:8)
  guard inside.status==0,teamTrim(inside.stdout)=="true" else{return state}
  state["git"]=true
  let branch=runTeamCommand(["branch","--show-current"],cwd:repo,timeout:8)
  let branchName=teamTrim(branch.stdout);state["branch"]=branchName
  let remote=runTeamCommand(["remote","get-url","origin"],cwd:repo,timeout:8)
  if remote.status==0{state["remote"]=teamSanitizedRemote(teamTrim(remote.stdout))}
  let upstream=runTeamCommand(["rev-parse","--abbrev-ref","--symbolic-full-name","@{u}"],cwd:repo,timeout:8)
  if upstream.status==0{
   state["upstream"]=teamTrim(upstream.stdout)
   let counts=runTeamCommand(["rev-list","--left-right","--count","HEAD...@{u}"],cwd:repo,timeout:8)
   if counts.status==0{
    let parts=teamTrim(counts.stdout).split(whereSeparator:{$0==" " || $0=="\t"}).map{Int($0) ?? 0}
    if parts.count>=2{state["ahead"]=parts[0];state["behind"]=parts[1]}
   }
  }
  let dirty=runTeamCommand(["status","--porcelain=v1","--untracked-files=normal"],cwd:repo,timeout:8)
  if dirty.status==0{state["dirty"]=dirty.stdout.split(separator:"\n",omittingEmptySubsequences:true).count}
  let log=runTeamCommand(["log","-1","--format=%h%n%ct%n%s"],cwd:repo,timeout:8)
  if log.status==0{
   let lines=teamTrim(log.stdout).components(separatedBy:"\n")
   if lines.count>=2{state["lastCommit"]=lines[0];state["lastCommitAt"]=(Double(lines[1]) ?? 0)*1000}
   if lines.count>=3{state["lastCommitTitle"]=lines[2]}
  }
  return state
 }

 func readTeamJSON(_ url:URL,limit:Int=2_000_000)throws->Row{
  guard url.resolvingSymlinksInPath().standardizedFileURL.path==url.standardizedFileURL.path else{throw Failure("路径包含符号链接")}
  guard let attrs=try? fm.attributesOfItem(atPath:url.path),attrs[.type] as? FileAttributeType == .typeRegular else{throw Failure("不是普通文件")}
  let data=try Data(contentsOf:url)
  guard data.count<=limit else{throw Failure("文件超过大小限制")}
  guard let obj=try JSONSerialization.jsonObject(with:data) as? Row else{throw Failure("JSON 格式无效")}
  return obj
 }

 func teamPayload()->Row{
  guard let repo=teamRepoURL() else{return ["configured":false]}
  do{
   let manifest=try readTeamManifest(repo)
   var rows=[Row](),standards=[Row](),books=[Row](),lineage=Row(),bindings=Row(),problems=[String]()
   let rowsDir=repo.appendingPathComponent("rows")
   if fm.fileExists(atPath:rowsDir.path){
    let files=try fm.contentsOfDirectory(at:rowsDir,includingPropertiesForKeys:nil).filter{$0.pathExtension=="json"}.sorted{$0.lastPathComponent<$1.lastPathComponent}
    for url in files{
     do{
      var r=try readTeamJSON(url)
      let id=url.deletingPathExtension().lastPathComponent
      guard teamSafeID(id),r["id"] as? String==id,let kind=r["kind"] as? String,["SQL","MD","HTML","JSON"].contains(kind),let name=r["name"] as? String,!name.isEmpty else{throw Failure("记录标识、类型或名称为空")}
      let body=r["body"] as? String ?? r["raw"] as? String ?? ""
      guard !body.isEmpty else{throw Failure("正文为空")}
      if r["raw"]==nil{r["raw"]=body};if r["body"]==nil{r["body"]=body}
      r["team"]=true
      rows.append(r)
     }catch{problems.append("rows/\(url.lastPathComponent)：\(error.localizedDescription)")}
    }
   }
   let standardsDir=repo.appendingPathComponent("standards")
   if fm.fileExists(atPath:standardsDir.path){
    for url in try fm.contentsOfDirectory(at:standardsDir,includingPropertiesForKeys:nil).filter({$0.pathExtension=="json"}){
     do{
      var r=try readTeamJSON(url);let id=url.deletingPathExtension().lastPathComponent
      guard teamSafeID(id),r["id"] as? String==id,let name=r["name"] as? String,!name.isEmpty,let sql=r["sql"] as? String,!sql.isEmpty else{throw Failure("口径标识、名称或条件缺失")}
      if r["aliases"]==nil{r["aliases"]=[String]()};if r["note"]==nil{r["note"]=""};if r["enabled"]==nil{r["enabled"]=true}
      r["team"]=true;standards.append(r)
     }catch{problems.append("standards/\(url.lastPathComponent)：\(error.localizedDescription)")}
    }
   }
   let booksDir=repo.appendingPathComponent("codebooks")
   if fm.fileExists(atPath:booksDir.path){
    for url in try fm.contentsOfDirectory(at:booksDir,includingPropertiesForKeys:nil).filter({$0.pathExtension=="json"}){
     do{
      var r=try readTeamJSON(url);let id=url.deletingPathExtension().lastPathComponent
      guard teamSafeID(id),r["id"] as? String==id,let name=r["name"] as? String,!name.isEmpty,let items=r["items"] as? [Row] else{throw Failure("码表标识、名称或码值缺失")}
      guard items.allSatisfy({$0["value"] is String && $0["label"] is String}) else{throw Failure("码值需要编码和中文含义")}
      r["team"]=true;if r["source"]==nil{r["source"]=""};books.append(r)
     }catch{problems.append("codebooks/\(url.lastPathComponent)：\(error.localizedDescription)")}
    }
   }
   let bookIds=Set(books.compactMap{$0["id"] as? String})
   let bindingsDir=repo.appendingPathComponent("bindings")
   if fm.fileExists(atPath:bindingsDir.path){
    for url in try fm.contentsOfDirectory(at:bindingsDir,includingPropertiesForKeys:nil).filter({$0.pathExtension=="json"}){
     do{
      let r=try readTeamJSON(url)
      guard let key=r["key"] as? String,!key.isEmpty,let bookId=r["bookId"] as? String,bookIds.contains(bookId) else{throw Failure("绑定缺少字段键或码表")}
      bindings[key]=bookId
     }catch{problems.append("bindings/\(url.lastPathComponent)：\(error.localizedDescription)")}
    }
   }
   let lineageDir=repo.appendingPathComponent("lineage")
   if fm.fileExists(atPath:lineageDir.path){
    for url in try fm.contentsOfDirectory(at:lineageDir,includingPropertiesForKeys:nil).filter({$0.pathExtension=="json"}){
     do{
      let r=try readTeamJSON(url),id=url.deletingPathExtension().lastPathComponent
      guard teamSafeID(id),r["rowId"] as? String==id,let up=r["upstream"] as? [String],let down=r["downstream"] as? [String] else{throw Failure("血缘标识或上下游缺失")}
      lineage[id]=["upstream":up,"downstream":down]
     }catch{problems.append("lineage/\(url.lastPathComponent)：\(error.localizedDescription)")}
    }
   }
   return ["configured":true,"path":repo.path,"manifest":manifest,"state":teamStatus(repo),"rows":rows,"standards":standards,"books":books,"bindings":bindings,"lineage":lineage,"problems":problems]
  }catch{
   return ["configured":false,"path":repo.path,"error":error.localizedDescription,"problems":[error.localizedDescription]]
  }
 }

 func emitTeamLoaded(){emit("teamLoaded",teamPayload())}

 func chooseTeamRepo()throws{
  let panel=NSOpenPanel()
  panel.canChooseDirectories=true;panel.canChooseFiles=false;panel.allowsMultipleSelection=false
  panel.title="选择团队内容仓库";panel.prompt="选择";panel.message="选择本机已克隆的私有团队内容目录，不需要把私有资料复制到 QueryShelf 应用目录。"
  guard panel.runModal() == .OK,let url=panel.url else{return}
  let repo=url.resolvingSymlinksInPath().standardizedFileURL
  _=try readTeamManifest(repo)
  UserDefaults.standard.set(repo.path,forKey:"teamRepoPath")
  teamConflictPaths=[];teamBusy=false
  emitTeamLoaded()
 }

 func startTeamSync()throws{
  guard !teamBusy else{throw Failure("正在同步，请稍候")}
  guard let repo=teamRepoURL() else{throw Failure("请先选择团队内容仓库")}
  _=try readTeamManifest(repo)
  teamBusy=true
  DispatchQueue.global(qos:.userInitiated).async{
   let result=self.performTeamSync(repo)
   DispatchQueue.main.async{
    self.teamBusy=false
    self.emit("teamSyncResult",result)
    self.emitTeamLoaded()
   }
  }
 }

 func performTeamSync(_ repo:URL)->Row{
  func fail(_ message:String,_ conflict:[String]=[])->Row{["ok":false,"message":message,"conflict":conflict]}
  let dirty=runTeamCommand(["status","--porcelain=v1","--untracked-files=normal"],cwd:repo,timeout:20)
  if dirty.status != 0{return fail("无法读取团队仓库状态：\(teamTrim(dirty.stderr))")}
  if !teamTrim(dirty.stdout).isEmpty{return fail("团队仓库有未提交修改，请先提交或处理后再同步。")}
  let before=runTeamCommand(["rev-parse","HEAD"],cwd:repo,timeout:15)
  if before.status != 0{return fail("团队仓库还没有提交，请先创建初始提交。")}
  let beforeHash=teamTrim(before.stdout)
  let fetched=runTeamCommand(["fetch","--prune","--no-recurse-submodules","origin"],cwd:repo,timeout:120)
  if fetched.status != 0{return fail("无法连接远端，本地内容仍可使用：\(teamTrim(fetched.stderr))")}
  let branch=runTeamCommand(["branch","--show-current"],cwd:repo,timeout:10)
  let branchName=teamTrim(branch.stdout)
  if branch.status != 0 || branchName.isEmpty{return fail("当前为分离头指针，请在团队仓库切到主分支后再同步。")}
  let upstream=runTeamCommand(["rev-parse","--abbrev-ref","--symbolic-full-name","@{u}"],cwd:repo,timeout:10)
  if upstream.status != 0{return fail("当前分支未设置上游分支，请先执行 git branch --set-upstream-to=origin/main。" )}
  let up=teamTrim(upstream.stdout)
  let counts=runTeamCommand(["rev-list","--left-right","--count","HEAD...@{u}"],cwd:repo,timeout:15)
  if counts.status != 0{return fail("无法比较本地与远端版本：\(teamTrim(counts.stderr))")}
  let parts=teamTrim(counts.stdout).split(whereSeparator:{$0==" " || $0=="\t"}).map{Int($0) ?? 0}
  let ahead=parts.count>0 ? parts[0] : 0,behind=parts.count>1 ? parts[1] : 0
  if behind>0{
   let merge=runTeamCommand(ahead==0 ? ["merge","--ff-only",up] : ["merge","--no-edit",up],cwd:repo,timeout:120)
   if merge.status != 0{
    let conflict=runTeamCommand(["diff","--name-only","--diff-filter=U"],cwd:repo,timeout:10)
    let paths=teamTrim(conflict.stdout).split(separator:"\n",omittingEmptySubsequences:true).map(String.init)
    _=runTeamCommand(["merge","--abort"],cwd:repo,timeout:15)
    teamConflictPaths=paths
    if paths.isEmpty{return fail("合并远端变更失败，已中止：\(teamTrim(merge.stderr))")}
    return fail("检测到冲突，已中止合并并保留本地完整副本。请使用 Git 工具比较并解决冲突后再同步。",paths)
   }
  }
  let outgoing=runTeamCommand(["rev-list","--count","@{u}..HEAD"],cwd:repo,timeout:15)
  if outgoing.status != 0{return fail("无法计算待上传提交：\(teamTrim(outgoing.stderr))")}
  let pushCount=Int(teamTrim(outgoing.stdout)) ?? 0
  if pushCount>0{
   let pushed=runTeamCommand(["push","origin","HEAD"],cwd:repo,timeout:120)
   if pushed.status != 0{return fail("上传失败，本地提交仍保留：\(teamTrim(pushed.stderr))")}
  }
  let after=runTeamCommand(["rev-parse","HEAD"],cwd:repo,timeout:15),afterHash=teamTrim(after.stdout)
  let changed=runTeamCommand(["diff","--name-only",beforeHash,afterHash],cwd:repo,timeout:15)
  let changedCount=changed.status==0 ? changed.stdout.split(separator:"\n",omittingEmptySubsequences:true).count : 0
  teamConflictPaths=[]
  UserDefaults.standard.set(Date().timeIntervalSince1970*1000,forKey:"teamLastSync")
  let message=changedCount>0 ? "同步完成，已更新 \(changedCount) 个团队文件" : "已是最新，无待同步变更"
  return ["ok":true,"message":message,"conflict":[String](),"changed":changedCount]
 }

 func openTeamFolder()throws{
  guard let repo=teamRepoURL() else{throw Failure("请先选择团队内容仓库")}
  guard fm.fileExists(atPath:repo.path) else{throw Failure("团队仓库目录不存在")}
  NSWorkspace.shared.open(repo)
 }

 func publishTeamItem(_ d:Row)throws{
  guard !teamBusy else{throw Failure("正在同步，请稍候")}
  guard let repo=teamRepoURL() else{throw Failure("请先选择团队内容仓库")}
  _=try readTeamManifest(repo)
  guard let id=d["id"] as? String,teamSafeID(id),let old=records[id] else{throw Failure("找不到当前个人片段")}
  let status=runTeamCommand(["status","--porcelain=v1","--untracked-files=normal"],cwd:repo,timeout:20)
  guard status.status==0,teamTrim(status.stdout).isEmpty else{throw Failure("团队仓库有未提交修改，请先同步或处理仓库后再发布。")}
  let rowsDir=repo.appendingPathComponent("rows")
  try fm.createDirectory(at:rowsDir,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
  let rel="rows/\(id).json", target=rowsDir.appendingPathComponent(id+".json")
  let prior=fm.fileExists(atPath:target.path) ? try Data(contentsOf:target) : nil
  var row:Row=["schemaVersion":1,"id":id,"kind":old["kind"]!, "name":old["name"]!,"body":old["body"]!,"raw":old["raw"] ?? old["body"]!,"ddl":old["ddl"] as? Bool ?? false,"time":old["time"] ?? 0]
  if let modified=old["modified"] as? NSNumber{row["modified"]=modified}
  let data=try JSONSerialization.data(withJSONObject:row,options:[.prettyPrinted,.sortedKeys])
  if let prior=prior,prior==data{emit("teamPublishResult",["ok":true,"message":"该片段已在团队仓库中，内容未变化。"]);return}
  try data.write(to:target,options:.atomic)
  func rollback(){
   if let prior=prior{try? prior.write(to:target,options:.atomic)}else{try? fm.removeItem(at:target)}
   _=runTeamCommand(["reset","-q","--",rel],cwd:repo,timeout:15)
  }
  let add=runTeamCommand(["add","--",rel],cwd:repo,timeout:20)
  if add.status != 0{rollback();throw Failure("无法暂存团队片段：\(teamTrim(add.stderr))")}
  let staged=runTeamCommand(["diff","--cached","--quiet","--",rel],cwd:repo,timeout:20)
  if staged.status == 0{_=runTeamCommand(["reset","-q","--",rel],cwd:repo,timeout:15);emit("teamPublishResult",["ok":true,"message":"该片段已在团队仓库中，内容未变化。"]);return}
  let message="Publish team item: \(old["name"] as? String ?? id)"
  let commit=runTeamCommand(["commit","--only","-m",message,"--",rel],cwd:repo,timeout:30)
  if commit.status != 0{rollback();throw Failure("无法提交团队片段：\(teamTrim(commit.stderr))")}
  emit("teamPublishResult",["ok":true,"message":"已保存到本机团队仓库，点击「立即同步」上传。" ])
  emitTeamLoaded()
 }

 func teamReceive(_ d:Row){
  switch d["op"] as? String ?? ""{
  case "teamChoose":do{try chooseTeamRepo()}catch{emit("teamError",error.localizedDescription)}
  case "teamSync":do{try startTeamSync()}catch{emit("teamError",error.localizedDescription)}
  case "teamReload":emitTeamLoaded()
  case "teamOpenFolder":do{try openTeamFolder()}catch{emit("teamError",error.localizedDescription)}
  case "teamPublish":do{try publishTeamItem(d)}catch{emit("teamError",error.localizedDescription)}
  default:break
  }
 }
}
