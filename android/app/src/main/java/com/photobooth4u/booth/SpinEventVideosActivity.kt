package com.photobooth4u.booth

import android.Manifest
import android.app.AlertDialog
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.text.format.DateFormat
import android.text.format.Formatter
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.BaseAdapter
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.FileProvider
import java.io.File
import java.util.Date
import java.util.concurrent.Executors

/**
 * "Event videos": every saved video of one event in a single list, so a whole event can go to the client at once.
 * Pick the videos (or "Select all"), then Share them (WhatsApp, Drive, Bluetooth, USB, ...) or save them all to the
 * phone's Gallery. Opened from the 360 app's Settings. Works offline: it only reads the app's own event folders.
 */
class SpinEventVideosActivity : AppCompatActivity() {

    private class Row(val file: File, val bytes: Long, val date: Long)

    private val ui = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val thumbWorker = Executors.newSingleThreadExecutor()
    private val thumbCache = object : android.util.LruCache<String, Bitmap>(24 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
    }

    private var events: List<Pair<PBLocal.Folder, List<File>>> = emptyList()
    private var eventIndex = 0
    private var rows: List<Row> = emptyList()
    private val selected = LinkedHashSet<String>()      // file paths
    @Volatile private var busy = false
    private var pendingGalleryFiles: List<File>? = null

    private lateinit var eventBtn: Button
    private lateinit var infoLabel: TextView
    private lateinit var list: ListView
    private lateinit var emptyLabel: TextView
    private lateinit var statusLabel: TextView
    private lateinit var progressBar: ProgressBar
    private lateinit var selectAllBtn: Button
    private lateinit var shareBtn: Button
    private lateinit var galleryBtn: Button
    private val adapter = RowAdapter()

    private fun px(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun bg(hex: String, radiusDp: Int = 12): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = px(radiusDp).toFloat()
        setColor(Color.parseColor(hex))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(buildUi())
        loadEvents()
    }

    override fun onDestroy() {
        super.onDestroy()
        worker.shutdown()
        thumbWorker.shutdownNow()
    }

    // ---------- data ----------

    private fun loadEvents() {
        statusLabel.text = "Loading…"
        worker.execute {
            val store = PBLocal.ensureActive(this)
            val found = try { store.foldersWithVideos() } catch (_: Exception) { emptyList() }
            val latestSlug = store.latestFolder()?.slug ?: ""
            ui.post {
                if (isFinishing) return@post
                events = found
                statusLabel.text = ""
                val start = found.indexOfFirst { it.first.slug == latestSlug }.let { if (it < 0) 0 else it }
                showEvent(start)
            }
        }
    }

    private fun showEvent(index: Int) {
        selected.clear()
        if (index !in events.indices) {
            rows = emptyList()
            eventIndex = 0
        } else {
            eventIndex = index
            rows = events[index].second.map { Row(it, it.length(), it.lastModified()) }
        }
        refreshHeader()
        adapter.notifyDataSetChanged()
        list.setSelection(0)
        list.visibility = if (rows.isEmpty()) View.GONE else View.VISIBLE
        emptyLabel.visibility = if (rows.isEmpty()) View.VISIBLE else View.GONE
        refreshButtons()
    }

    private fun refreshHeader() {
        if (eventIndex !in events.indices || events.isEmpty()) {
            eventBtn.text = "No events yet"
            infoLabel.text = ""
            return
        }
        val store = PBLocal.ensureActive(this)
        val folder = events[eventIndex].first
        eventBtn.text = store.galleryTitle(folder) + if (events.size > 1) "  ▾" else ""
        val total = rows.sumOf { it.bytes }
        val n = rows.size
        infoLabel.text = "$n video${if (n == 1) "" else "s"} · ${Formatter.formatFileSize(this, total)}"
    }

    private fun selectedFiles(): List<File> = rows.map { it.file }.filter { selected.contains(it.absolutePath) }

