import AppKit
func render(){
 let radius=97.0, offset=165.0, amplitude=218.0, weight=46.0, phase=Double.pi/4
 let size=1024
 let rep=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:size,pixelsHigh:size,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
 NSGraphicsContext.saveGraphicsState()
 let ctx=NSGraphicsContext(bitmapImageRep:rep)!
 NSGraphicsContext.current=ctx
 let box=NSBezierPath(roundedRect:NSRect(x:100,y:100,width:824,height:824),xRadius:188,yRadius:188)
 NSGraphicsContext.saveGraphicsState()
 let shadow=NSShadow()
 shadow.shadowBlurRadius=12;shadow.shadowOffset=NSSize(width:0,height:-5);shadow.shadowColor=NSColor.black.withAlphaComponent(0.18);shadow.set()
 NSColor.white.setFill();box.fill()
 NSGraphicsContext.restoreGraphicsState()
 NSColor(white:0.92,alpha:1).setStroke();box.lineWidth=2;box.stroke()
 let ink=NSColor(white:0.085,alpha:1)
 let cg=ctx.cgContext
 cg.translateBy(x:512,y:512)
 cg.rotate(by:phase)
 let link=NSBezierPath(roundedRect:NSRect(x: -amplitude,y:offset-radius,width:2*amplitude,height:2*radius),xRadius:radius,yRadius:radius)
 for i in 0..<8{
  cg.saveGState()
  if i>=4{
   cg.clip(to:CGRect(x:-500,y:0,width:500,height:500))
   NSColor.white.setStroke();link.lineWidth=weight*1.78;link.stroke()
  }
  ink.setStroke();link.lineWidth=weight;link.stroke()
  cg.restoreGState()
  cg.rotate(by:.pi/2)
 }
 ctx.flushGraphics()
 NSGraphicsContext.restoreGraphicsState()
 try! rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:"icon.png"))
}
render()
