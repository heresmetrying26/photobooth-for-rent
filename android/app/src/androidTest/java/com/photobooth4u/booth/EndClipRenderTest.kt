package com.photobooth4u.booth

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Temporary (CI branch only): renders 360 videos with intro / outro clips and keeps them for inspection. */
@RunWith(AndroidJUnit4::class)
class EndClipRenderTest {
    private val inst = InstrumentationRegistry.getInstrumentation()
    private val ctx = inst.targetContext
    private val dir by lazy { File(ctx.filesDir, "e2e").apply { mkdirs() } }

    private fun asset(name: String): File {
        val f = File(dir, name)
        inst.context.assets.open(name).use { i -> f.outputStream().use { i.copyTo(it) } }
        return f
    }

    private fun render(out: String, look: SpinStudioLook, intro: File?, outro: File?, music: File?) {
        val latch = CountDownLatch(1)
        var result: Result<File>? = null
        val started = System.currentTimeMillis()
        SpinRenderer.render(ctx, asset("spin.mp4"), SpinRenderer.Options(look = look, musicFile = music, introFile = intro, outroFile = outro), onProgress = { }) {
            result = it
            latch.countDown()
        }
        assertTrue("$out timed out", latch.await(600, TimeUnit.SECONDS))
        val file = result!!.getOrThrow()
        file.copyTo(File(dir, out), overwrite = true)
        android.util.Log.i("E2E", "$out done in ${System.currentTimeMillis() - started} ms")
    }

    private fun look(preset: String, audio: String) = SpinStudioLook().apply {
        applyMotionPreset(preset)
        this.preset = preset
        this.audio = audio
        quality = 720
        orient = "portrait"
        targetDuration = 0
        volume = 100
    }

    @Test
    fun renderAll() {
        val intro = asset("intro.mp4")
        val outro = asset("outro_wide_silent.mp4")
        val turned = asset("intro_turned.mp4")
        val music = asset("music.m4a")
        val broken = File(dir, "broken.mp4").apply { writeBytes(ByteArray(5000) { (it % 251).toByte() }) }
        render("a_no_clips_music.mp4", look("classic", "music"), null, null, music)
        render("b_both_music.mp4", look("classic", "music"), intro, outro, music)
        render("c_turned_original.mp4", look("classic", "original"), turned, null, null)
        render("d_boomerang_both_music.mp4", look("boomerang", "music"), intro, outro, music)
        render("e_muted.mp4", look("classic", "none"), intro, outro, music)
        render("f_broken_intro.mp4", look("classic", "music"), broken, null, music)
        render("g_outro_only_no_music.mp4", look("plain", "music"), null, intro, null)
        assertTrue(SpinRenderer.isUsableEndClip(intro))
        assertTrue(!SpinRenderer.isUsableEndClip(broken))
    }
}
