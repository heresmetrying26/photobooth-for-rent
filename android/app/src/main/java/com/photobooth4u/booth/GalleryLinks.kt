package com.photobooth4u.booth

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Log
import java.io.File

/**
 * The Gallery copy and the app copy of a photo go together.
 *
 * On Android 10+ every photo, GIF and video the booth saves is also added to the tablet's Gallery (PBLocal). Deleting one in the Gallery
 * used to leave the app's own copy behind: the QR gallery kept showing it and the app only ever grew. So the booth writes down which
 * Gallery item belongs to which app file ([linksFile], one "app path <TAB> Gallery address" per line), and whenever it looks at the
 * photos (the QR gallery, the booth coming back to the front) [sync] asks the Gallery: an item that is gone, or in the Gallery's bin,
 * takes its app copy with it.
 *
 * Safe by design:
 *  - only a file whose Gallery copy THIS app made, wrote in full and recorded here is ever removed. Photos from before this existed,
 *    photos with no Gallery copy, and everything on Android 9 and older are never touched;
 *  - nothing is removed unless the Gallery answered the question (a failed or refused query removes nothing);
 *  - nothing is removed after Android rebuilt its Gallery database ([checkGalleryVersion]);
 *  - the record lives where Android's cloud backup does not copy it (see PBLocal), so a restored tablet never takes restored photos for
 *    deleted ones.
 *
 * [root] is the folder the app copies live under; a record is the path below it, with "/" between folders.
 */
class GalleryLinks(private val ctx: Context, private val root: File, private val linksFile: File) {

    private val lock = Any()
    private val links = LinkedHashMap<String, String>()
    private val syncing = java.util.concurrent.atomic.AtomicBoolean(false)
    private val versionFile = File(linksFile.path + ".version")

    @Volatile
    private var lastSync = 0L

    init {
        load()
    }

    /** The app file's path under [root], with "/" between folders, or null when it isn't under [root]. */
    private fun relToRoot(f: File): String? {
        val base = root.absolutePath.trimEnd(File.separatorChar) + File.separator
        val p = f.absolutePath
        return if (p.startsWith(base)) p.substring(base.length).replace(File.separatorChar, '/') else null
    }

