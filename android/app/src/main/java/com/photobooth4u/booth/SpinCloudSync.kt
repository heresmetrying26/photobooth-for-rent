package com.photobooth4u.booth

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import kotlin.concurrent.thread

/**
 * Offline-first two-way cloud sync between Laptop 360 Desk and Android 360 Arm Cam via `/api/setup`.
 * Supports both regular booth licences and slot-free `-360` licences (`PB4U-LIC1`).
 * Caches custom PNG frames and trimmed `.m4a` music locally so venue day works 100% offline.
 */
object SpinCloudSync {

    private const val PREFS = "pb4u_spin_cloud_v2"
    private const val KEY_LOOK = "studio_look_json"
    private const val KEY_PRESETS = "saved_presets_json"
    private const val KEY_DELETED = "saved_presets_del_json"
    private const val KEY_LAST_SYNC_AT = "last_sync_at"
    private const val KEY_LAST_SYNC_LABEL = "last_sync_label"
    // Edit time of the cloud's active look when this phone last saw it (a pull) or put it there (its own Save & Sync).
    // A pull only takes a cloud look newer than that: the same old template is never put back over the phone's
    // own text again (the echo of its own push, or a phone clock a little behind the server's).
    private const val KEY_SEEN_CLOUD_LOOK_AT = "seen_cloud_look_at"

    private val mainHandler = Handler(Looper.getMainLooper())

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun loadLocalLook(ctx: Context): SpinStudioLook? {
        val raw = prefs(ctx).getString(KEY_LOOK, null) ?: return null
        return try { SpinStudioLook.fromJson(JSONObject(raw)) } catch (_: Exception) { null }
    }

    fun saveLocalLook(ctx: Context, look: SpinStudioLook) {
        prefs(ctx).edit().putString(KEY_LOOK, look.toJson().toString()).apply()
    }

    fun loadSavedPresets(ctx: Context): List<SpinSavedPreset> {
        val raw = prefs(ctx).getString(KEY_PRESETS, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { SpinSavedPreset.fromJson(arr.optJSONObject(it)) }
                .sortedByDescending { it.savedAt }
        } catch (_: Exception) { emptyList() }
    }

    fun saveLocalPresets(ctx: Context, presets: List<SpinSavedPreset>) {
        val arr = JSONArray()
        presets.forEach { arr.put(it.toJson()) }
        prefs(ctx).edit().putString(KEY_PRESETS, arr.toString()).apply()
    }

    fun loadDeletedTombs(ctx: Context): MutableMap<String, Long> {
        val out = mutableMapOf<String, Long>()
        val raw = prefs(ctx).getString(KEY_DELETED, null) ?: return out
        try {
            val o = JSONObject(raw)
            val it = o.keys()
            while (it.hasNext()) {
                val k = it.next()
                val v = o.optLong(k, 0L)
                if (v > 0L) out[k] = v
            }
        } catch (_: Exception) { }
        return out
    }

    fun saveDeletedTombs(ctx: Context, tombs: Map<String, Long>) {
        val o = JSONObject()
        tombs.forEach { (k, v) -> o.put(k, v) }
        prefs(ctx).edit().putString(KEY_DELETED, o.toString()).apply()
    }

    fun lastSyncLabel(ctx: Context): String = prefs(ctx).getString(KEY_LAST_SYNC_LABEL, "") ?: ""

    private fun seenCloudLookAt(ctx: Context): Long = prefs(ctx).getLong(KEY_SEEN_CLOUD_LOOK_AT, 0L)

    private fun markCloudLookSeen(ctx: Context, at: Long) {
        if (at > seenCloudLookAt(ctx)) prefs(ctx).edit().putLong(KEY_SEEN_CLOUD_LOOK_AT, at).apply()
    }

    fun cachedOverlayFile(store: PBLocal, assetId: String): File =
        File(store.overlaysDirectory(), "spin_asset_$assetId.png")

    fun cachedMusicFile(store: PBLocal, assetId: String): File =
        File(store.overlaysDirectory(), "spin_asset_$assetId.m4a")

    fun cachedOverlayBitmap(store: PBLocal, assetId: String): Bitmap? {
        if (assetId.isEmpty()) return null
        val f = cachedOverlayFile(store, assetId)
        return if (f.exists() && f.length() > 0L) BitmapFactory.decodeFile(f.absolutePath) else null
    }

    fun existingMusicFile(store: PBLocal, assetId: String): File? {
        if (assetId.isEmpty()) return null
        val f = cachedMusicFile(store, assetId)
        return if (f.exists() && f.length() > 0L) f else null
    }

    private fun authJson(ctx: Context): JSONObject? {
        val sCtx = PBLocal.spinContext
        if (sCtx.licence.isNotEmpty() && sCtx.mid.isNotEmpty()) {
            return JSONObject().put("licence", sCtx.licence).put("mid", sCtx.mid)
        }
        val appLic = AppLicence(ctx.applicationContext)
        val lic = appLic.currentLicenceString()
        if (!lic.isNullOrEmpty()) {
            return JSONObject().put("licence", lic).put("mid", appLic.machineId())
        }
        return null
    }

