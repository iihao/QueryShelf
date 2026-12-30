import Cocoa
import JavaScriptCore

private let teamManifestName="queryshelf.team.json"

private func teamTrim(_ value:String)->String{value.trimmingCharacters(in:.whitespacesAndNewlines)}
private func teamSafeID(_ value:String)->Bool{
 guard !value.isEmpty,value.count<=120 else{return false}
 let allowed=CharacterSet(charactersIn:"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
 return value.unicodeScalars.allSatisfy{allowed.contains($0)} && !value.hasPrefix(".")
}
private func teamSanitizedRemote(_ raw:String)->String{
 // scp-like SSH remotes (git@host:path) and local paths have no userinfo URL
 // to strip; URLComponents would percent-encode their colon.
 if !raw.contains("://"){return raw}
 if var components=URLComponents(string:raw){
  components.user=nil;components.password=nil;components.query=nil;components.fragment=nil
  return components.string ?? raw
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

 func runTeamCommand(_ args:[String],cwd:URL,timeout:TimeInterval=120,github:Bool=false)->(status:Int32,stdout:String,stderr:String){
  let process=Process()
  if github{
   guard let cli=["/opt/homebrew/bin/gh","/usr/local/bin/gh","/usr/bin/gh"].first(where:{fm.isExecutableFile(atPath:$0)}) else{return (-1,"","gh unavailable")}
   process.executableURL=URL(fileURLWithPath:cli)
   process.arguments=args
  }else{
   process.executableURL=URL(fileURLWithPath:"/usr/bin/git")
   process.arguments=["-c","core.hooksPath=/dev/null","--no-pager"]+args
  }
  process.currentDirectoryURL=cwd
  var env=ProcessInfo.processInfo.environment
  env["GIT_TERMINAL_PROMPT"]="0";env["GCM_INTERACTIVE"]="never";env["LC_ALL"]="C";env["LANG"]="C"
  env["GH_PROMPT_DISABLED"]="1";env["GH_NO_UPDATE_NOTIFIER"]="1"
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
  var state:Row=["git":false,"dirty":0,"branch":"","upstream":"","ahead":0,"behind":0,"lastCommit":"","lastCommitAt":0.0,"lastSync":UserDefaults.standard.double(forKey:"teamSync."+digest(Data(repo.path.utf8))),"remote":"","author":""]
  let inside=runTeamCommand(["rev-parse","--is-inside-work-tree"],cwd:repo,timeout:8)
  guard inside.status==0,teamTrim(inside.stdout)=="true" else{return state}
  state["git"]=true
  let branch=runTeamCommand(["branch","--show-current"],cwd:repo,timeout:8)
  let branchName=teamTrim(branch.stdout);state["branch"]=branchName
  let author=runTeamCommand(["config","--local","user.name"],cwd:repo,timeout:8)
  if author.status==0{state["author"]=teamTrim(author.stdout)}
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
  let recent=runTeamCommand(["log","-12","--format=%H%x09%h%x09%ct%x09%an%x09%s"],cwd:repo,timeout:8)
  state["history"]=recent.stdout.split(separator:"\n").compactMap{line -> Row? in
   let parts=line.split(separator:"\t",maxSplits:4,omittingEmptySubsequences:false).map(String.init)
   guard parts.count==5 else{return nil}
   return ["id":parts[1],"sha":parts[0],"at":(Double(parts[2]) ?? 0)*1000,"author":parts[3],"title":parts[4]]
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
   if cloudRepo(repo){
    let cache=try cloudCache(repo)
    guard let manifest=cache["manifest"],let state=cache["state"],let files=cache["files"] else{throw Failure("请重新连接 GitHub。")}
    return ["configured":true,"path":repo.path,"manifest":manifest,"state":state,"cloudFiles":files]
   }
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

 // Data-management content is automatic: DDL feeds data tables and the data
 // dictionary, and rules, codebooks, bindings and lineage travel with it.
 // The small hash baseline makes this a three-way merge instead of blindly
 // overwriting a teammate's newer file with an old personal copy.
 var teamAutoBaseFile:URL{home.appendingPathComponent("TeamAutoBase.json")}
 func teamCanonicalRow(_ old:Row,id:String)->Row{
  var row:Row=["schemaVersion":1,"id":id,"kind":old["kind"] as? String ?? "SQL","name":old["name"] as? String ?? "","body":old["body"] as? String ?? "","raw":old["raw"] as? String ?? (old["body"] as? String ?? ""),"ddl":old["ddl"] as? Bool ?? false,"time":old["time"] ?? 0]
  if let modified=old["modified"] as? NSNumber{row["modified"]=modified}
  if let creator=old["createdBy"] as? String,!teamTrim(creator).isEmpty{row["createdBy"]=teamTrim(creator)}
  return row
 }
 func teamCanonicalAutoFiles()throws->[String:Any]{
  var out:[String:Any]=[:]
  var autoIDs=Set<String>()
  for (id,r) in records where (r["ddl"] as? Bool)==true{autoIDs.insert(id)}
  let lineageURL=root.appendingPathComponent(".lineage.json")
  var lineageRows=[String:Row]()
  if fm.fileExists(atPath:lineageURL.path){
   guard let rows=try readTeamJSON(lineageURL,limit:50_000_000)["rows"] as? Row else{throw Failure("个人血缘格式无效")}
   for (id,value) in rows{
    guard teamSafeID(id),records[id] != nil,let spec=value as? Row else{continue}
    lineageRows[id]=spec
    if records[id] != nil{autoIDs.insert(id)}
   }
  }
  for id in autoIDs.sorted(){
   guard teamSafeID(id),let r=records[id] else{continue}
   out["rows/\(id).json"]=teamCanonicalRow(r,id:id)
  }
  if fm.fileExists(atPath:rulesURL.path){
   guard let arr=try JSONSerialization.jsonObject(with:Data(contentsOf:rulesURL)) as? [Row] else{throw Failure("个人口径格式无效")}
   for r in arr{
    guard let id=r["id"] as? String,teamSafeID(id),let name=r["name"] as? String,!name.isEmpty,let sql=r["sql"] as? String,!sql.isEmpty else{continue}
    let entry:Row=["id":id,"name":name,"sql":sql,"aliases":r["aliases"] as? [String] ?? [String](),"note":r["note"] as? String ?? "","enabled":r["enabled"] as? Bool ?? true]
    out["standards/\(id).json"]=entry
   }
  }
  if fm.fileExists(atPath:enumURL.path){
   let obj=try readTeamJSON(enumURL,limit:50_000_000)
   let books=obj["books"] as? [Row] ?? []
   var bookIDs=Set<String>()
   for book in books{
    guard let id=book["id"] as? String,teamSafeID(id),let name=book["name"] as? String,!name.isEmpty,let raw=book["items"] as? [Row] else{continue}
    let items:[Row]=raw.compactMap{it in
     guard let value=it["value"] as? String,let label=it["label"] as? String else{return nil}
     return ["value":value,"label":label]
    }
    let entry:Row=["id":id,"name":name,"items":items,"source":book["source"] as? String ?? ""]
    out["codebooks/\(id).json"]=entry;bookIDs.insert(id)
   }
   if let bindings=obj["bindings"] as? Row{
    for (key,value) in bindings{
     guard let bookID=value as? String,bookIDs.contains(bookID) else{continue}
     out["bindings/\(digest(Data(key.utf8))).json"]=["schemaVersion":1,"key":key,"bookId":bookID]
    }
   }
  }
  for (id,spec) in lineageRows{
   let entry:Row=["schemaVersion":1,"rowId":id,"upstream":spec["upstream"] as? [String] ?? [String](),"downstream":spec["downstream"] as? [String] ?? [String]()]
   out["lineage/\(id).json"]=entry
  }
  return out
 }
 func teamAutoHash(_ obj:Any)->String{
  guard JSONSerialization.isValidJSONObject(obj),let data=try? JSONSerialization.data(withJSONObject:obj,options:[.sortedKeys]) else{return ""}
  return digest(data)
 }
 func teamAutoBases()->[String:[String:String]]{
  var out=[String:[String:String]]()
  guard let data=try? Data(contentsOf:teamAutoBaseFile),let all=try? JSONSerialization.jsonObject(with:data) as? Row else{return out}
  for (repo,value) in all{
   guard let map=value as? Row else{continue}
   var clean=[String:String]();for (path,hash) in map{if let h=hash as? String{clean[path]=h}}
   out[repo]=clean
  }
  return out
 }
 func githubConnect(_ d:Row)throws{
  let root=home.appendingPathComponent("Teams")
  try directory(root)
  let folder=root.appendingPathComponent("github-"+UUID().uuidString)
  try fm.createDirectory(at:folder,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
  let repo=folder.resolvingSymlinksInPath().standardizedFileURL
  teamBusy=true
  DispatchQueue.global(qos:.userInitiated).async{
   do{
    let result=try self.performTeamSync(repo,input:["repo":repo.path,"request":d])
    guard result["ok"] as? Bool==true else{throw Failure(result["message"] as? String ?? "无法连接 GitHub")}
    UserDefaults.standard.set(repo.path,forKey:"teamRepoPath")
    var data=self.teamPayload()
    data["github"]=result["github"]
    let payload=data
    DispatchQueue.main.async{self.teamBusy=false;self.emit("teamLoaded",payload)}
   }catch{
    try? self.fm.removeItem(at:repo)
    DispatchQueue.main.async{self.teamBusy=false;self.emit("teamError",error.localizedDescription)}
   }
  }
 }
 func teamConnect(_ d:Row)throws{
  guard !teamBusy else{throw Failure("正在同步，请稍候")}
  if d["mode"] as? String=="github"{return try githubConnect(d)}
  let create=d["mode"] as? String=="create"
  let author=teamTrim(d["author"] as? String ?? ""),name=teamTrim(d["name"] as? String ?? "")
  guard !author.isEmpty,author.count<=60,author.rangeOfCharacter(from:CharacterSet(charactersIn:"<>\n\r"))==nil,
        !create || (!name.isEmpty && name.count<=80) else{throw Failure("请填写有效的署名和团队名称")}
  let panel=NSOpenPanel()
  panel.canChooseDirectories=true;panel.canChooseFiles=false;panel.allowsMultipleSelection=false
  panel.treatsFilePackagesAsDirectories=true
  panel.title=create ? "选择新团队库的共享父目录":"选择共享目录中的 QueryShelf-Team.git"
  panel.prompt=create ? "创建团队库":"加入团队"
  guard panel.runModal() == .OK,let url=panel.url else{emit("teamConnectCancelled",[:]);return}
  let folder=url.resolvingSymlinksInPath().standardizedFileURL
  let child=folder.appendingPathComponent("QueryShelf-Team.git")
  let remote=create || fm.fileExists(atPath:child.path) ? child:folder
  let root=home.appendingPathComponent("Teams")
  try directory(root)
  let repo=root.resolvingSymlinksInPath().standardizedFileURL.appendingPathComponent(String(digest(Data(remote.path.utf8)).prefix(24)))
  teamBusy=true
  DispatchQueue.global(qos:.userInitiated).async{
   do{
    func git(_ args:String...)throws->String{
     let result=self.runTeamCommand(args,cwd:root)
     guard result.status==0 else{throw Failure("Git "+args[0]+" 失败，请检查 Git 安装、共享盘连接和目录权限。"+String(result.stderr.prefix(250)))}
     return teamTrim(result.stdout)
    }
    if create{
     guard !self.fm.fileExists(atPath:remote.path),!self.fm.fileExists(atPath:repo.path) else{throw Failure("团队目录已存在，请加入已有团队或选择新的父目录。")}
     try self.fm.createDirectory(at:remote,withIntermediateDirectories:false,attributes:[.posixPermissions:0o770])
     _=try git("init","--bare","--shared=group","--initial-branch=main",remote.path)
    }else if !self.fm.fileExists(atPath:remote.appendingPathComponent("HEAD").path) || !self.fm.fileExists(atPath:remote.appendingPathComponent("objects").path){
     throw Failure("请选择团队的共享 Git 目录。已有本地克隆请用「选择本地克隆目录」。")
    }
    if !self.fm.fileExists(atPath:repo.path){
     _=try git("clone","--no-local","--",remote.path,repo.path)
    }else{
     guard try git("-C",repo.path,"remote","get-url","origin")==remote.path else{throw Failure("本地克隆的来源已变更，已停止切换")}
     _=try self.readTeamManifest(repo)
    }
    _=try git("-C",repo.path,"config","--local","user.name",author)
    _=try git("-C",repo.path,"config","--local","user.email","member@queryshelf.invalid")
    if create{
     _=try git("-C",repo.path,"symbolic-ref","HEAD","refs/heads/main")
     let manifest:Row=["format":"queryshelf-team","schemaVersion":1,"teamName":name,"createdAt":ISO8601DateFormatter().string(from:Date())]
     try JSONSerialization.data(withJSONObject:manifest,options:[.prettyPrinted]).write(to:repo.appendingPathComponent(teamManifestName),options:.withoutOverwriting)
     _=try git("-C",repo.path,"add","--",teamManifestName)
     _=try git("-C",repo.path,"commit","-m","Create QueryShelf team")
     _=try git("-C",repo.path,"push","-u","origin","HEAD:refs/heads/main")
    }
    let normalized=repo.resolvingSymlinksInPath().standardizedFileURL
    _=try self.readTeamManifest(normalized)
    UserDefaults.standard.set(normalized.path,forKey:"teamRepoPath")
    let payload=self.teamPayload()
    DispatchQueue.main.async{self.teamBusy=false;self.emit("teamLoaded",payload)}
   }catch{
    DispatchQueue.main.async{self.teamBusy=false;self.emit("teamError",error.localizedDescription)}
   }
  }
 }

 func chooseTeamRepo()throws{
  guard !teamBusy else{throw Failure("正在同步，请稍候")}
  let panel=NSOpenPanel()
  panel.canChooseDirectories=true;panel.canChooseFiles=false;panel.allowsMultipleSelection=false
  panel.title="选择本地克隆目录";panel.prompt="选择";panel.message="选择本机已克隆的私有团队内容目录，不需要把私有资料复制到 QueryShelf 应用目录。"
  guard panel.runModal() == .OK,let url=panel.url else{return}
  let repo=url.resolvingSymlinksInPath().standardizedFileURL
  _=try readTeamManifest(repo)
  UserDefaults.standard.set(repo.path,forKey:"teamRepoPath")
  emitTeamLoaded()
 }

 func teamStep(_ repo:URL,_ op:Row)throws->Row{
  if let name=op["github"] as? String{
   let result=runTeamCommand(["api","--hostname","github.com","repos/"+name,"--jq","[.full_name,.visibility,.permissions.push,.archived,.default_branch]|@tsv"],cwd:repo,timeout:30,github:true)
   return ["status":result.status,"stdout":result.stdout]
  }
  if let args=op["git"] as? [String]{
   let result=runTeamCommand(args,cwd:repo)
   return ["status":result.status,"stdout":result.stdout,"stderr":result.stderr]
  }
  if let base=op["base"] as? [String:String]{
   var all=teamAutoBases();all[repo.path]=base
   try JSONSerialization.data(withJSONObject:all,options:[.sortedKeys]).write(to:teamAutoBaseFile,options:.atomic)
   return [:]
  }
  if op["snapshot"] as? Bool==true{
   _=try readTeamManifest(repo)
   var files=[String:String]()
   for dir in ["rows","standards","codebooks","bindings","lineage"]{
    let folder=repo.appendingPathComponent(dir)
    guard fm.fileExists(atPath:folder.path) else{continue}
    guard folder.resolvingSymlinksInPath().path==folder.path else{throw Failure("团队目录包含链接")}
    for file in try fm.contentsOfDirectory(at:folder,includingPropertiesForKeys:nil) where file.pathExtension=="json"{
     _=try readTeamJSON(file)
     files[dir+"/"+file.lastPathComponent]=try String(contentsOf:file,encoding:.utf8)
    }
   }
   return ["files":files]
  }
  guard let path=op["path"] as? String,path.range(of:"^(rows|lineage|standards|bindings|codebooks)/[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}[.]json$",options:.regularExpression) != nil else{throw Failure("无效的共享路径")}
  let file=repo.appendingPathComponent(path),dir=file.deletingLastPathComponent()
  try fm.createDirectory(at:dir,withIntermediateDirectories:true)
  guard dir.resolvingSymlinksInPath().path==dir.path,file.resolvingSymlinksInPath().path==file.path else{throw Failure("团队文件路径包含链接")}
  let prior=fm.fileExists(atPath:file.path) ? try String(contentsOf:file,encoding:.utf8):nil
  guard prior==op["before"] as? String else{throw Failure("文件已变化，请重新预览 "+path)}
  if let text=op["after"] as? String{
   let data=Data(text.utf8)
   guard data.count<=2_000_000 else{throw Failure("文件超过 2 MB "+path)}
   try data.write(to:file,options:.atomic)
  }else if op["after"] is NSNull{try fm.removeItem(at:file)}
  else{throw Failure("共享内容无效")}
  return [:]
 }

 // Execute the bundled planner in an isolated context with no web or file APIs.
 func performTeamSync(_ repo:URL,input:Row,progress:Progress?=nil)throws->Row{
  guard let url=Bundle.main.url(forResource:"team-engine",withExtension:"cjs"),let js=JSContext() else{throw Failure("未找到团队同步组件")}
  var source=try String(contentsOf:url,encoding:.utf8)
  var transport:GitHubTransport?
  var start=input
  if progress != nil || cloudRepo(repo){
   guard let script=Bundle.main.url(forResource:"github-cloud",withExtension:"cjs") else{throw Failure("未找到 GitHub 同步组件")}
   source+="\n;const engineCore=module.exports;\n"+(try String(contentsOf:script,encoding:.utf8))+"\n;module.exports=module.exports(engineCore);\n"
   transport=GitHubTransport(progress)
   if cloudRepo(repo),fm.fileExists(atPath:repo.appendingPathComponent("snapshot.json").path){start["cache"]=try cloudCache(repo)}
  }
  let hash:@convention(block) (String)->String={ text in
   guard let obj=try? JSONSerialization.jsonObject(with:Data(text.utf8)) else{return ""}
   return self.teamAutoHash(obj)
  }
  js.setObject(hash,forKeyedSubscript:"fingerprint" as NSString)
  js.evaluateScript("var module={};\n"+source+"""

  let engine;
  function advance(json) {
    const data=JSON.parse(json)
    if(!engine) engine=module.exports.run(data,obj=>fingerprint(JSON.stringify(obj)))
    return JSON.stringify(engine.next(data))
  }
  """)
  guard let advance=js.objectForKeyedSubscript("advance"),js.exception==nil else{throw Failure("无法加载团队同步组件")}
  var reply:Any=start
  while true{
   let text=String(decoding:try JSONSerialization.data(withJSONObject:reply),as:UTF8.self)
   guard let raw=advance.call(withArguments:[text])?.toString(),js.exception==nil,
         let step=try JSONSerialization.jsonObject(with:Data(raw.utf8)) as? Row,let op=step["value"] as? Row else{throw Failure("同步组件返回格式无效")}
   if step["done"] as? Bool==true{return op}
   do{if let transport=transport{reply=try cloudStep(repo,op,transport)}else{reply=try teamStep(repo,op)}}catch{reply=["error":error.localizedDescription]}
  }
 }

 func teamWriteFiles(_ d:Row)->Row{
  var files=d["files"] as? Row ?? [:]
  if let bindings=d["bindings"] as? Row,let repo=teamRepoURL(){
   var existing=[String:String]()
   let dir=repo.appendingPathComponent("bindings")
   if let names=try? fm.contentsOfDirectory(atPath:dir.path){
    for name in names where name.hasSuffix(".json"){
     if let row=try? readTeamJSON(dir.appendingPathComponent(name)),let key=row["key"] as? String,existing[key]==nil{existing[key]="bindings/"+name}
    }
   }
   for (key,value) in bindings{
    let rel=existing[key] ?? "bindings/"+digest(Data(key.utf8))+".json"
    if value is NSNull{files[rel]=NSNull()}
    else if let bookId=value as? String{files[rel]=["schemaVersion":1,"key":key,"bookId":bookId]}
   }
  }
  return files
 }
 func startTeamWrite(_ d:Row)throws{
  guard !teamBusy else{throw Failure("正在同步，请稍候")}
  guard let repo=teamRepoURL() else{throw Failure("请先选择本地克隆目录")}
  if !cloudRepo(repo){_=try readTeamManifest(repo)}
  let files=teamWriteFiles(d)
  let message=d["message"] as? String ?? "Update team content"
  let request:Row=["mode":"edit","files":files,"message":message,"head":d["head"] ?? "","repo":d["repo"] ?? "","remote":d["remote"] ?? ""]
  let input:Row=["repo":repo.path,"auto":Row(),"snippets":Row(),"prior":teamAutoBases()[repo.path] ?? [:],"request":request]
  teamBusy=true
  DispatchQueue.global(qos:.userInitiated).async{
   var result:Row
   do{result=try self.performTeamSync(repo,input:input)}catch{result=["ok":false,"message":error.localizedDescription]}
   if result["ok"] as? Bool==true && result["pushed"] as? Bool==true{
    UserDefaults.standard.set(Date().timeIntervalSince1970*1000,forKey:"teamSync."+digest(Data(repo.path.utf8)))
   }
   result["payload"]=self.teamPayload()
   let response=result
   DispatchQueue.main.async{self.teamBusy=false;self.emit("teamWriteResult",response)}
  }
 }
 func startTeamSync(_ d:Row)throws{
  guard !teamBusy else{throw Failure("正在同步，请稍候")}
  guard let repo=teamRepoURL() else{throw Failure("请先选择本地克隆目录")}
  if !cloudRepo(repo){_=try readTeamManifest(repo)}
  let publish=d["op"] as? String=="teamPublish"
  let mode=publish ? "publish" : (["pull","confirm","verify","rollback"].contains(d["mode"] as? String ?? "") ? d["mode"] as! String:"preview")
  var request=d
  request["mode"]=mode
  if mode != "confirm"{request.removeValue(forKey:"resolutions")}
  if publish{
   guard let id=d["id"] as? String,teamSafeID(id),records[id] != nil else{throw Failure("找不到当前个人片段")}
   request["selection"]=[id]
  }
  // Capture personal records on the UI thread before starting asynchronous Git.
  var snippets=Row(),auto=Row()
  if mode != "pull" && mode != "verify" && mode != "rollback"{
   auto=try teamCanonicalAutoFiles()
   for (id,row) in records where teamSafeID(id) && row["ddl"] as? Bool != true{
    snippets["rows/"+id+".json"]=teamCanonicalRow(row,id:id)
   }
  }
  let input:Row=["repo":repo.path,"auto":auto,"snippets":snippets,"prior":teamAutoBases()[repo.path] ?? [:],"request":request]
  teamBusy=true
  DispatchQueue.global(qos:.userInitiated).async{
   var result:Row
   do{result=try self.performTeamSync(repo,input:input)}catch{result=["ok":false,"message":error.localizedDescription]}
   if result["ok"] as? Bool==true && (mode=="pull" || mode=="confirm" || mode=="rollback"){
    UserDefaults.standard.set(Date().timeIntervalSince1970*1000,forKey:"teamSync."+digest(Data(repo.path.utf8)))
   }
   result["mode"]=mode
   result["payload"]=self.teamPayload()
   let response=result
   DispatchQueue.main.async{
    self.teamBusy=false
    self.emit(publish ? "teamPublishResult":"teamSyncResult",response)
   }
  }
 }
 func openTeamFolder()throws{
  guard let repo=teamRepoURL() else{throw Failure("请先选择本地克隆目录")}
  guard fm.fileExists(atPath:repo.path) else{throw Failure("团队仓库目录不存在")}
  NSWorkspace.shared.open(repo)
 }

 func teamReceive(_ d:Row){
  switch d["op"] as? String ?? ""{
  case "teamCloud":do{try connectCloud(d)}catch{emit("teamCloudError",error.localizedDescription)}
  case "teamConnect":do{try teamConnect(d)}catch{emit("teamError",error.localizedDescription)}
  case "teamChoose":do{try chooseTeamRepo()}catch{emit("teamError",error.localizedDescription)}
  case "teamSync":do{try startTeamSync(d)}catch{emit("teamError",error.localizedDescription)}
  case "teamReload":emitTeamLoaded()
  case "teamOpenFolder":do{try openTeamFolder()}catch{emit("teamError",error.localizedDescription)}
  case "teamPublish":do{try startTeamSync(d)}catch{emit("teamError",error.localizedDescription)}
  case "teamWrite":do{try startTeamWrite(d)}catch{emit("teamError",error.localizedDescription)}
  default:break
  }
 }
}
