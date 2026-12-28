import Cocoa
import Security

// Called on the Git worker queue. Keep credentials out of WebKit and UserDefaults.
private func cloudVault(_ action:String,_ value:Row?)throws->Row{
 let q:Row=[kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:"local.queryshelf.github",kSecAttrAccount as String:"device"]
 let failure=Failure("无法存取 GitHub 登录信息，请检查钥匙串后重新登录。")
 if action=="clear"{
  let code=SecItemDelete(q as CFDictionary)
  guard code==errSecSuccess || code==errSecItemNotFound else{throw failure}
  return [:]
 }
 if action=="read"{
  var data:CFTypeRef?
  let status=SecItemCopyMatching(q.merging([kSecReturnData as String:true]){_,b in b} as CFDictionary,&data)
  if status==errSecItemNotFound{return [:]}
  guard status==errSecSuccess,let bytes=data as? Data else{throw failure}
  return ["session":try JSONSerialization.jsonObject(with:bytes)]
 }
 guard action=="save",let value=value else{throw failure}
 let attrs:Row=[kSecValueData as String:try JSONSerialization.data(withJSONObject:value),kSecAttrAccessible as String:kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
 var status=SecItemUpdate(q as CFDictionary,attrs as CFDictionary)
 if status==errSecItemNotFound{status=SecItemAdd(q.merging(attrs){_,b in b} as CFDictionary,nil)}
 guard status==errSecSuccess else{throw failure}
 return [:]
}

private final class GitHubResponse:@unchecked Sendable{
 var row:Row=["error":"GitHub 请求失败，请检查网络后重试。"]
 let done=DispatchSemaphore(value:0)
}

final class GitHubTransport {
 private let session:URLSession
 let progress:Progress?
 init(_ progress:Progress?){
  self.progress=progress
  let config=URLSessionConfiguration.ephemeral
  config.httpShouldSetCookies=false
  config.urlCache=nil
  config.urlCredentialStorage=nil
  config.timeoutIntervalForResource=40
  session=URLSession(configuration:config,delegate:NoRedirect(),delegateQueue:nil)
 }
 deinit{session.invalidateAndCancel()}
 func fetch(_ op:Row,blob:Bool=false)throws->Row{
  guard let path=op["path"] as? String,path.hasPrefix("/") else{throw Failure("无效的 GitHub 路径")}
  let oauth=["/login/device/code","/login/oauth/access_token"].contains(path)
  let host=oauth ? "github.com":"api.github.com"
  guard let url=URL(string:"https://"+host+path),url.host==host else{throw Failure("无效的 GitHub 地址")}
  var req=URLRequest(url:url)
  req.httpMethod=op["method"] as? String ?? "GET"
  req.setValue("QueryShelf",forHTTPHeaderField:"User-Agent")
  req.setValue("application/json",forHTTPHeaderField:"Accept")
  if let access=op["access"] as? String,!oauth{req.setValue("Bearer "+access,forHTTPHeaderField:"Authorization")}
  if let fields=op["fields"] as? Row{
   req.setValue("application/json",forHTTPHeaderField:"Content-Type")
   req.httpBody=try JSONSerialization.data(withJSONObject:fields)
  }
  let result=GitHubResponse()
  let task=session.dataTask(with:req){data,response,error in
   defer{result.done.signal()}
   guard error==nil,let status=(response as? HTTPURLResponse)?.statusCode,let data=data,
         let value=try? JSONSerialization.jsonObject(with:data) else{return}
   if blob && status==200{
    guard let obj=value as? Row,obj["encoding"] as? String=="base64",let content=obj["content"] as? String,
          let raw=Data(base64Encoded:content,options:.ignoreUnknownCharacters),raw.count<=2_000_000,
          let text=String(data:raw,encoding:.utf8) else{return}
    result.row=["status":status,"data":text]
   }else{result.row=["status":status,"data":value]}
  }
  task.resume()
  while result.done.wait(timeout:.now()+0.25) == .timedOut{
   if progress?.isCancelled==true{task.cancel();throw Failure("已取消登录。")}
  }
  return result.row
 }
 func blobs(_ paths:[String],access:String)->[Row]{
  let results=paths.map{_ in GitHubResponse()}
  DispatchQueue.concurrentPerform(iterations:paths.count){i in
   do{results[i].row=try self.fetch(["path":paths[i],"access":access],blob:true)}
   catch{results[i].row=["error":error.localizedDescription]}
  }
  return results.map{$0.row}
 }
}

extension App{
 var cloudRoot:URL{home.appendingPathComponent("GitHubTeams").standardizedFileURL}
 func cloudRepo(_ repo:URL)->Bool{
  repo.deletingLastPathComponent().path==cloudRoot.path && Int(repo.lastPathComponent) != nil
 }
 func cloudCache(_ repo:URL)throws->Row{
  let cache=try readTeamJSON(repo.appendingPathComponent("snapshot.json"),limit:120_000_000)
  guard let id=cache["id"] as? Int,String(id)==repo.lastPathComponent else{throw Failure("团队缓存不匹配。")}
  return cache
 }
 func cloudStep(_ repo:URL,_ op:Row,_ transport:GitHubTransport)throws->Any{
  let progress=transport.progress
  if progress?.isCancelled==true{throw Failure("已取消登录。")}
  if let action=op["vault"] as? String{return try cloudVault(action,op["session"] as? Row)}
  if let http=op["http"] as? Row{return try transport.fetch(http)}
  if let paths=op["blobs"] as? [String],let access=op["access"] as? String{return transport.blobs(paths,access:access)}
  if let code=op["device"] as? String{
   DispatchQueue.main.async{if progress?.isCancelled != true{self.emit("teamDevice",["code":code])}}
  }else if let wait=op["wait"] as? Double{
   let end=Date().addingTimeInterval(wait)
   while end.timeIntervalSinceNow>0{
    if progress?.isCancelled==true{throw Failure("已取消登录。")}
    Thread.sleep(forTimeInterval:0.2)
   }
  }else if let cache=op["cache"] as? Row,cloudRepo(repo),let id=cache["id"] as? Int,String(id)==repo.lastPathComponent{
   try directory(repo)
   let data=try JSONSerialization.data(withJSONObject:cache)
   guard data.count<=120_000_000 else{throw Failure("团队缓存超过大小限制。")}
   try data.write(to:repo.appendingPathComponent("snapshot.json"),options:.atomic)
  }else{throw Failure("无效的 GitHub 操作。")}
  return Row()
 }
 func connectCloud(_ d:Row)throws{
  let mode=d["mode"] as? String ?? ""
  if mode=="cancel"{cloudLogin?.cancel();return}
  guard ["login","start","lookup","repos","join","logout"].contains(mode),!teamBusy else{throw Failure("请等待当前操作完成。")}
  let join=mode=="join",id=d["id"] as? Int ?? 0
  guard !join || id>0 else{throw Failure("请选择团队仓库。")}
  let repo=join ? cloudRoot.appendingPathComponent(String(id)):cloudRoot
  let progress=Progress(totalUnitCount:1)
  if ["login","start","lookup","repos"].contains(mode){cloudLogin=progress}
  teamBusy=true
  DispatchQueue.global(qos:.userInitiated).async{
   let result:Row
   do{result=try self.performTeamSync(repo,input:["repo":repo.path,"request":d],progress:progress)}
   catch{result=["ok":false,"message":error.localizedDescription]}
   DispatchQueue.main.async{
    self.teamBusy=false;self.cloudLogin=nil
    if progress.isCancelled{return}
    if join && result["ok"] as? Bool==true{
     UserDefaults.standard.set(repo.path,forKey:"teamRepoPath")
     self.emitTeamLoaded()
    }
    self.emit("teamCloudResult",result)
   }
  }
 }
}