    fun canSyncToCloud(ctx: Context): Boolean = authJson(ctx) != null

    data class PullResult(
        val ok: Boolean,
        val syncedLook: SpinStudioLook?,
        val presets: List<SpinSavedPreset>,
        val appliedRemoteLook: Boolean,
        val error: String?
    )

    fun pullFromCloud(
        ctx: Context,
        store: PBLocal,
        currentLook: SpinStudioLook,
        forceApplyRemote: Boolean = false,
        onDone: (PullResult) -> Unit
    ) {
        val appCtx = ctx.applicationContext
        val auth = authJson(appCtx)
        if (auth == null) {
            mainHandler.post {
                onDone(PullResult(false, null, loadSavedPresets(appCtx), false, "Activate with your -360 code to enable cloud sync."))
            }
            return
        }
        thread(name = "pb-spin-sync-pull", isDaemon = true) {
            try {
                val req = JSONObject(auth.toString()).put("action", "spin-get")
                val resp = postSetup(req)
                if (resp == null || !resp.optBoolean("ok", false)) {
                    val err = resp?.optString("error", "")?.ifEmpty { "Offline — using cached template." } ?: "Offline — using cached template."
                    mainHandler.post { onDone(PullResult(false, null, loadSavedPresets(appCtx), false, err)) }
                    return@thread
                }

                val remotePresets = mutableListOf<SpinSavedPreset>()
                resp.optJSONArray("presets")?.let { arr ->
                    for (i in 0 until arr.length()) {
                        SpinSavedPreset.fromJson(arr.optJSONObject(i))?.let { remotePresets.add(it) }
                    }
                }
                val merged = mergePresets(appCtx, remotePresets, resp.optJSONObject("deleted"))
                saveLocalPresets(appCtx, merged)

                var remoteLook: SpinStudioLook? = null
                var shouldApply = false
                resp.optJSONObject("activeLook")?.let { activeObj ->
                    val parsed = SpinStudioLook.fromJson(activeObj, currentLook)
                    remoteLook = parsed
                    val cloudAt = activeObj.optLong("updatedAt", 0L)
                    val isNewCloudLook = cloudAt > seenCloudLookAt(appCtx)
                    if (forceApplyRemote || (isNewCloudLook && parsed.updatedAt > currentLook.updatedAt)) {
                        shouldApply = true
                    }
                    if (isNewCloudLook) markCloudLookSeen(appCtx, cloudAt)
                }

                // Download missing custom PNG & M4A assets once and cache offline
                val assetIds = LinkedHashSet<String>()
                remoteLook?.let {
                    if (it.customFrameAssetId.isNotEmpty()) assetIds.add(it.customFrameAssetId)
                    if (it.musicAssetId.isNotEmpty()) assetIds.add(it.musicAssetId)
                }
                merged.forEach { p ->
                    if (p.look.customFrameAssetId.isNotEmpty()) assetIds.add(p.look.customFrameAssetId)
                    if (p.look.musicAssetId.isNotEmpty()) assetIds.add(p.look.musicAssetId)
                }
                downloadMissingAssets(auth, store, assetIds)

                prefs(appCtx).edit().apply {
                    putLong(KEY_LAST_SYNC_AT, System.currentTimeMillis())
                    remoteLook?.templateName?.takeIf { it.isNotEmpty() }?.let { putString(KEY_LAST_SYNC_LABEL, it) }
                    apply()
                }

                mainHandler.post {
                    onDone(PullResult(true, remoteLook, merged, shouldApply, null))
                }
            } catch (e: Exception) {
                mainHandler.post {
                    onDone(PullResult(false, null, loadSavedPresets(appCtx), false, "Offline — using cached template."))
                }
            }
        }
    }