    private fun refreshButtons() {
        val n = selected.size
        val all = rows.isNotEmpty() && n == rows.size
        selectAllBtn.text = if (all) "Clear" else "Select all"
        shareBtn.text = if (n > 0) "Share ($n)" else "Share"
        galleryBtn.text = if (n > 0) "Save to Gallery ($n)" else "Save to Gallery"
        selectAllBtn.isEnabled = rows.isNotEmpty() && !busy
        shareBtn.isEnabled = n > 0 && !busy
        galleryBtn.isEnabled = n > 0 && !busy
        eventBtn.isEnabled = events.size > 1 && !busy
        for (b in listOf(selectAllBtn, shareBtn, galleryBtn)) b.alpha = if (b.isEnabled) 1f else 0.4f
    }

    // ---------- actions ----------

    private fun chooseEvent() {
        if (events.size <= 1 || busy) return
        val store = PBLocal.ensureActive(this)
        val labels = events.mapIndexed { i, ev ->
            val n = ev.second.size
            (if (i == eventIndex) "✓ " else "") + store.galleryTitle(ev.first) + " · $n video${if (n == 1) "" else "s"}"
        }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle("Choose event")
            .setItems(labels) { _, which -> showEvent(which) }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun toggleSelectAll() {
        if (busy || rows.isEmpty()) return
        if (selected.size == rows.size) selected.clear() else rows.forEach { selected.add(it.file.absolutePath) }
        adapter.notifyDataSetChanged()
        refreshButtons()
    }

    private fun shareSelected() {
        val files = selectedFiles()
        if (files.isEmpty() || busy) return
        try {
            val uris = ArrayList<Uri>()
            for (f in files) uris.add(FileProvider.getUriForFile(this, "$packageName.updates", f))
            val intent = if (uris.size == 1) {
                Intent(Intent.ACTION_SEND).apply { putExtra(Intent.EXTRA_STREAM, uris[0]) }
            } else {
                Intent(Intent.ACTION_SEND_MULTIPLE).apply { putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris) }
            }
            intent.type = "video/*"
            val clip = ClipData.newRawUri("360 videos", uris[0])
            for (i in 1 until uris.size) clip.addItem(ClipData.Item(uris[i]))
            intent.clipData = clip
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            startActivity(Intent.createChooser(intent, "Share ${files.size} video${if (files.size == 1) "" else "s"}"))
        } catch (e: Exception) {
            statusLabel.text = "Could not open the Share sheet: ${e.message}"
        }
    }

    private fun confirmSaveToGallery() {
        val files = selectedFiles()
        if (files.isEmpty() || busy) return
        val n = files.size
        AlertDialog.Builder(this)
            .setTitle("Save $n video${if (n == 1) "" else "s"} to the Gallery?")
            .setMessage(
                "They go to Movies › photobooth4u in your Gallery. Videos that are already there are skipped. " +
                    "Note: deleting one of these from the Gallery also deletes it from this app."
            )
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Save") { _, _ -> saveToGallery(files) }
            .show()
    }