    private fun load() {
        try {
            if (!linksFile.exists()) return
            synchronized(lock) {
                linksFile.forEachLine { line ->
                    val tab = line.indexOf('\t')
                    if (tab > 0 && tab < line.length - 1) links[line.substring(0, tab)] = line.substring(tab + 1)   // a half-written last line has no tab: skipped
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not read the Gallery links", e)
        }
    }

    /**
     * A Gallery id only means something while Android keeps the same media database. When it is rebuilt (a system update,
     * "Clear data" on Media Storage) ids change and the app no longer owns the old items, so they all look deleted.
     * MediaStore's version changes then: forget the links, remove nothing. False when the version can't be checked.
     */
    private fun checkGalleryVersion(): Boolean {
        return try {
            val now = MediaStore.getVersion(ctx)
            synchronized(lock) {
                val was = if (versionFile.exists()) versionFile.readText() else ""
                if (was != now) {
                    if (was.isNotEmpty() && links.isNotEmpty()) {
                        Log.i(TAG, "The Gallery was rebuilt: ${links.size} photo link(s) forgotten, no photos removed")
                        links.clear()
                        rewrite()
                    }
                    versionFile.writeText(now)
                }
            }
            true
        } catch (e: Exception) {
            Log.w(TAG, "Could not check the Gallery version", e)
            false
        }
    }

    /** Call once the Gallery copy [uri] has been written in full: from now on [appFile] is removed when that Gallery item is. */
    fun remember(appFile: File, uri: Uri) {
        val rel = relToRoot(appFile) ?: return
        if (rel.indexOf('\t') >= 0 || rel.indexOf('\n') >= 0 || rel.indexOf('\r') >= 0) return
        val address = uri.toString()
        if (address.indexOf('\t') >= 0 || address.indexOf('\n') >= 0 || address.indexOf('\r') >= 0) return
        checkGalleryVersion()      // links from before a rebuild go first, not this new one
        synchronized(lock) {
            links[rel] = address
            try {
                linksFile.appendText(rel + "\t" + address + "\n")
            } catch (e: Exception) {
                Log.w(TAG, "Could not save the Gallery link", e)
            }
        }
    }

    /** True when this app file already has a Gallery copy that this app made and recorded (see [remember]). */
    fun hasCopy(appFile: File): Boolean {
        val rel = relToRoot(appFile) ?: return false
        return synchronized(lock) { links.containsKey(rel) }
    }

    private fun rewrite() {
        synchronized(lock) {
            try {
                val tmp = File(linksFile.path + ".tmp")
                tmp.bufferedWriter().use { w ->
                    for ((p, u) in links) {
                        w.write(p + "\t" + u)
                        w.newLine()
                    }
                }
                if (!tmp.renameTo(linksFile)) {
                    linksFile.delete()
                    tmp.renameTo(linksFile)
                }
            } catch (e: Exception) {
                Log.w(TAG, "Could not save the Gallery links", e)
            }
            Unit
        }
    }

    /** Which of these Gallery items still exist (ones in the Gallery's bin don't count), or null when the Gallery could not be asked. */
    private fun stillThere(collection: Uri, ids: List<Long>): Set<Long>? {
        val found = HashSet<Long>()
        if (ids.isEmpty()) return found
        try {
            for (chunk in ids.chunked(300)) {
                val sel = MediaStore.MediaColumns._ID + " IN (" + chunk.joinToString(",") + ")"
                val c = ctx.contentResolver.query(collection, arrayOf(MediaStore.MediaColumns._ID), sel, null, null) ?: return null
                c.use { while (it.moveToNext()) found.add(it.getLong(0)) }
            }
            return found
        } catch (e: Exception) {
            Log.w(TAG, "Could not ask the Gallery which photos are still there", e)
            return null
        }
    }

    /** The small grid previews the QR gallery made for this file (they sit in a .thumbs folder of the event folder). */
    private fun dropThumbs(file: File) {
        try {
            val name = file.nameWithoutExtension + ".jpg"
            val rootLen = root.absolutePath.length
            val dirs = ArrayList<File>()
            var d: File? = file.parentFile
            while (d != null && d.absolutePath.length > rootLen) { dirs.add(d); d = d.parentFile }
            val rel = relToRoot(file) ?: ""
            if (rel.startsWith("Photoman/")) {
                // Photoman files are listed from the booth's event folder, so their previews sit there
                var e: File? = File(root, rel.removePrefix("Photoman/")).parentFile
                while (e != null && e.absolutePath.length > rootLen) { dirs.add(e); e = e.parentFile }
            }
            for (x in dirs) File(File(x, ".thumbs"), name).delete()
        } catch (_: Exception) { }
    }

    /**
     * Removes the app copy of every photo, GIF or video that was deleted from the Gallery (or moved to its bin). Returns how many went.
     * [force] looks now; otherwise it looks at most every [SYNC_MS] (the QR gallery asks for its list often).
     */
    fun sync(force: Boolean = false): Int {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return 0
        val now = System.currentTimeMillis()
        if (!force && now - lastSync < SYNC_MS) return 0
        if (!syncing.compareAndSet(false, true)) return 0
        try {
            lastSync = now
            if (!checkGalleryVersion()) return 0
            val snapshot = synchronized(lock) { if (links.isEmpty()) return 0; LinkedHashMap(links) }
            val imageIds = ArrayList<Long>()
            val videoIds = ArrayList<Long>()
            val linked = HashMap<String, Pair<Boolean, Long>>()     // app file -> (is a video, Gallery id)
            for ((rel, address) in snapshot) {
                try {
                    val u = Uri.parse(address)
                    val id = ContentUris.parseId(u)
                    val video = u.pathSegments.contains("video")
                    linked[rel] = Pair(video, id)
                    if (video) videoIds.add(id) else imageIds.add(id)
                } catch (_: Exception) { /* a link that can't be read: leave that file alone */ }
            }
            val imagesThere = stillThere(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, imageIds) ?: return 0
            val videosThere = stillThere(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, videoIds) ?: return 0
            var removed = 0
            val finished = ArrayList<String>()      // records to forget: the app copy is gone (the Gallery copy too, or it never mattered)
            for ((rel, w) in linked) {
                val f = File(root, rel)
                if (!f.exists()) { finished.add(rel); continue }          // the app copy went some other way
                val inGallery = if (w.first) videosThere.contains(w.second) else imagesThere.contains(w.second)
                if (inGallery) continue
                if (f.delete()) {
                    dropThumbs(f)
                    finished.add(rel)
                    removed++
                }
            }
            if (finished.isNotEmpty()) {
                synchronized(lock) { for (rel in finished) links.remove(rel) }
                rewrite()
            }
            if (removed > 0) Log.i(TAG, "Removed $removed photo(s) from the app because they were deleted from the Gallery")
            return removed
        } finally {
            syncing.set(false)
        }
    }

    companion object {
        private const val TAG = "GalleryLinks"
        const val SYNC_MS = 10_000L
    }
}
