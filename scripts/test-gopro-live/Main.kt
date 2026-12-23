import com.photobooth4u.booth.*
import java.io.File
fun main(a:Array<String>){ val g=GoProCamera(android.content.Context()); g.liveWhileRecording=true
 val t0=System.currentTimeMillis(); g.open(); println("  connected in ${System.currentTimeMillis()-t0} ms, live during recording: ${g.liveDuringRecording()}"); g.readiness()
 var seen=0; var gone=""; var stop=false; var last:ByteArray?=null
 val poll=Thread{ while(!stop){ try{ val f=g.frame(); if(f!=null&&f!==last){last=f;seen++} }catch(e:Exception){gone+=" "+e.message}; Thread.sleep(25)} }; poll.start(); Thread.sleep(1500)
 for(n in 1..2){ val s0=seen; val s=System.currentTimeMillis()
  try{ g.movieStart(); val st=System.currentTimeMillis()-s; val b=seen; Thread.sleep(6000); val e=seen; val f=g.movieStop(File("/tmp/simfiles"),"clip$n.mp4")
   println("  spin $n: start took $st ms, new pictures in 6 s of recording: ${e-b}, clip ${f.length()/1000} KB in ${System.currentTimeMillis()-s-st-6000} ms") }catch(e:Exception){println("  spin $n FAILED: ${e.message}")}
  Thread.sleep(1500); val x=seen; Thread.sleep(2000); println("  after spin $n: ${(seen-x)/2} pictures a second, open=${g.isOpen()}") }
 stop=true; poll.join(); println("  errors:${gone.ifEmpty{" none"}}"); g.close(); System.exit(0) }