    private fun saveToGallery(files: List<File>) {
        val store = PBLocal.ensureActive(this)
        if (store.galleryNeedsPermission()) {
            // Android 9 and lower: the Gallery copy needs the storage permission. Ask once, then carry on.
            pendingGalleryFiles = files
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), REQ_STORAGE)
            return
        }
        busy = true
        progressBar.progress = 0
        progressBar.max = files.size
        progressBar.visibility = View.VISIBLE
        statusLabel.text = "Saving to the Gallery… 0 of ${files.size}"
        refreshButtons()
        worker.execute {
            val result = try {
                store.copyVideosToGallery(files) { done, total ->
                    ui.post {
                        progressBar.progress = done
                        statusLabel.text = "Saving to the Gallery… $done of $total"
                    }
                }
            } catch (e: Exception) {
                PBLocal.GalleryCopyResult(0, 0, files.size, false)
            }
            ui.post {
                busy = false
                progressBar.visibility = View.GONE
                refreshButtons()
                statusLabel.text = when {
                    result.needsPermission -> "Storage access is off, so nothing was saved."
                    result.failed > 0 -> "✓ ${result.added} saved · ${result.failed} could not be saved. Try those again."
                    result.added == 0 && result.already > 0 -> "✓ Already in the Gallery (${result.already})"
                    result.already > 0 -> "✓ ${result.added} saved · ${result.already} were already in the Gallery"
                    else -> "✓ ${result.added} video${if (result.added == 1) "" else "s"} saved to the Gallery"
                }
            }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_STORAGE) return
        val files = pendingGalleryFiles
        pendingGalleryFiles = null
        if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED && files != null) {
            saveToGallery(files)
        } else {
            statusLabel.text = "Storage access is off, so nothing was saved. You can still use Share."
        }
    }

    // ---------- thumbnails ----------

    private fun loadThumb(file: File, into: ImageView) {
        val key = file.absolutePath
        val cached = thumbCache.get(key)
        if (cached != null) {
            into.setImageBitmap(cached)
            return
        }
        into.setImageBitmap(null)
        into.tag = key
        try {
            thumbWorker.execute {
                var bmp: Bitmap? = null
                val r = MediaMetadataRetriever()
                try {
                    r.setDataSource(key)
                    // From the middle: an intro at the start is the same for every guest.
                    val midUs = (r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 1000L) * 500L
                    bmp = r.getFrameAtTime(midUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                        ?.let { Bitmap.createScaledBitmap(it, 160, (160f * it.height / it.width.coerceAtLeast(1)).toInt().coerceAtLeast(1), true) }
                } catch (_: Exception) {
                } finally {
                    try { r.release() } catch (_: Exception) { }
                }
                val got = bmp ?: return@execute
                thumbCache.put(key, got)
                ui.post { if (into.tag == key) into.setImageBitmap(got) }
            }
        } catch (_: Exception) { }
    }

    // ---------- list ----------

    private inner class RowAdapter : BaseAdapter() {
        override fun getCount(): Int = rows.size
        override fun getItem(position: Int): Any = rows[position]
        override fun getItemId(position: Int): Long = position.toLong()

        override fun getView(position: Int, convertView: View?, parent: ViewGroup?): View {
            val row = rows[position]
            val v = convertView ?: buildRow()
            val thumb = v.findViewById<ImageView>(ID_THUMB)
            val name = v.findViewById<TextView>(ID_NAME)
            val detail = v.findViewById<TextView>(ID_DETAIL)
            val check = v.findViewById<TextView>(ID_CHECK)
            name.text = row.file.name
            val whenText = if (row.date > 0L) DateFormat.format("d MMM yyyy, h:mm a", Date(row.date)).toString() + " · " else ""
            detail.text = whenText + Formatter.formatFileSize(this@SpinEventVideosActivity, row.bytes)
            val on = selected.contains(row.file.absolutePath)
            check.text = if (on) "✔" else "○"
            check.setTextColor(if (on) Color.parseColor("#4DC773") else Color.parseColor("#80FFFFFF"))
            loadThumb(row.file, thumb)
            v.setOnClickListener {
                if (busy) return@setOnClickListener
                val path = row.file.absolutePath
                if (!selected.add(path)) selected.remove(path)
                val nowOn = selected.contains(path)
                check.text = if (nowOn) "✔" else "○"
                check.setTextColor(if (nowOn) Color.parseColor("#4DC773") else Color.parseColor("#80FFFFFF"))
                refreshButtons()
            }
            return v
        }
    }

    private fun buildRow(): View {
        val rowView = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(14), px(8), px(14), px(8))
            layoutParams = rowLayoutParams()
        }
        val thumb = ImageView(this).apply {
            id = ID_THUMB
            scaleType = ImageView.ScaleType.CENTER_CROP
            background = bg("#1AFFFFFF", 8)
            clipToOutline = true
            layoutParams = LinearLayout.LayoutParams(px(56), px(56))
        }
        val texts = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                leftMargin = px(12); rightMargin = px(8)
            }
        }
        val name = TextView(this).apply {
            id = ID_NAME
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.MIDDLE
        }
        val detail = TextView(this).apply {
            id = ID_DETAIL
            textSize = 12f
            setTextColor(Color.parseColor("#B8B4BE"))
            maxLines = 1
        }
        texts.addView(name)
        texts.addView(detail)
        val check = TextView(this).apply {
            id = ID_CHECK
            textSize = 24f
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(px(32), px(32))
        }
        rowView.addView(thumb)
        rowView.addView(texts)
        rowView.addView(check)
        return rowView
    }

    private fun rowLayoutParams(): android.widget.AbsListView.LayoutParams =
        android.widget.AbsListView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, px(72))

    // ---------- layout ----------

    private fun smallBtn(label: String, hex: String, onClick: () -> Unit): Button = Button(this).apply {
        text = label
        textSize = 14f
        isAllCaps = false
        setTypeface(null, Typeface.BOLD)
        setTextColor(Color.WHITE)
        background = bg(hex, 12)
        setPadding(px(6), 0, px(6), 0)
        setOnClickListener { onClick() }
    }

    private fun buildUi(): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0F0E13"))
            setPadding(px(14), px(14), px(14), px(14))
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val title = TextView(this).apply {
            text = "📁 Event videos"
            textSize = 20f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val closeBtn = smallBtn("Close", "#C93D26") { finish() }
        closeBtn.layoutParams = LinearLayout.LayoutParams(px(84), px(40))
        header.addView(title)
        header.addView(closeBtn)
        root.addView(header)

        eventBtn = smallBtn("…", "#1FFFFFFF") { chooseEvent() }
        eventBtn.isAllCaps = false
        eventBtn.ellipsize = TextUtils.TruncateAt.END
        eventBtn.maxLines = 1
        eventBtn.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, px(44)).apply { topMargin = px(10) }
        root.addView(eventBtn)

        infoLabel = TextView(this).apply {
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#D9D6DD"))
            setPadding(0, px(8), 0, 0)
        }
        root.addView(infoLabel)

        val hint = TextView(this).apply {
            text = "Tap videos to choose them, or Select all. Share sends them to WhatsApp, Drive, Bluetooth or a cable. Save to Gallery copies them into the phone's Gallery."
            textSize = 11.5f
            setTextColor(Color.parseColor("#9A95A1"))
            setPadding(0, px(2), 0, px(6))
        }
        root.addView(hint)

        list = ListView(this).apply {
            divider = android.graphics.drawable.ColorDrawable(Color.parseColor("#1AFFFFFF"))
            dividerHeight = 1
            this.adapter = this@SpinEventVideosActivity.adapter
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        emptyLabel = TextView(this).apply {
            text = "No videos saved on this phone yet.\nFinished 360 videos appear here after each spin."
            textSize = 14f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#B8B4BE"))
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        root.addView(list)
        root.addView(emptyLabel)

        statusLabel = TextView(this).apply {
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#59C7FA"))
            gravity = Gravity.CENTER
            setPadding(0, px(8), 0, px(4))
        }
        root.addView(statusLabel)

        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, px(10))
        }
        root.addView(progressBar)

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, px(48)).apply { topMargin = px(6) }
        }
        selectAllBtn = smallBtn("Select all", "#2AFFFFFF") { toggleSelectAll() }
        shareBtn = smallBtn("Share", "#1E3B52") { shareSelected() }
        selectAllBtn.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply { rightMargin = px(4) }
        shareBtn.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply { leftMargin = px(4) }
        btnRow.addView(selectAllBtn)
        btnRow.addView(shareBtn)
        root.addView(btnRow)

        galleryBtn = smallBtn("Save to Gallery", "#1F6642") { confirmSaveToGallery() }
        galleryBtn.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, px(48)).apply { topMargin = px(8) }
        root.addView(galleryBtn)

        refreshButtons()
        return root
    }

    companion object {
        private const val REQ_STORAGE = 4721
        private const val ID_THUMB = 0x7E570001
        private const val ID_NAME = 0x7E570002
        private const val ID_DETAIL = 0x7E570003
        private const val ID_CHECK = 0x7E570004

        /** Opens the Event videos list from any screen of the 360 app. */
        fun open(from: Context) {
            from.startActivity(Intent(from, SpinEventVideosActivity::class.java))
        }
    }
}
