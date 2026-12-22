// Test of GoProStream.kt on a computer: drops pieces of a recorded stream and writes what would reach the decoder, the old way and the new way.
//   ffmpeg -i clip.mp4 -an -c:v libx264 -b:v 10M -bf 0 -g 30 -f mpegts src.ts
//   kotlinc scripts/test-gopro-stream/Main.kt android/app/src/main/java/com/photobooth4u/booth/GoProStream.kt -include-runtime -d t.jar
//   java -jar t.jar src.ts 2000      (about 1 in 2000 pieces starts a loss; 0 = none)  ->  old.h264, new.h264
import com.photobooth4u.booth.*
import java.io.*
fun main(a: Array<String>) {
  val ts = File(a[0]).readBytes(); val rnd = java.util.Random(7); val lossEvery = a[1].toInt()
  val keep = ArrayList<ByteArray>(); var i = 0; var dropped = 0
  while (i < ts.size) { val e = minOf(i + 1316, ts.size); if (lossEvery > 0 && i > 1316 * 40 && rnd.nextInt(lossEvery) == 0) { val burst = 1 + rnd.nextInt(6); dropped += burst; i += 1316 * burst; continue }; keep.add(ts.copyOfRange(i, e)); i = e }
  fun run(gate: Boolean, out: String) {
    val d = GoProTsDemux(); val g = GoProPictureGate(); var n = 0L; var pass = 0; var started = false
    FileOutputStream(out).use { o -> for (k in keep) d.feed(k, k.size) { p ->
      n++; val kind = GoProPictureGate.kind(p.data, p.h264); val now = n * 1000 / 30
      if (!started) { if (kind != GoProPictureGate.KEY_WITH_SETTINGS) return@feed; started = true }
      if (!gate || g.accept(p, kind, now)) { if (p.data.isNotEmpty()) { o.write(p.data); pass++ } } } }
    println("${if (gate) "new" else "old"}: pictures=$n to decoder=$pass gaps=${d.gaps} holds=${g.holds} held=${g.held} forced=${g.forced} keyGap=${g.keyGapMs}ms")
  }
  println("datagrams dropped=$dropped of ${keep.size + dropped}"); run(false, "old.h264"); run(true, "new.h264")
}