    fun pushToCloud(
        ctx: Context,
        store: PBLocal,
        activeLook: SpinStudioLook,
        customOverlay: Bitmap?,
        forceActiveLook: Boolean = true,
        onDone: ((Boolean, String?) -> Unit)? = null
    ) {
        val appCtx = ctx.applicationContext
        val auth = authJson(appCtx)
        if (auth == null) {
            mainHandler.post { onDone?.invoke(false, "Activate with your -360 code to sync.") }
            return
        }
        thread(name = "pb-spin-sync-push", isDaemon = true) {
            try {
                val lookToSend = activeLook.copy(updatedAt = System.currentTimeMillis(), source = "android")
                if (lookToSend.frameStyle == "custom" && lookToSend.customFrameAssetId.isEmpty() && customOverlay != null && !customOverlay.isRecycled) {
                    val baos = ByteArrayOutputStream()
                    customOverlay.compress(Bitmap.CompressFormat.PNG, 100, baos)
                    val png = baos.toByteArray()
                    if (png.size <= 2_500_000) {
                        val aid = "a${System.currentTimeMillis()}${UUID.randomUUID().toString().replace("-", "").take(8)}"
                        cachedOverlayFile(store, aid).writeBytes(png)
                        val dataUrl = "data:image/png;base64," + Base64.encodeToString(png, Base64.NO_WRAP)
                        val putReq = JSONObject(auth.toString())
                            .put("action", "asset-put")
                            .put("id", aid)
                            .put("data", dataUrl)
                        val pr = postSetup(putReq)
                        if (pr != null && pr.optBoolean("ok", false)) {
                            lookToSend.customFrameAssetId = aid
                        }
                    }
                }
                saveLocalLook(appCtx, lookToSend)

                val presetsArr = JSONArray()
                loadSavedPresets(appCtx).forEach { presetsArr.put(it.toJson()) }
                val delObj = JSONObject()
                loadDeletedTombs(appCtx).forEach { (k, v) -> delObj.put(k, v) }

                val req = JSONObject(auth.toString())
                    .put("action", "spin-save")
                    .put("activeLook", lookToSend.toJson())
                    .put("presets", presetsArr)
                    .put("deleted", delObj)
                    .put("forceActiveLook", forceActiveLook)

                val resp = postSetup(req)
                val ok = resp != null && resp.optBoolean("ok", false)
                if (ok && resp != null) {
                    resp.optJSONArray("presets")?.let { arr ->
                        val synced = (0 until arr.length()).mapNotNull { SpinSavedPreset.fromJson(arr.optJSONObject(it)) }
                        saveLocalPresets(appCtx, synced)
                    }
                    // The cloud look is now this phone's own (the server stamps it with its own time): not a new one to load back.
                    if (forceActiveLook) markCloudLookSeen(appCtx, resp.optJSONObject("activeLook")?.optLong("updatedAt", 0L) ?: 0L)
                    prefs(appCtx).edit()
                        .putLong(KEY_LAST_SYNC_AT, System.currentTimeMillis())
                        .putString(KEY_LAST_SYNC_LABEL, lookToSend.templateName)
                        .apply()
                }
                mainHandler.post { onDone?.invoke(ok, resp?.optString("error")) }
            } catch (e: Exception) {
                mainHandler.post { onDone?.invoke(false, "Saved locally — will sync when online.") }
            }
        }
    }

    private fun downloadMissingAssets(auth: JSONObject, store: PBLocal, ids: Set<String>) {
        for (aid in ids) {
            if (!aid.startsWith("a") || aid.length < 10) continue
            val pngFile = cachedOverlayFile(store, aid)
            val m4aFile = cachedMusicFile(store, aid)
            if (pngFile.exists() || m4aFile.exists()) continue
            val req = JSONObject(auth.toString())
                .put("action", "asset-get")
                .put("ids", JSONArray().put(aid))
            val resp = postSetup(req, readTimeoutMs = 15_000) ?: continue
            val dataUrl = resp.optJSONObject("assets")?.optString(aid, "") ?: ""
            val comma = dataUrl.indexOf(',')
            if (comma <= 0) continue
            val header = dataUrl.substring(0, comma).lowercase()
            val raw = try { Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT) } catch (_: Exception) { continue }
            if (header.contains("audio/")) {
                try { m4aFile.writeBytes(raw) } catch (_: Exception) { }
            } else if (header.contains("image/")) {
                try { pngFile.writeBytes(raw) } catch (_: Exception) { }
            }
        }
    }

    private fun mergePresets(ctx: Context, remote: List<SpinSavedPreset>, remoteDel: JSONObject?): List<SpinSavedPreset> {
        val tombs = loadDeletedTombs(ctx)
        if (remoteDel != null) {
            val it = remoteDel.keys()
            while (it.hasNext()) {
                val k = it.next()
                val ts = remoteDel.optLong(k, 0L)
                if (ts > (tombs[k] ?: 0L)) tombs[k] = ts
            }
            saveDeletedTombs(ctx, tombs)
        }
        val byId = LinkedHashMap<String, SpinSavedPreset>()
        (loadSavedPresets(ctx) + remote).forEach { p ->
            val old = byId[p.id]
            if (old == null || p.savedAt > old.savedAt) byId[p.id] = p
        }
        return byId.values
            .filter { p -> (tombs[p.id] ?: 0L) < p.savedAt }
            .sortedByDescending { it.savedAt }
    }

    private fun postSetup(payload: JSONObject, readTimeoutMs: Int = 8_000): JSONObject? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(AppLicence.SERVER + "/api/setup").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 5_000
                readTimeout = readTimeoutMs
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: return null
            JSONObject(text)
        } catch (_: Exception) {
            null
        } finally {
            try { conn?.disconnect() } catch (_: Exception) { }
        }
    }
}
