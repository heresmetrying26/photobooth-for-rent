package com.photobooth4u.booth

import android.Manifest
import android.annotation.SuppressLint
import android.content.ComponentCallbacks2
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var root: FrameLayout
    private lateinit var btBridge: BTBridge
    private var esp32Bridge: Esp32Bridge? = null
    private var netPrintBridge: NetPrintBridge? = null
    private lateinit var pbLocal: PBLocal
    private var voiceBridge: VoiceBridge? = null
    private lateinit var licence: AppLicence
    private var shareServer: LocalShareServer? = null
    private var boothWifi: BoothWifi? = null
    private var cameraHelper: UsbCameraHelper? = null
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null

    // This tablet's rental-code entitlements, from the last time status() said ok —
    // what the bundled booth is actually allowed to turn on, and when it stops.
    private var activeFeat: JSONObject? = null
    private var activeExp: Long? = null
    private var activeRenter: String = ""

    // The native "enter your code" screen shown over the WebView until this tablet
    // is activated (see AppLicence). Built once, then shown/hidden.
    private var gateRoot: View? = null
    private var gateMessage: TextView? = null
    private var gateCode: EditText? = null
    private var gateTrialName: EditText? = null
    private var gateTrialBtn: Button? = null
    private var gateContactBtn: Button? = null
    private var gateContactUrl: String = AppLicence.FB_PAGE_URL
    private var gateForceTrialName: Boolean = false
    private var gateButton: Button? = null
    private var gateReason: String = ""
    private val checkinHandler = Handler(Looper.getMainLooper())
    private var netCallback: ConnectivityManager.NetworkCallback? = null
    private var pendingNetEvent: Runnable? = null
    private fun dispatchNetSyncEvent(eventName: String, delayMs: Long = 700L) {
        pendingNetEvent?.let { checkinHandler.removeCallbacks(it) }
        val task = Runnable {
            if (::webView.isInitialized && !webViewDestroyed && offlineLoaded) {
                webView.evaluateJavascript("try{window.dispatchEvent(new Event('$eventName'));}catch(e){}", null)
            }
        }
        pendingNetEvent = task
        checkinHandler.postDelayed(task, delayMs)
    }
    private val expiryCheck = Runnable {
        if (::licence.isInitialized && !licence.status().ok) {
            bootWithLicence()
        }
    }
    private var firstCheckin = true     // every start-up asks for the newest licence, so Admin changes arrive after a restart
    private val checkinLoop = object : Runnable {
        override fun run() {
            if (::licence.isInitialized && isNetworkAvailable()) {
                val first = firstCheckin
                firstCheckin = false
                licence.checkin(force = first) { res ->
                    if (res == "ok") {
                        val st = licence.status()
                        if (st.ok && st.payload != null) {
                            activeFeat = st.payload.optJSONObject("feat")
                            val trad = activeFeat?.optBoolean("traditional", true) ?: true
                            val orient = activeFeat?.optString("orientation", "either") ?: "either"
                            val arrangeOn = activeFeat?.optBoolean("arrangePrintOpt", false) ?: false
                            val exObj = activeFeat?.optJSONObject("extras")
                            val extrasJs = listOf("vintage", "roving", "flipbook", "video", "spin360").joinToString(",") {
                                val def = (it != "spin360")
                                it + ":" + (exObj?.optBoolean(it, def) ?: def)
                            }
                            val savedPref = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString("pref_orientation", null)
                            if (orient == "either") {
                                applyOrientation(savedPref ?: "either")
                            } else {
                                applyOrientation(orient)
                            }
                            val licStr = licence.currentLicenceString() ?: ""
                            val midStr = licence.machineId()
                            val selfTrialOn = (activeFeat?.optBoolean("selfTrial", false) == true) && !(st.payload.optBoolean("lifetime", false))
                            val newExpMs = if (st.payload.has("exp") && !st.payload.isNull("exp")) st.payload.optLong("exp") else 253402300799000L
                            activeExp = if (st.payload.has("exp") && !st.payload.isNull("exp")) st.payload.optLong("exp") else null
                            activeRenter = st.payload.optString("renter", "")
                            val js = "window.__PB=window.__PB||{};window.__PB.traditional=$trad;window.__PB.arrangePrintOpt=$arrangeOn;window.__PB.extras={$extrasJs};window.__PB.orientation=" + jsStr(orient) + ";window.__PB.selfTrial=$selfTrialOn;window.__PB.desktop=window.__PB.desktop||{};window.__PB.desktop.appMode=" + jsStr(licensedBoothMode()) + ";window.__PB.exp=$newExpMs;window.__PB.trialExp=$newExpMs;window.__PB.appAuth={licence:" + jsStr(licStr) + ",mid:" + jsStr(midStr) + "};try{window.dispatchEvent(new Event('pb-mode-change'));window.dispatchEvent(new Event('pb-arrange-print-change'));window.dispatchEvent(new Event('pb-extras-change'));window.dispatchEvent(new Event('pb-orientation-change'));window.dispatchEvent(new Event('pb-trial-change'));window.dispatchEvent(new Event('online'));}catch(e){}"
                            runOnUiThread {
                                if (::webView.isInitialized && !webViewDestroyed) {
                                    try { webView.evaluateJavascript(js, null) } catch (_: Throwable) { }
                                }
                            }
                        } else {
                            runOnUiThread { bootWithLicence() }
                        }
                    } else if (res == "revoked" || !licence.status().ok) {
                        runOnUiThread { bootWithLicence() }
                    }
                }
            }
            checkinHandler.postDelayed(this, 10 * 60_000L)
        }
    }

    private val PREFS_NAME = "photobooth_prefs"
    private val PREF_URL = "booth_url"
    private val PREF_LIVE = "use_live_url"
    private val DEFAULT_URL = "https://photobooth4u.netlify.app/"
    private val BASE_URL   = "https://photobooth4u.netlify.app/"
    private val ASSET_BOOTH = "booth.html"
    private var offlineLoaded = false
    @Volatile private var webViewDestroyed = false
    private var activeLifetime = false      // this tablet's code is a Lifetime code (the booth shows the same options as online)
    private var pageErrorToasts = 0

    private val REQ_CAMERA_PERMISSION = 2001
    private val pendingWebPermRequests = mutableListOf<PermissionRequest>()
    private var cameraPermPromptInFlight = false
    private var hadCameraPermission = false

    companion object {
        private var lastRenderCrashAt: Long = 0L
        private var rapidRenderCrashes: Int = 0
    }

    // ---- New version prompt ----
    // By default, the app will not pop up update prompts automatically (operators prefer manual checks in Step 6 Share).
    // If enabled in settings, it checks at launch, onResume, and periodically while open.
    // "Update" downloads the APK inside the app with a progress bar (AppUpdater), and Android
    // then offers to install it over this app.
    private val PREF_AUTO_UPDATE_POPUP = "pref_auto_update_popup"
    private val updater by lazy { AppUpdater(this) }
    private val updateHandler = Handler(Looper.getMainLooper())
    private val updateLoop = object : Runnable {
        override fun run() {
            if (isAutoUpdatePopupEnabled()) {
                checkForAppUpdate()
                updateHandler.postDelayed(this, 5 * 60_000L)
            }
        }
    }
    @Volatile private var updateChecking = false
    private var updateDialog: AlertDialog? = null
    @Volatile private var foundUpdate: Pair<String, String>? = null   // (url, version) of the newest app the site offers

    private fun isAutoUpdatePopupEnabled(): Boolean {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getBoolean(PREF_AUTO_UPDATE_POPUP, false)
    }

    private fun setAutoUpdatePopupEnabled(enabled: Boolean) {
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().putBoolean(PREF_AUTO_UPDATE_POPUP, enabled).apply()
        updateHandler.removeCallbacks(updateLoop)
        if (enabled) {
            updateHandler.postDelayed(updateLoop, 20_000L)
        }
    }

    private fun myVersion(): String = try { packageManager.getPackageInfo(packageName, 0).versionName ?: "" } catch (e: Exception) { "" }

    /** Setup → App updates: tells the booth page what the last manual check found (window.__PBUpdateEvent). */
    private fun reportUpdate(state: String, latest: String = "") {
        val j = JSONObject().put("state", state).put("latest", latest).put("current", myVersion()).toString()
        runOnUiThread {
            if (::webView.isInitialized && !webViewDestroyed) {
                try { webView.evaluateJavascript("window.__PBUpdateEvent&&window.__PBUpdateEvent($j)", null) } catch (e: Exception) { }
            }
        }
    }

    /** window.__PBUpdate: the "Check for updates" button in Setup (works even after "Later"). */
    inner class UpdateBridge {
        @android.webkit.JavascriptInterface fun version(): String = myVersion()
        @android.webkit.JavascriptInterface fun check() { runOnUiThread { checkForAppUpdate(manual = true) } }
        @android.webkit.JavascriptInterface fun start() {
            runOnUiThread { val f = foundUpdate; if (f != null) updater.start(f.first, f.second) else checkForAppUpdate(manual = true) }
        }
        @android.webkit.JavascriptInterface fun isAutoPopup(): Boolean = isAutoUpdatePopupEnabled()
        @android.webkit.JavascriptInterface fun setAutoPopup(enabled: Boolean) { runOnUiThread { setAutoUpdatePopupEnabled(enabled) } }
    }

    // Setup → Welcome screen → "Save power": the booth page asks for the tablet's own screen brightness (window.__PBScreen).
    // level 0..100 = percent of full brightness; -1 = back to the tablet's normal brightness.
    // True while the booth page is in "Lock booth" mode (the PIN lock in Setup). The page tells us through
    // window.__PBLock.setLocked(). Kept in memory only: after an app restart it is false until the page has
    // started and says otherwise, so a booth page that never starts can never trap the operator out of the menu.
    @Volatile private var boothLocked = false

    inner class LockBridge {
        @android.webkit.JavascriptInterface fun setLocked(locked: Boolean) {
            val changed = boothLocked != locked
            boothLocked = locked
            if (changed) runOnUiThread { applyHomeLock(locked) }
        }
        @android.webkit.JavascriptInterface fun isLocked(): Boolean = boothLocked
    }

    // Locked booth: ask Android to pin this app (screen pinning) so the Home and Recents buttons do nothing, even on a tablet whose
    // Home app is not photobooth4u (a trial tablet, client 2026-12-21). Android shows its own "pin this app" prompt when this starts.
    // Unlocking with the PIN lets go again. A guest who knows Android's unpin gesture (hold Back + Recents) can still leave: stopping
    // that needs the tablet's Home app set to photobooth4u (Operator menu, Kiosk Home App) or a managed-device setup.
    // Only called when the lock actually changes, so opening the app with the booth unlocked never asks Android for anything.
    private fun applyHomeLock(locked: Boolean) {
        try {
            val am = getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager
            val pinned = am.lockTaskModeState != android.app.ActivityManager.LOCK_TASK_MODE_NONE
            if (locked && !pinned) startLockTask()
            else if (!locked && pinned) stopLockTask()
        } catch (e: Throwable) {
            Log.w("PBMainActivity", "Home lock not changed: ${e.message}")
        }
    }

    inner class ScreenBridge {
        @android.webkit.JavascriptInterface fun setBrightness(level: Int) {
            runOnUiThread {
                try {
                    val lp = window.attributes
                    lp.screenBrightness = if (level < 0) WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE else (level.coerceIn(1, 100) / 100f)
                    window.attributes = lp
                } catch (_: Exception) { }
            }
        }
    }

    private fun checkForAppUpdate(manual: Boolean = false) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        if (manual) {
            if (!isNetworkAvailable()) { reportUpdate("offline"); return }
            reportUpdate("checking")
        } else {
            if (!isAutoUpdatePopupEnabled() || updateChecking || now - prefs.getLong("update_checked", 0L) < 4 * 60_000L || !isNetworkAvailable()) return
            updateChecking = true
        }
        Thread {
            try {
                val c = URL(BASE_URL + "api/updates").openConnection() as HttpURLConnection
                c.connectTimeout = if (manual) 10000 else 6000; c.readTimeout = if (manual) 10000 else 6000
                val body = c.inputStream.bufferedReader().use { it.readText() }
                prefs.edit().putLong("update_checked", now).apply()
                val a = JSONObject(body).optJSONObject("android")
                if (a == null) { if (manual) reportUpdate("error"); return@Thread }
                val latest = a.optString("version"); val url = a.optString("url")
                val mine = packageManager.getPackageInfo(packageName, 0).versionName ?: return@Thread
                if (latest.isEmpty() || !url.startsWith("https://") || !versionNewer(latest, mine)) { if (manual) reportUpdate("latest"); return@Thread }
                foundUpdate = url to latest
                if (manual) reportUpdate("available", latest)
                // When auto-popup is disabled (the default), no dialog is shown. In manual mode, the user updates via Step 6 Share UI.
                if (!isAutoUpdatePopupEnabled()) return@Thread
                // A check by hand always asks; the automatic one respects "Later" for a day.
                if (!manual && now < prefs.getLong("update_snooze_" + latest, 0L)) return@Thread
                runOnUiThread {
                    if (isFinishing || isDestroyed || updateDialog?.isShowing == true || updater.busy) return@runOnUiThread
                    updateDialog = AlertDialog.Builder(this)
                        .setTitle("New version available")
                        .setMessage("photobooth4u " + latest + " is ready (this tablet has " + mine + "). Update between events, not during a session.")
                        .setPositiveButton("Update") { _, _ -> updater.start(url, latest) }
                        .setNegativeButton("Later") { _, _ -> prefs.edit().putLong("update_snooze_" + latest, System.currentTimeMillis() + 24 * 3600_000L).apply() }
                        .show()
                }
            } catch (e: Exception) { if (manual) reportUpdate("offline") /* offline or the site is down: try again in 5 minutes */ }
            finally { if (!manual) updateChecking = false }
        }.start()
    }

    private fun versionNewer(a: String, b: String): Boolean {
        val x = a.split('.').map { it.toIntOrNull() ?: 0 }; val y = b.split('.').map { it.toIntOrNull() ?: 0 }
        for (i in 0 until maxOf(x.size, y.size)) { val p = x.getOrElse(i) { 0 }; val q = y.getOrElse(i) { 0 }; if (p != q) return p > q }
        return false
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // 1. Keep tablet screen awake during the event
        // 1. Keep tablet screen awake during the event and ensure hardware acceleration
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.setFlags(
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
        )

        // 2. Hide system navigation and status bars for Kiosk mode
        hideSystemBars()

        // 3. Set up WebView container
        root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#F5F1EA"))
        setContentView(root)

        webView = WebView(this)
        // LAYER_TYPE_NONE allows Chromium to composite directly into the hardware-accelerated window surface.
        // Forcing LAYER_TYPE_HARDWARE on a WebView forces an expensive offscreen FBO copy on every single frame,
        // which causes heavy stuttering and frame drops on budget tablet GPUs (e.g. VOVE Pad 9 Ultra).
        webView.setLayerType(View.LAYER_TYPE_NONE, null)
        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        // 4. Configure WebView Settings
        configureWebView()

        // 5. Inject BTBridge into JavaScript context (window.__BTBridge)
        btBridge = BTBridge(this, webView)
        webView.addJavascriptInterface(btBridge, "__BTBridge")
        // 5-esp32. Two-way Bluetooth Serial (BLE Nordic UART + Classic SPP) for ESP32 Cash Acceptor, Relays & NeoPixels
        esp32Bridge = Esp32Bridge(this, webView)
        webView.addJavascriptInterface(esp32Bridge!!, "__Esp32Bridge")
        // 5-instax. Fujifilm INSTAX Link photo printers over Bluetooth LE (window.__InstaxBridge); the protocol lives in the page
        webView.addJavascriptInterface(InstaxBridge(this, webView), "__InstaxBridge")
        // 5a. Every other printer (Epson, Canon, HP, Brother, Wi-Fi/Mopria…): Android's own print system (window.__PBPrint)
        webView.addJavascriptInterface(PrintBridge(this), "__PBPrint")
        // Wi-Fi printers found and printed to by the app itself, like NokoPrint (window.__PBNet)
        val netPrint = NetPrintBridge(this, webView)
        netPrintBridge = netPrint
        webView.addJavascriptInterface(netPrint, "__PBNet")

        // 5b. Offline photos: saved on this tablet through window.__PBLocal, and shown to guests' phones
        // over the booth Wi-Fi by a small web server in the app (no internet needed).
        pbLocal = PBLocal(this)
        // 360 videos that were still waiting to be sent online when the app was closed (Online mode of the 360)
        SpinOnline.start(applicationContext)
        pbLocal.onOrientationChange = { mode ->
            applyOrientation(mode, savePref = true)
        }
        pbLocal.onBoothModeChange = { online ->
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().putBoolean(PREF_BOOTH_ONLINE, online).apply()
            runOnUiThread { if (!webViewDestroyed) bootWithLicence() }
        }
        webView.addJavascriptInterface(pbLocal, "__PBLocal")
        // Android 9 and lower with storage allowed: any photo not yet in the Gallery (taken before this update) goes there now.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            val local = pbLocal
            Thread { try { local.copyOldPhotosToGallery() } catch (e: Throwable) { Log.w("MainActivity", "Gallery copy failed", e) } }.start()
        }
        // The spoken countdown uses the tablet's own text-to-speech voices (window.__PBVoice).
        val voice = VoiceBridge(this)
        voiceBridge = voice
        webView.addJavascriptInterface(voice, "__PBVoice")
        val share = LocalShareServer(pbLocal)
        shareServer = share
        PBLocal.activeShareServer = share
        Thread {
            try { share.start() } catch (e: Exception) { /* guests just won't get a QR */ }
        }.start()
        // The booth's own Wi-Fi (window.__PBWifi): this tablet makes the network guests join, so no router is needed.
        val wifi = BoothWifi(this, pbLocal)
        boothWifi = wifi
        webView.addJavascriptInterface(wifi, "__PBWifi")
        wifi.autoStart()
        // Setup → App updates: check for a new version by hand (window.__PBUpdate).
        webView.addJavascriptInterface(UpdateBridge(), "__PBUpdate")
        webView.addJavascriptInterface(ScreenBridge(), "__PBScreen")
        webView.addJavascriptInterface(LockBridge(), "__PBLock")

        // 5b2. A Nikon camera on the USB port: WebView has no WebUSB, so the app talks to it and the booth
        // reaches it on 127.0.0.1:17321 (same calls as the Windows Helper; the booth page recognises "PB4uAndroid").
        val cam = UsbCameraHelper(applicationContext)
        cam.printBridge = netPrint
        cameraHelper = cam
        Thread { try { cam.start() } catch (e: Exception) { Log.w("PBCam", "camera helper", e) } }.start()

        // 5b3. Background Print & Camera Helper foreground service (127.0.0.1:17321) for mobile Chrome & Web Booth
        PrintHelperService.start(this)

        // 5c. This tablet's offline-app licence — the same signed-licence system the
        // desktop app uses, tied to a rental code's "offline app" add-on. The booth stays
        // behind the activation screen until a code unlocks it (needs Wi-Fi once); after
        // that it keeps working offline until the code's next check-in is due.
        licence = AppLicence(this)
        pbLocal.authProvider = {
            JSONObject()
                .put("licence", licence.currentLicenceString() ?: "")
                .put("mid", licence.machineId())
                .toString()
        }
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: android.net.Network) {
                    dispatchNetSyncEvent("online", 700L)
                }
                override fun onCapabilitiesChanged(network: android.net.Network, caps: NetworkCapabilities) {
                    if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                        dispatchNetSyncEvent("online", 700L)
                    }
                }
                override fun onLost(network: android.net.Network) {
                    dispatchNetSyncEvent("offline", 400L)
                }
            }
            netCallback = cb
            cm?.registerDefaultNetworkCallback(cb)
        } catch (_: Exception) { }

        // 6. Request camera permissions if needed
        hadCameraPermission = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        checkAndRequestPermissions()

        // 7. Prevent accidental exit by guests (back button confirmation)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (::webView.isInitialized && !webViewDestroyed) {
                    val curUrl = webView.url ?: ""
                    val isLocalShare = curUrl.startsWith("http://127.0.0.1:") || curUrl.startsWith("http://localhost:")
                    if (isLocalShare) {
                        val list = try { webView.copyBackForwardList() } catch (_: Throwable) { null }
                        val prevUrl = if (list != null && list.currentIndex > 0) list.getItemAtIndex(list.currentIndex - 1)?.url ?: "" else ""
                        if (prevUrl.startsWith("http://127.0.0.1:") || prevUrl.startsWith("http://localhost:")) {
                            webView.goBack()
                        } else {
                            // Returning from local share page back to offline loadDataWithBaseURL booth
                            bootWithLicence()
                        }
                        return
                    }
                    if (webView.canGoBack()) {
                        webView.goBack()
                        return
                    }
                }
                // Locked booth: the Back button must not offer "Exit" or "Tablet Settings" to a guest either.
                if (boothLocked) {
                    Toast.makeText(this@MainActivity, "Booth is locked. Unlock with the PIN first.", Toast.LENGTH_SHORT).show()
                    return
                }
                showExitConfirmation()
            }
        })

        // 8. Apply saved orientation preference (or default landscape) before booting
        val initialPref = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString("pref_orientation", "landscape") ?: "landscape"
        applyOrientation(initialPref)

        // 9. Venue kiosk: boot the bundled booth once this tablet is activated (step 5c).
        // Live web is opt-in (long-press), and only attempted when the tablet actually has
        // a network right now — otherwise there's no point waiting on a request that can
        // only fail, so go straight to the offline booth.
        bootWithLicence()
        // Delete update APKs this app has already reached (they are ~30 MB each)
        try {
            val mine = packageManager.getPackageInfo(packageName, 0).versionName ?: ""
            updater.cleanUp { v -> versionNewer(v, mine) }
        } catch (e: Exception) { }
        if (isAutoUpdatePopupEnabled()) {
            updateHandler.postDelayed(updateLoop, 20_000L)
        }
        checkinHandler.postDelayed(checkinLoop, 8_000L)
    }

    // Applies this tablet's current licence status: shows the activation screen when it
    // isn't activated (or has lapsed), otherwise boots the booth with that code's actual
    // entitlements. Called at launch, after a successful activation, and from the gate's
    // retry buttons.
    private fun bootWithLicence() {
        val st = licence.status()
        if (!st.ok) {
            showActivationGate(st)
            return
        }
        hideActivationGate()
        activeFeat = st.payload?.optJSONObject("feat")
        activeLifetime = st.payload?.optBoolean("lifetime", false) ?: false
        activeExp = if (st.payload != null && st.payload.has("exp") && !st.payload.isNull("exp")) st.payload.optLong("exp") else null
        activeRenter = st.payload?.optString("renter", "") ?: ""
        checkinHandler.removeCallbacks(expiryCheck)
        val expAt = activeExp
        if (expAt != null && expAt < 253402300799000L) {
            val delay = expAt - System.currentTimeMillis()
            if (delay in 1L..(24L * 3600_000L)) {
                checkinHandler.postDelayed(expiryCheck, delay + 1500L)
            }
        }
        val adminOrientation = activeFeat?.optString("orientation", "either") ?: "either"
        val savedPref = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString("pref_orientation", null)
        if (adminOrientation == "either") {
            applyOrientation(savedPref ?: "either")
        } else {
            applyOrientation(adminOrientation)
        }
        if (useLiveUrl() && isNetworkAvailable()) {
            webView.loadUrl(getSavedUrl())
        } else {
            loadOfflineBooth()
        }
    }

    fun applyOrientation(mode: String, savePref: Boolean = false) {
        val m = mode.lowercase()
        if (savePref) {
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit().putString("pref_orientation", m).apply()
        }
        runOnUiThread {
            when (m) {
                "vertical", "portrait" -> {
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                }
                "landscape" -> {
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                }
                "either", "auto", "sensor", "unspecified" -> {
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                }
                else -> {
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                }
            }
        }
    }

    private fun showActivationGate(st: AppLicence.LicStatus) {
        offlineLoaded = false
        gateReason = st.reason
        var view = gateRoot
        if (view == null) {
            view = buildGateView()
            gateRoot = view
            root.addView(
                view,
                FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
            )
            ViewCompat.requestApplyInsets(view)
        }
        view.visibility = View.VISIBLE
        gateForceTrialName = false
        gateMessage?.text = st.message.ifBlank { "Enter your rental code — or type TRIAL and your name for a free 5-day trial (1× per device). Needs Wi-Fi once to activate, then works offline." }
        gateButton?.isEnabled = true
        val showContact = st.isTrial && (st.reason == "expired" || st.reason == "revoked")
        gateContactUrl = st.contactUrl.ifBlank { AppLicence.FB_PAGE_URL }
        gateContactBtn?.visibility = if (showContact) View.VISIBLE else View.GONE
        when (st.reason) {
            "checkin" -> {
                gateCode?.visibility = View.GONE
                gateTrialName?.visibility = View.GONE
                gateTrialBtn?.visibility = View.GONE
                gateButton?.text = "Retry now"
            }
            "clock" -> {
                gateCode?.visibility = View.GONE
                gateTrialName?.visibility = View.GONE
                gateTrialBtn?.visibility = View.GONE
                gateButton?.text = "I fixed it — retry"
            }
            else -> {
                gateCode?.visibility = View.VISIBLE
                syncGateTrialUi()
            }
        }
    }

    private fun isGateTrialActive(): Boolean {
        val c = gateCode?.text?.toString()?.trim() ?: ""
        return gateForceTrialName || c.equals("TRIAL", ignoreCase = true)
    }

    private fun syncGateTrialUi() {
        val on = isGateTrialActive()
        gateTrialName?.visibility = if (on) View.VISIBLE else View.GONE
        gateTrialBtn?.visibility = if (on) View.GONE else View.VISIBLE
        if (gateReason != "checkin" && gateReason != "clock") {
            gateButton?.text = if (on) "Start 5-day free trial" else "Activate"
        }
    }

    private fun openExternalUrl(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url.ifBlank { AppLicence.FB_PAGE_URL })))
        } catch (_: Exception) {
            Toast.makeText(this, url.ifBlank { AppLicence.FB_PAGE_URL }, Toast.LENGTH_LONG).show()
        }
    }

    private fun showTrialBlockedDialog(message: String, contactUrl: String) {
        val url = contactUrl.ifBlank { AppLicence.FB_PAGE_URL }
        AlertDialog.Builder(this)
            .setTitle("Free trial already used on this device")
            .setMessage(message)
            .setPositiveButton("Open Facebook Page") { _, _ -> openExternalUrl(url) }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun hideActivationGate() {
        gateRoot?.visibility = View.GONE
    }

    private fun px(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildGateView(): ScrollView {
        val scroll = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#F5F1EA"))
            isFillViewport = true
            isVerticalScrollBarEnabled = true
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            clipToPadding = false
        }

        // Outer centering wrapper inside ScrollView: centers when screen is tall, scrolls cleanly
        // from top to bottom without clipping when screen is short (landscape tablets / keyboard open).
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(px(18), px(20), px(18), px(28))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT
            )
        }
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        scroll.addView(outer)

        val contentCol = object : LinearLayout(this) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val maxW = px(480)
                val w = MeasureSpec.getSize(widthMeasureSpec)
                val clamped = if (w > maxW) MeasureSpec.makeMeasureSpec(maxW, MeasureSpec.getMode(widthMeasureSpec)) else widthMeasureSpec
                super.onMeasure(clamped, heightMeasureSpec)
            }
        }.apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        outer.addView(contentCol)

        fun roundedBg(fillHex: String, radiusDp: Int, strokeHex: String? = null): android.graphics.drawable.GradientDrawable {
            return android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.RECTANGLE
                cornerRadius = px(radiusDp).toFloat()
                setColor(Color.parseColor(fillHex))
                if (strokeHex != null) setStroke(px(1), Color.parseColor(strokeHex))
            }
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = roundedBg("#FFFFFF", 18, "#E4DCCF")
            setPadding(px(20), px(20), px(20), px(18))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        contentCol.addView(card)

        val title = TextView(this).apply {
            text = "Activate this tablet"
            textSize = 21f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#1C1A1E"))
            gravity = Gravity.CENTER
        }
        card.addView(title)

        val msg = TextView(this).apply {
            textSize = 13.5f
            setTextColor(Color.parseColor("#6B666C"))
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = px(8) }
        }
        card.addView(msg)
        gateMessage = msg

        val input = EditText(this).apply {
            hint = "Rental code or TRIAL"
            textSize = 15.5f
            gravity = Gravity.CENTER
            setSingleLine(true)
            setTextColor(Color.parseColor("#1C1A1E"))
            setHintTextColor(Color.parseColor("#8C8580"))
            background = roundedBg("#FAF7F2", 11, "#E4DCCF")
            setPadding(px(14), px(11), px(14), px(11))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = px(14) }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
                override fun afterTextChanged(s: Editable?) {
                    gateForceTrialName = false
                    syncGateTrialUi()
                }
            })
        }
        card.addView(input)
        gateCode = input

        val nameInput = EditText(this).apply {
            hint = "Your name (required for 5-day free trial)"
            textSize = 14.5f
            gravity = Gravity.CENTER
            setSingleLine(true)
            setTextColor(Color.parseColor("#1C1A1E"))
            setHintTextColor(Color.parseColor("#8C8580"))
            background = roundedBg("#FAF7F2", 11, "#E4DCCF")
            setPadding(px(14), px(11), px(14), px(11))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = px(8) }
            visibility = View.GONE
        }
        card.addView(nameInput)
        gateTrialName = nameInput

        val btn = Button(this).apply {
            text = "Activate"
            textSize = 15f
            isAllCaps = false
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = roundedBg("#C93D27", 12)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                px(46)
            ).apply { topMargin = px(12) }
            setOnClickListener { onGateButton() }
        }
        card.addView(btn)
        gateButton = btn

        val tryTrialBtn = Button(this).apply {
            text = "Try 5-day free trial (TRIAL)"
            textSize = 12.5f
            isAllCaps = false
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#C93D27"))
            background = roundedBg("#FBEDEA", 20, "#F2C9C0")
            setPadding(px(16), px(6), px(16), px(6))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                px(36)
            ).apply { topMargin = px(10) }
            setOnClickListener {
                gateCode?.setText("TRIAL")
                syncGateTrialUi()
                gateContactBtn?.visibility = View.GONE
                gateTrialName?.requestFocus()
            }
        }
        card.addView(tryTrialBtn)
        gateTrialBtn = tryTrialBtn

        val contactBtn = Button(this).apply {
            text = "Message Photobooth4u on Facebook"
            textSize = 13.5f
            isAllCaps = false
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = roundedBg("#1877F2", 11)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                px(44)
            ).apply { topMargin = px(10) }
            visibility = View.GONE
            setOnClickListener { openExternalUrl(gateContactUrl) }
        }
        card.addView(contactBtn)
        gateContactBtn = contactBtn

        // Companion modes row (Roving DSLR Bridge + Laptop Guest & Camera Bridge side-by-side so
        // everything fits cleanly on landscape tablets without pushing off the bottom).
        val companionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = px(12) }
        }
        contentCol.addView(companionRow)

        val roveBtn = Button(this).apply {
            text = "📷 Roving DSLR Bridge"
            textSize = 12.5f
            isAllCaps = false
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#2EA66B"))
            background = roundedBg("#EAF7EF", 11, "#2EA66B")
            setPadding(px(8), px(6), px(8), px(6))
            layoutParams = LinearLayout.LayoutParams(0, px(44), 1f).apply {
                marginEnd = px(4)
            }
            setOnClickListener {
                startActivity(Intent(this@MainActivity, RovingBridgeActivity::class.java))
            }
        }
        companionRow.addView(roveBtn)

        val bridgeBtn = Button(this).apply {
            text = "🖥️ Laptop Guest + Cam"
            textSize = 12.5f
            isAllCaps = false
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#C93D27"))
            background = roundedBg("#FDEEEB", 11, "#C93D27")
            setPadding(px(8), px(6), px(8), px(6))
            layoutParams = LinearLayout.LayoutParams(0, px(44), 1f).apply {
                marginStart = px(4)
            }
            setOnClickListener {
                startActivity(Intent(this@MainActivity, GuestBridgeActivity::class.java))
            }
        }
        companionRow.addView(bridgeBtn)

        val spinArmBtn = Button(this).apply {
            text = "🎥 360 Arm Camera (Free Companion)"
            textSize = 13f
            isAllCaps = false
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = roundedBg("#1F3A52", 11)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                px(44)
            ).apply { topMargin = px(8) }
            setOnClickListener {
                val st = licence.status()
                val ex = if (st.ok) st.payload?.optJSONObject("feat")?.optJSONObject("extras") else null
                val allowStandalone = ex?.optBoolean("spin360", false) == true
                PBLocal.spinContext = PBLocal.SpinCloudContext(standaloneAllowed = allowStandalone)
                startActivity(Intent(this@MainActivity, SpinArmActivity::class.java))
            }
        }
        contentCol.addView(spinArmBtn)

        val spinArmNote = TextView(this).apply {
            text = "Pairs via QR to Laptop 360 Desk · Standalone 360 off unless enabled in Admin"
            textSize = 11f
            setTextColor(Color.parseColor("#6B666C"))
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = px(5) }
        }
        contentCol.addView(spinArmNote)

        val note = TextView(this).apply {
            text = "This tablet's ID: " + licence.machineId()
            textSize = 11f
            setTextColor(Color.parseColor("#9A958F"))
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = px(12) }
        }
        contentCol.addView(note)

        return scroll
    }

    private fun onGateButton() {
        val btn = gateButton ?: return
        when (gateReason) {
            "clock" -> bootWithLicence()
            "checkin" -> {
                btn.isEnabled = false; btn.text = "Checking…"
                licence.checkin(force = true) { result ->
                    if (result == "ok") { bootWithLicence(); return@checkin }
                    btn.isEnabled = true; btn.text = "Retry now"
                    gateMessage?.text = if (result == "revoked") licence.status().message
                        else "Still can’t reach photobooth4u. Check the Wi-Fi and try again."
                }
            }
            else -> {
                val code = gateCode?.text?.toString()?.trim() ?: ""
                val trialActive = isGateTrialActive()
                val trialName = gateTrialName?.text?.toString()?.trim() ?: ""
                if (code.isEmpty()) {
                    gateMessage?.text = "Type your code first."
                    return
                }
                if (trialActive && (trialName.length < 2 || trialName.equals("test", ignoreCase = true) || trialName.equals("trial", ignoreCase = true))) {
                    gateMessage?.text = "Please enter your name so we can start your 5-day free trial."
                    gateTrialName?.requestFocus()
                    return
                }
                gateContactBtn?.visibility = View.GONE
                btn.isEnabled = false; btn.text = if (trialActive) "Starting trial…" else "Activating…"
                licence.activateWithDetails(code, if (trialActive) trialName else "") { r ->
                    if (r.ok) { bootWithLicence(); return@activateWithDetails }
                    btn.isEnabled = true
                    if (r.code == "trial-name-required") {
                        gateForceTrialName = true
                        syncGateTrialUi()
                        gateMessage?.text = r.error ?: "Please enter your name so we can start your 5-day free trial."
                        gateTrialName?.requestFocus()
                        return@activateWithDetails
                    }
                    syncGateTrialUi()
                    if (r.code == "trial-already-used") {
                        val fbUrl = r.contactUrl?.ifBlank { AppLicence.FB_PAGE_URL } ?: AppLicence.FB_PAGE_URL
                        val msgText = r.error ?: "This device has already used its 5-day free trial. Please ask developer Rhoxette or message our Facebook page Photobooth4u: $fbUrl"
                        gateContactUrl = fbUrl
                        gateContactBtn?.visibility = View.VISIBLE
                        gateMessage?.text = msgText
                        showTrialBlockedDialog(msgText, fbUrl)
                        return@activateWithDetails
                    }
                    gateMessage?.text = r.error ?: "Couldn’t activate. Try again."
                }
            }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_CAMERA_PERMISSION) {
            cameraPermPromptInFlight = false
            val camGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
            val micGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            val hadPending = pendingWebPermRequests.isNotEmpty()
            flushPendingWebPermissions(camGranted, micGranted)
            if (camGranted) {
                val newlyGranted = !hadCameraPermission || hadPending
                hadCameraPermission = true
                if (newlyGranted) notifyCameraPermissionReady()
            }
            // Android 9 and lower, storage just allowed: put the photos already on the tablet in the Gallery too.
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && ::pbLocal.isInitialized) {
                Thread { try { pbLocal.copyOldPhotosToGallery() } catch (e: Throwable) { Log.w("MainActivity", "Gallery copy failed", e) } }.start()
            }
        } else if (requestCode == BoothWifi.REQ_PERMISSION) {
            boothWifi?.onPermissionResult(grantResults.isNotEmpty() && grantResults.any { it == PackageManager.PERMISSION_GRANTED })
        } else if (requestCode == Esp32Bridge.REQ_PERMISSION) {
            esp32Bridge?.onPermissionResult(grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED })
        }
    }

    private fun flushPendingWebPermissions(camGranted: Boolean, micGranted: Boolean) {
        val pending = pendingWebPermRequests.toList()
        pendingWebPermRequests.clear()
        for (req in pending) {
            try {
                val allowed = req.resources.filter { res ->
                    when (res) {
                        PermissionRequest.RESOURCE_VIDEO_CAPTURE -> camGranted
                        PermissionRequest.RESOURCE_AUDIO_CAPTURE -> micGranted
                        else -> true
                    }
                }.toTypedArray()
                if (allowed.isNotEmpty()) req.grant(allowed) else req.deny()
            } catch (_: Throwable) { }
        }
    }

    private fun notifyCameraPermissionReady() {
        runOnUiThread {
            if (::webView.isInitialized && !webViewDestroyed) {
                try {
                    webView.evaluateJavascript("try{window.dispatchEvent(new Event('pb-camera-permission'));}catch(e){}", null)
                } catch (_: Throwable) { }
            }
        }
    }

    @Volatile private var activityVisible = false
    private var pendingPauseTask: Runnable? = null
    private var pendingResumeEvent: Runnable? = null
    private var lifecycleEpoch: Long = 0L

    private fun pauseWebViewIfHidden() {
        pendingPauseTask?.let { checkinHandler.removeCallbacks(it) }
        pendingPauseTask = null
        if (!activityVisible && ::webView.isInitialized && !webViewDestroyed) {
            try { webView.onPause() } catch (_: Throwable) { }
        }
    }

    private fun dispatchAppResumeEvent(epoch: Long, delayMs: Long = 450L) {
        pendingResumeEvent?.let { checkinHandler.removeCallbacks(it) }
        val task = Runnable {
            pendingResumeEvent = null
            if (activityVisible && epoch == lifecycleEpoch && ::webView.isInitialized && !webViewDestroyed) {
                try {
                    webView.evaluateJavascript(
                        "try{window.__pbAppLifecycle&&window.__pbAppLifecycle('resume',$epoch);window.dispatchEvent(new Event('pb-app-resume'));}catch(e){}",
                        null
                    )
                } catch (_: Throwable) { }
            }
        }
        pendingResumeEvent = task
        checkinHandler.postDelayed(task, delayMs)
    }

    private fun releaseWebCameraNow(onDone: (() -> Unit)? = null) {
        val epoch = lifecycleEpoch
        if (::webView.isInitialized && !webViewDestroyed) {
            try {
                webView.evaluateJavascript("try{window.__pbAppLifecycle&&window.__pbAppLifecycle('pause',$epoch);window.__pbReleaseCameraNow&&window.__pbReleaseCameraNow($epoch);}catch(e){}") {
                    onDone?.invoke()
                }
                return
            } catch (_: Throwable) { }
        }
        onDone?.invoke()
    }

    private fun destroyWebViewSafely() {
        if (!::webView.isInitialized || webViewDestroyed) return
        webViewDestroyed = true
        offlineLoaded = false
        pendingPauseTask?.let { checkinHandler.removeCallbacks(it) }
        pendingPauseTask = null
        pendingResumeEvent?.let { checkinHandler.removeCallbacks(it) }
        pendingResumeEvent = null
        try {
            webView.evaluateJavascript("try{window.__pbReleaseCameraNow&&window.__pbReleaseCameraNow();}catch(e){}", null)
        } catch (_: Throwable) { }
        try { webView.stopLoading() } catch (_: Throwable) { }
        try { webView.onPause() } catch (_: Throwable) { }
        try {
            // Navigating to about:blank forces Blink Document::Shutdown so Chromium's
            // MediaStreamManager releases Camera2 HAL immediately even if the process stays alive.
            webView.loadUrl("about:blank")
        } catch (_: Throwable) { }
        try { webView.clearHistory() } catch (_: Throwable) { }
        for (iface in listOf(
            "__BTBridge", "__Esp32Bridge", "__InstaxBridge", "__PBPrint", "__PBNet",
            "__PBLocal", "__PBVoice", "__PBWifi", "__PBUpdate", "__PBScreen"
        )) {
            try { webView.removeJavascriptInterface(iface) } catch (_: Throwable) { }
        }
        try { webView.webChromeClient = null } catch (_: Throwable) { }
        try { webView.webViewClient = WebViewClient() } catch (_: Throwable) { }
        try { webView.setOnLongClickListener(null) } catch (_: Throwable) { }
        try { root.removeView(webView) } catch (_: Throwable) { }
        try { webView.removeAllViews() } catch (_: Throwable) { }
        try { webView.destroy() } catch (_: Throwable) { }
    }

    override fun onStart() {
        super.onStart()
        activityVisible = true
        pendingPauseTask?.let { checkinHandler.removeCallbacks(it) }
        pendingPauseTask = null
        if (::webView.isInitialized && !webViewDestroyed) {
            try { webView.onResume() } catch (_: Throwable) { }
        }
    }

    override fun onResume() {
        super.onResume()
        val epoch = ++lifecycleEpoch
        activityVisible = true
        pendingPauseTask?.let { checkinHandler.removeCallbacks(it) }
        pendingPauseTask = null
        pendingResumeEvent?.let { checkinHandler.removeCallbacks(it) }
        pendingResumeEvent = null
        hideSystemBars()
        if (::webView.isInitialized && !webViewDestroyed) {
            try { webView.onResume() } catch (_: Throwable) { }
            try {
                webView.evaluateJavascript("try{window.__pbAppLifecycle&&window.__pbAppLifecycle('resume',$epoch);}catch(e){}", null)
            } catch (_: Throwable) { }
        }
        updater.onResume()      // back from "Install unknown apps": carry on with the update
        // Back from the Gallery: photos the operator deleted there go from the app too (so the QR gallery matches and the app stays small).
        if (::pbLocal.isInitialized) {
            Thread { try { pbLocal.syncGalleryDeletes(true) } catch (_: Throwable) { } }.apply { isDaemon = true }.start()
        }
        if (isAutoUpdatePopupEnabled()) {
            checkForAppUpdate()
        }
        val camNow = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (camNow) {
            val micNow = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            val hadPending = pendingWebPermRequests.isNotEmpty()
            if (hadPending) flushPendingWebPermissions(true, micNow)
            if (!hadCameraPermission || hadPending) {
                hadCameraPermission = true
                notifyCameraPermissionReady()
            }
        }
        // Always notify the booth page on resume (both offline and online live-URL mode, isolated from network callbacks)
        // so built-in camera and ESP32 Cash Acceptor recover cleanly after exiting Bridge or returning from background.
        if (::webView.isInitialized && !webViewDestroyed) {
            dispatchAppResumeEvent(epoch, 450L)
        }
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) {
            activityVisible = false
            lifecycleEpoch++
            pendingResumeEvent?.let { checkinHandler.removeCallbacks(it) }
            pendingResumeEvent = null
            pendingPauseTask?.let { checkinHandler.removeCallbacks(it) }
            val fallback = Runnable { pauseWebViewIfHidden() }
            pendingPauseTask = fallback
            checkinHandler.postDelayed(fallback, 150L)
            // Let JS finish track.stop() before WebView suspends Blink timers/media.
            releaseWebCameraNow { pauseWebViewIfHidden() }
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            hideSystemBars()
            if (activityVisible && ::webView.isInitialized && !webViewDestroyed) {
                val epoch = lifecycleEpoch
                try {
                    webView.evaluateJavascript("try{window.__pbAppLifecycle&&window.__pbAppLifecycle('focus',$epoch);}catch(e){}", null)
                } catch (_: Throwable) { }
            }
        }
    }

    private fun isLowMemTablet(): Boolean = try {
        val am = getSystemService(android.content.Context.ACTIVITY_SERVICE) as android.app.ActivityManager
        val mi = android.app.ActivityManager.MemoryInfo()
        am.getMemoryInfo(mi)
        am.isLowRamDevice || (mi.totalMem in 1L..3_758_096_384L)
    } catch (_: Throwable) { false }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
            runOnUiThread {
                if (::webView.isInitialized && !webViewDestroyed && !isFinishing && !isDestroyed) {
                    try { webView.clearCache(false) } catch (_: Throwable) { }
                    if (offlineLoaded) {
                        try {
                            webView.evaluateJavascript("try{window.dispatchEvent(new Event('pb-memory-pressure'));}catch(e){}", null)
                        } catch (_: Throwable) { }
                    }
                }
            }
        }
    }

    override fun onDestroy() {
        val pending = pendingWebPermRequests.toList()
        pendingWebPermRequests.clear()
        for (req in pending) {
            try { req.deny() } catch (_: Throwable) { }
        }
        try {
            netCallback?.let { cb ->
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                cm?.unregisterNetworkCallback(cb)
            }
            netCallback = null
        } catch (_: Exception) { }
        esp32Bridge?.shutdown()
        btBridge.shutdown()          // keeps the chosen printer (disconnect() would forget it)
        netPrintBridge?.shutdown()
        destroyWebViewSafely()
        voiceBridge?.shutdown()
        shareServer?.stop()
        boothWifi?.shutdown()
        cameraHelper?.stop()
        checkinHandler.removeCallbacksAndMessages(null)
        updateHandler.removeCallbacksAndMessages(null)
        updater.cancel()
        super.onDestroy()
    }

    private fun hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.hide(WindowInsetsCompat.Type.systemBars())
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val s: WebSettings = webView.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = true
        s.mediaPlaybackRequiresUserGesture = false
        s.allowFileAccess = true
        s.allowContentAccess = true
        s.useWideViewPort = true
        s.loadWithOverviewMode = true
        s.displayZoomControls = false
        s.cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK
        // Lets the booth page know it runs inside the tablet app (it then uses the app's USB camera control)
        // The version and tablet name let Admin show which tablet and app version signed in through the website.
        val uaVer = try { packageManager.getPackageInfo(packageName, 0).versionName ?: "" } catch (e: Exception) { "" }
        s.userAgentString = s.userAgentString + " PB4uAndroid" + (if (uaVer.isNotBlank()) "/$uaVer" else "") + " (" + tabletDisplayName(this) + ")"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            // The 360 capture screen sends its clip to the booth laptop over the booth Wi-Fi (plain http://<laptop>:47777),
            // which a page loaded over https could not do in the stricter mode. The app only ever loads the booth's own pages.
            s.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            s.safeBrowsingEnabled = false
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        }
        @Suppress("DEPRECATION")
        s.setRenderPriority(WebSettings.RenderPriority.HIGH)

        webView.isVerticalScrollBarEnabled = false
        webView.isHorizontalScrollBarEnabled = false

        // ChromeClient for camera / microphone permissions & file chooser
        webView.webChromeClient = object : WebChromeClient() {
            // Page errors go to Logcat
            override fun onConsoleMessage(m: ConsoleMessage?): Boolean {
                if (m != null && m.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    Log.e("PBBooth", "${m.message()} (${m.sourceId()}:${m.lineNumber()})")
                }
                return true
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                // Automatically grant camera and microphone access to the booth once Android runtime permission is ready
                activityGrantPermissions(request)
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                runOnUiThread {
                    pendingWebPermRequests.remove(request)
                }
            }

            override fun onShowFileChooser(
                mWebView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback

                val rawAccept = fileChooserParams?.acceptTypes
                    ?.flatMap { it.split(",") }
                    ?.map { it.trim().lowercase() }
                    ?.filter { it.isNotEmpty() }
                    ?: emptyList()
                var hasUnmappedExt = false
                val mapped = mutableListOf<String>()
                for (entry in rawAccept) {
                    when {
                        entry == "*/*" -> {
                            mapped.clear()
                            mapped.add("*/*")
                            break
                        }
                        entry.contains("/") -> mapped.add(entry)
                        entry.startsWith(".") -> {
                            val ext = entry.removePrefix(".")
                            val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
                            if (!mime.isNullOrBlank()) mapped.add(mime) else hasUnmappedExt = true
                        }
                    }
                }
                val wildcards = mapped.filter { it.endsWith("/*") }.map { it.substringBefore("/") }.toSet()
                val mimeTypes = mapped.distinct().filter { m ->
                    m == "*/*" || m.endsWith("/*") || !wildcards.contains(m.substringBefore("/"))
                }
                val allowMultiple = fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                val useAny = mimeTypes.isEmpty() || mimeTypes.contains("*/*") ||
                    mimeTypes.contains("application/json") || (hasUnmappedExt && wildcards.isEmpty())

                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    when {
                        useAny -> type = "*/*"
                        mimeTypes.size == 1 -> type = mimeTypes[0]
                        else -> {
                            type = "*/*"
                            putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
                        }
                    }
                    if (allowMultiple) {
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    }
                }
                try {
                    startActivityForResult(intent, 3001)
                } catch (e: Exception) {
                    try {
                        val fallback = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            type = "*/*"
                        }
                        startActivityForResult(fallback, 3001)
                    } catch (e2: Exception) {
                        fileUploadCallback = null
                        return false
                    }
                }
                return true
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val host = uri.host ?: ""
                val port = uri.port
                val path = uri.path ?: ""

                // Keep booth live web and sub-paths in WebView
                if (host.contains("photobooth4u.netlify.app")) {
                    return false
                }

                // If targeting local share server (e.g. operator tapping 'Open gallery'), keep it in
                // the WebView and route via loopback (127.0.0.1) to avoid Wi-Fi router isolation/NAT hangs.
                val isSharePath = path.startsWith("/e/") || path.startsWith("/o/") ||
                                  path.startsWith("/station") || path.startsWith("/wall")
                val isSharePort = (::pbLocal.isInitialized && pbLocal.sharePort > 0 && port == pbLocal.sharePort) ||
                                  (port in LocalShareServer.PORTS)
                val isShareHost = host.isEmpty() || host == "127.0.0.1" || host == "localhost" ||
                                  (::pbLocal.isInitialized && pbLocal.isOwnAddress(host))

                if (isSharePath && (isSharePort || isShareHost)) {
                    val localPort = if (::pbLocal.isInitialized && pbLocal.sharePort > 0) pbLocal.sharePort else (if (port > 0) port else 47777)
                    val q = uri.query
                    val localUrl = "http://127.0.0.1:$localPort$path" + (if (!q.isNullOrEmpty()) "?$q" else "")
                    view?.loadUrl(localUrl)
                    return true
                }

                if ((host == "127.0.0.1" || host == "localhost") && (path == "/" || path == "/booth" || path.isEmpty())) {
                    bootWithLicence()
                    return true
                }

                if (host.contains("localhost") || host.contains("127.0.0.1")) {
                    return false
                }

                return try {
                    val intent = Intent(Intent.ACTION_VIEW, uri)
                    startActivity(intent)
                    true
                } catch (e: Exception) {
                    false
                }
            }

            // If the live web page fails for ANY reason (offline, DNS error, timeout,
            // a generic error code), fall back to the bundled booth.html so the kiosk
            // keeps working at the venue without internet. There's no legitimate reason
            // for the main frame to fail here other than "can't reach the live site", and
            // Android's own ERR_INTERNET_DISCONNECTED often comes back as a generic/unknown
            // error code rather than one of the specific ones, so this no longer filters by code.
            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true && !offlineLoaded) {
                    loadOfflineBooth()
                }
            }

            @Suppress("DEPRECATION")
            override fun onReceivedError(view: WebView?, errorCode: Int, description: String?, failingUrl: String?) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M && !offlineLoaded) {
                    loadOfflineBooth()
                }
            }

            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                return interceptOfflineRequest(request) ?: super.shouldInterceptRequest(view, request)
            }

            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                val crashed = detail?.didCrash() ?: false
                Log.e("PBMainActivity", "WebView render process gone (didCrash: $crashed) — recreating kiosk cleanly")
                offlineLoaded = false
                // A WebView whose renderer died cannot load pages again; destroy it and recreate the Activity
                // so a fresh WebView boots back into the saved event and sticky camera automatically.
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    webViewDestroyed = true
                    try {
                        root.removeView(webView)
                        webView.destroy()
                    } catch (_: Throwable) { }
                    val now = System.currentTimeMillis()
                    if (now - lastRenderCrashAt < 30_000L) {
                        rapidRenderCrashes++
                    } else {
                        rapidRenderCrashes = 1
                    }
                    lastRenderCrashAt = now
                    val delayMs = if (rapidRenderCrashes <= 1) 250L else if (rapidRenderCrashes <= 3) 2000L else 6000L
                    checkinHandler.postDelayed({
                        if (!isFinishing && !isDestroyed) {
                            try { recreate() } catch (_: Throwable) { }
                        }
                    }, delayMs)
                }
                return true
            }
        }

        // Secret operator gesture: long press to change booth URL / kiosk settings.
        // Not while the booth is locked: a guest could otherwise leave the app or change its settings. Unlock with the PIN first.
        webView.setOnLongClickListener {
            if (!boothLocked) showLongPressMenu()
            true
        }
    }

    // ── Offline kiosk fallback ──────────────────────────────────────────────────
    // Reads booth.html from assets, injects the Android __PB config block so the
    // booth knows it is running in kiosk mode and can use BTBridge, then loads
    // it via loadDataWithBaseURL so localStorage / IndexedDB still work at the
    // photobooth4u.netlify.app origin (which is where the user would have unlocked).
    // Escapes a string for a single-quoted JS literal inside the injected config below.
    private fun jsStr(v: String): String = "'" + v.replace("\\", "\\\\").replace("'", "\\'") + "'"

    private fun loadOfflineBooth() {
        offlineLoaded = true
        boothOnline = wantsBoothOnline()
        runOnUiThread {
            try {
                val raw = assets.open(ASSET_BOOTH).bufferedReader().use { it.readText() }

                // This tablet's real entitlements, from its activated rental code's "offline
                // app" add-on (see AppLicence / bootWithLicence) — not hard-coded, so a code
                // without GIF mode, retakes, vouchers, etc. doesn't get them here either, and
                // the booth actually stops once the code's own exp date passes.
                val feat = activeFeat
                val print = feat?.optJSONObject("print")
                val printEnabled = print?.optBoolean("enabled", true) ?: true
                val printSizesArr = print?.optJSONArray("sizes")
                val printSizesJs = if (printSizesArr != null) {
                    (0 until printSizesArr.length()).joinToString(",") { jsStr(printSizesArr.optString(it)) }
                } else "'receipt80','receipt58','4x6','2x6'"
                val gifOpt = feat?.optBoolean("gifOpt", true) ?: true
                val retakeOpt = feat?.optBoolean("retakeOpt", true) ?: true
                val lockOpt = feat?.optBoolean("lockOpt", true) ?: true
                val typesOpt = feat?.optBoolean("typesOpt", false) ?: false
                val arrangePrintOpt = feat?.optBoolean("arrangePrintOpt", false) ?: false
                val debugOpt = feat?.optBoolean("debugOpt", false) ?: false     // Admin turns this on per code; off for everyone else
                val payOpt = feat?.optBoolean("vouchers", false) ?: false
                val traditional = feat?.optBoolean("traditional", true) ?: true
                val orientationOpt = feat?.optString("orientation", "either") ?: "either"
                // Classic extras default on; spin360 defaults OFF unless explicitly enabled in Admin
                val exObj = feat?.optJSONObject("extras")
                val extrasJs = listOf("vintage", "roving", "flipbook", "video", "spin360").joinToString(",") {
                    val def = (it != "spin360")
                    it + ":" + (exObj?.optBoolean(it, def) ?: def)
                }
                // null means a lifetime code (desktop's own "never expires" sentinel, matching netlify/lib/core.mjs LIFETIME_EXP)
                val expMs = activeExp ?: 253402300799000L

                // Inject Android kiosk config so booth.html turns on exactly what this code pays for.
                val pbConfig = buildString {
                    append("<script>")
                    // window.__PB lets the booth enable GIF, retake, lock, pay, printing features
                    append("window.__PB=window.__PB||{};")
                    append("window.__PB.desktop={v:").append(jsStr(licence.appVersion())).append(",os:'android',appMode:").append(jsStr(licensedBoothMode())).append(",online:").append(boothOnline).append("};")
                    append("window.__PB.appAuth={licence:").append(jsStr(licence.currentLicenceString() ?: "")).append(",mid:").append(jsStr(licence.machineId())).append("};")
                    // Tells the booth that photos are saved by this app and shared over the booth Wi-Fi
                    append("window.__PB.android=true;")
                    // Low-memory tablet (3.5 GB or less, or Android says so): the booth does one heavy job at a time and draws lighter
                    // on-screen previews. Output sizes and quality do not change.
                    append("window.__PB.lowRam=").append(isLowMemTablet()).append(";")
                    // Offline mode: the booth hides QR payment (it needs the internet); vouchers and GIFs still work
                    append("window.__PB.offline=true;")
                    // Mark it as a rental-style session so all features are visible
                    append("window.__PB.type='rental';")
                    append("window.__PB.gifOpt=").append(gifOpt).append(";")
                    append("window.__PB.extras={").append(extrasJs).append("};")
                    append("window.__PB.retakeOpt=").append(retakeOpt).append(";")
                    append("window.__PB.lockOpt=").append(lockOpt).append(";")
                    append("window.__PB.typesOpt=").append(typesOpt).append(";")
                    append("window.__PB.arrangePrintOpt=").append(arrangePrintOpt).append(";")
                    append("window.__PB.debugOpt=").append(debugOpt).append(";")
                    append("window.__PB.payOpt=").append(payOpt).append(";")
                    append("window.__PB.traditional=").append(traditional).append(";")
                    append("window.__PB.orientation=").append(jsStr(orientationOpt)).append(";")
                    // Folder key/prefix for offline vouchers (required for offlineOnly codes)
                    // org.json's optString turns a JSON null into the text "null": use isNull so a missing folder stays empty
                    val folderKey = if (feat == null || feat.isNull("folderKey")) "" else feat.optString("folderKey", "").trim()
                    val folderPrefix = if (feat == null || feat.isNull("folderPrefix")) "" else feat.optString("folderPrefix", "").trim()
                    append("window.__PB.folderKey=").append(jsStr(folderKey)).append(";")
                    append("window.__PB.folderPrefix=").append(jsStr(folderPrefix)).append(";")
                    append("window.__PB.lockFolder=false;")   // local storage on tablet: operator can always name or change the event folder
                    // Same flags the online booth gets, so Setup, paper sizes and file names behave the same offline as online
                    append("window.__PB.lifetime=").append(activeLifetime).append(";")
                    append("window.__PB.deviceNo=").append(feat?.optInt("deviceNo", 1) ?: 1).append(";")
                    append("window.__PB.multiDevice=").append(feat?.optBoolean("multiDevice", false) ?: false).append(";")
                    // The free trial licence carries its own watermark switch (Admin → Trial); 5-day self-serve trials have no watermark
                    val isSelfTrial = (feat?.optBoolean("selfTrial", false) == true) && !activeLifetime
                    val trialContactUrl = feat?.optString("trialContactUrl", AppLicence.FB_PAGE_URL).orEmpty().ifBlank { AppLicence.FB_PAGE_URL }
                    append("window.__PB.selfTrial=").append(isSelfTrial).append(";")
                    if (isSelfTrial) {
                        append("window.__PB.trialExp=").append(expMs).append(";")
                        append("window.__PB.trialName=").append(jsStr(activeRenter)).append(";")
                        append("window.__PB.trialContactUrl=").append(jsStr(trialContactUrl)).append(";")
                    }
                    append("window.__PB.watermark=").append(feat != null && feat.optBoolean("trial", false) && feat.optBoolean("watermark", true)).append(";")
                    append("window.__PB.exp=").append(expMs).append(";")   // this rental code's own expiry, not a fixed local grant
                    append("window.__PB.print={enabled:").append(printEnabled).append(",sizes:[").append(printSizesJs).append("]};")
                    // In offline kiosk mode, let navigator.onLine reflect real network connectivity via __PBLocal
                    append("try{Object.defineProperty(Navigator.prototype,'onLine',{get:function(){return (window.__PBLocal && typeof window.__PBLocal.isOnline === 'function') ? window.__PBLocal.isOnline() : true;},configurable:true});}catch(e){}")
                    append("</script>")
                }

                // Inject the config just before </head>
                val html = if (raw.contains("</head>", ignoreCase = true)) {
                    // First </head> only: booth.html has another one inside a JS string further down
                    raw.replaceFirst("</head>", "$pbConfig\n</head>", ignoreCase = true)
                } else {
                    pbConfig + raw
                }

                webView.loadDataWithBaseURL(
                    BASE_URL,     // origin — localStorage keys match the live booth
                    html,
                    "text/html",
                    "UTF-8",
                    null
                )
            } catch (e: Exception) {
                Toast.makeText(this, "Could not load offline booth: ${e.message}", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun interceptOfflineRequest(request: WebResourceRequest?): WebResourceResponse? {
        if (!offlineLoaded) return null
        val url = request?.url ?: return null
        val host = (url.host ?: "").lowercase()
        val path = url.path ?: ""
        if (host.contains("fonts.googleapis.com") || host.contains("fonts.gstatic.com")) {
            return webResponse("text/css", ByteArray(0))
        }
        val isPbHost = host.isEmpty() || host == "photobooth4u.netlify.app" || host.endsWith(".photobooth4u.netlify.app")
        if ((isPbHost && path.startsWith("/api/")) || host.contains("catbox.moe") || host.contains("qrserver.com") ||
            host.contains("script.google.com") || host.contains("drive.google.com")
        ) {
            // When internet is available, allow /api/setup (for syncing setup, profiles, themes and assets),
            // /api/camdiag, /api/printerdiag, /api/diagmail, /api/ipaddiag and /api/updates. Vouchers (/api/pay) and print counts (/api/prints) stay separate per device.
            if (isNetworkAvailable() && (path.startsWith("/api/setup") || path.startsWith("/api/camdiag") || path.startsWith("/api/printerdiag") || path.startsWith("/api/diagmail") || path.startsWith("/api/ipaddiag") || path.startsWith("/api/updates") || path.startsWith("/api/ticket") || path.startsWith("/api/gdrive") || path.startsWith("/api/station-mail"))) {
                return null
            }
            // Online Mode (self-trials): the Drive relay, the guest pages and the event gallery too. Payments and print counts stay on the tablet.
            if (boothOnline && isNetworkAvailable() && (host.contains("script.google.com") || host.contains("drive.google.com") ||
                (isPbHost && (path.startsWith("/api/events") || path.startsWith("/api/guestview") || path.startsWith("/api/printreq") || path.startsWith("/api/gallery"))))) {
                return null
            }
            return webResponse(
                "application/json",
                """{"ok":false,"error":"offline"}""".toByteArray(Charsets.UTF_8),
                503,
                "Offline"
            )
        }
        return null
    }

    private fun webResponse(
        mime: String,
        body: ByteArray,
        status: Int = 200,
        reason: String = "OK"
    ): WebResourceResponse {
        return WebResourceResponse(
            mime,
            "utf-8",
            status,
            reason,
            mapOf("Access-Control-Allow-Origin" to "*"),
            ByteArrayInputStream(body)
        )
    }

    private fun activityGrantPermissions(request: PermissionRequest) {
        runOnUiThread {
            val wantsVideo = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
            val hasCam = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
            if (wantsVideo && !hasCam) {
                // Hold the WebView grant until Android's runtime CAMERA permission dialog finishes.
                // Granting early on Huawei / HarmonyOS WebViews produces a black/dead stream ("not sending a picture").
                pendingWebPermRequests.add(request)
                if (!cameraPermPromptInFlight) {
                    checkAndRequestPermissions()
                }
                return@runOnUiThread
            }
            try {
                request.grant(request.resources)
            } catch (_: Throwable) { }
        }
    }

    private fun checkAndRequestPermissions() {
        // RECORD_AUDIO too: declared in the manifest is not enough on Android 6+. Without it the page's microphone request fails
        // silently and a video guestbook message is recorded with no sound.
        val permissions = mutableListOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            permissions.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            permissions.add(Manifest.permission.BLUETOOTH_CONNECT)
            permissions.add(Manifest.permission.BLUETOOTH_SCAN)
        } else {
            permissions.add(Manifest.permission.BLUETOOTH)
            permissions.add(Manifest.permission.BLUETOOTH_ADMIN)
            permissions.add(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        // Android 9 and lower: the Gallery / Files copy of each photo needs this (PBLocal.legacyCopy). Newer Android never asks.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            permissions.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        }

        val needed = permissions.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }

        if (needed.isNotEmpty()) {
            cameraPermPromptInFlight = true
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), REQ_CAMERA_PERMISSION)
        }
    }

    // A real connectivity check, not just a saved preference — the operator may have set
    // a live URL while testing and then taken the tablet to a venue with no Wi-Fi.
    // Do not require NET_CAPABILITY_VALIDATED: hotspots and venue routers often lag or fail
    // Android's gstatic validation probe even when photobooth4u.netlify.app is reachable.
    private fun isNetworkAvailable(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun getSavedUrl(): String {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(PREF_URL, DEFAULT_URL) ?: DEFAULT_URL
    }

    private fun useLiveUrl(): Boolean {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getBoolean(PREF_LIVE, false)
    }

    private fun setUseLiveUrl(live: Boolean) {
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().putBoolean(PREF_LIVE, live).apply()
    }

    private fun saveUrl(url: String) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putString(PREF_URL, url).apply()
    }

    private val PREF_AUTO_BOOT = "pref_auto_boot"

    // Online Mode (Google Drive uploads) is only for an active 5-day self-trial whose code allows it. Everyone else stays Offline.
    private val PREF_BOOTH_ONLINE = "pref_booth_online"
    @Volatile private var boothOnline = false      // the booth page that is open now runs in Online Mode
    private fun licensedBoothMode(): String {
        val feat = activeFeat ?: return "offline"
        if (activeLifetime || !feat.optBoolean("selfTrial", false)) return "offline"
        val m = feat.optString("appMode", "offline")
        return if (m == "both" || m == "online") m else "offline"
    }
    private fun wantsBoothOnline(): Boolean =
        licensedBoothMode() != "offline" && getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getBoolean(PREF_BOOTH_ONLINE, false)

    private fun isAutoBootEnabled(): Boolean {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getBoolean(PREF_AUTO_BOOT, true)
    }

    private fun setAutoBootEnabled(enabled: Boolean) {
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().putBoolean(PREF_AUTO_BOOT, enabled).apply()
        Toast.makeText(this, "Auto-open on startup: ${if (enabled) "ENABLED" else "DISABLED"}", Toast.LENGTH_SHORT).show()
    }

    private fun isCurrentDefaultHome(): Boolean {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val resolveInfo = packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
        return resolveInfo?.activityInfo?.packageName == packageName
    }

    private fun hasOverlayPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(this)
        } else {
            true
        }
    }

    private fun openHomeAppPicker() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val roleManager = getSystemService(Context.ROLE_SERVICE) as? android.app.role.RoleManager
                if (roleManager?.isRoleAvailable(android.app.role.RoleManager.ROLE_HOME) == true &&
                    !roleManager.isRoleHeld(android.app.role.RoleManager.ROLE_HOME)) {
                    val intent = roleManager.createRequestRoleIntent(android.app.role.RoleManager.ROLE_HOME)
                    startActivity(intent)
                    return
                }
            }
            val intent = Intent(android.provider.Settings.ACTION_HOME_SETTINGS)
            startActivity(intent)
        } catch (e: Exception) {
            openTabletSettings()
        }
    }

    private fun requestOverlayPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            AlertDialog.Builder(this)
                .setTitle("Allow Auto-Open on Startup")
                .setMessage("To allow photobooth4u to launch automatically when the tablet turns on without replacing your home screen, Android requires the \"Appear on top\" (Draw over other apps) permission.\n\nTurn on \"Allow permission\" on the next screen.")
                .setPositiveButton("Open Settings") { _, _ ->
                    try {
                        startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
                    } catch (e: Exception) {
                        openTabletSettings()
                    }
                }
                .setNegativeButton("Cancel") { _, _ ->
                    showOperatorMenu()
                }
                .show()
        }
    }

    // Long press: the full operator menu in Setup, only Online / Offline in the Photo Session (guests are at the screen there).
    // The page says which of the two is open. No answer in time (the page is busy or stuck) counts as Photo Session.
    private var longPressMenuWait: Runnable? = null
    private fun showLongPressMenu() {
        if (longPressMenuWait != null) return
        fun open(inSession: Boolean) {
            val wait = longPressMenuWait ?: return
            checkinHandler.removeCallbacks(wait)
            longPressMenuWait = null
            if (isFinishing || isDestroyed || boothLocked) return
            if (inSession) showUrlConfigDialog(onlineOfflineOnly = true) else showOperatorMenu()
        }
        val wait = Runnable { open(true) }
        longPressMenuWait = wait
        checkinHandler.postDelayed(wait, 1500L)
        webView.evaluateJavascript("(function(){try{return document.body.classList.contains('in-session')}catch(e){return false}})()") { answer ->
            if (longPressMenuWait === wait) open(answer == "true")
        }
    }

    private fun showOperatorMenu() {
        val isHome = isCurrentDefaultHome()
        val hasOverlay = hasOverlayPermission()
        val autoBootPref = isAutoBootEnabled()

        val autoBootStatus = when {
            !autoBootPref -> "OFF"
            isHome || hasOverlay -> "ON (Ready)"
            else -> "ON (Requires Permission - tap to fix)"
        }

        val kioskStatus = if (isHome) "ACTIVE (Default Home App)" else "NOT SET (Tap to set as Home App)"

        val items = arrayOf(
            "🖥️ Laptop Guest + Camera Bridge",
            "🌐 Booth Mode & URL (Online / Offline)",
            "🚀 Auto-Open on Boot: $autoBootStatus",
            "🔒 Kiosk Home App: $kioskStatus",
            "⚙️ Open Tablet Settings"
        )

        AlertDialog.Builder(this)
            .setTitle("Operator Menu")
            .setItems(items) { _, which ->
                when (which) {
                    0 -> startActivity(Intent(this@MainActivity, GuestBridgeActivity::class.java))
                    1 -> showUrlConfigDialog()
                    2 -> {
                        val next = !autoBootPref
                        setAutoBootEnabled(next)
                        if (next && !hasOverlay && !isHome) {
                            requestOverlayPermission()
                        } else {
                            showOperatorMenu()
                        }
                    }
                    3 -> {
                        AlertDialog.Builder(this)
                            .setTitle("Set as Kiosk Home App")
                            .setMessage("Setting photobooth4u as the tablet's Default Home app ensures that whenever the tablet powers on or unlocks, it boots straight into the booth and guests cannot exit.\n\nOn the next screen, tap \"Home app\" and choose photobooth4u.")
                            .setPositiveButton("Open Settings") { _, _ ->
                                openHomeAppPicker()
                            }
                            .setNegativeButton("Cancel") { _, _ ->
                                showOperatorMenu()
                            }
                            .show()
                    }
                    4 -> openTabletSettings()
                }
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun showUrlConfigDialog(onlineOfflineOnly: Boolean = false) {
        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(px(20), px(8), px(20), px(4))
        }
        val input = EditText(this)
        input.setText(getSavedUrl())
        input.setSelection(input.text.length)
        wrap.addView(input)

        val dlg = AlertDialog.Builder(this)
            .setTitle(if (onlineOfflineOnly) "Online or Offline" else "Booth Configuration")
            .setMessage("Choose how this tablet runs.\n\nOffline: works with no internet (no QR payment; photos, GIFs and vouchers still work).\n\nOnline: opens the live website${if (onlineOfflineOnly) "" else " below"} (QR payment available, needs internet).")
            .apply { if (!onlineOfflineOnly) setView(wrap) }   // the address box and the laptop bridge button are for Setup
            .setPositiveButton("Online (live site)") { _, _ ->
                val newUrl = input.text.toString().trim()
                if (newUrl.isNotBlank()) {
                    saveUrl(newUrl)
                    setUseLiveUrl(true)
                    offlineLoaded = false
                    webView.loadUrl(newUrl)
                    Toast.makeText(this, "Loading $newUrl", Toast.LENGTH_SHORT).show()
                }
            }
            .setNeutralButton("Offline") { _, _ ->
                setUseLiveUrl(false)
                offlineLoaded = false
                bootWithLicence()
                Toast.makeText(this, "Loaded offline booth from device", Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton("Cancel", null)
            .create()

        val bridgeBtn = Button(this).apply {
            text = "🖥️ Open Laptop Guest + Camera Bridge"
            textSize = 13f
            setOnClickListener {
                dlg.dismiss()
                startActivity(Intent(this@MainActivity, GuestBridgeActivity::class.java))
            }
        }
        wrap.addView(bridgeBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            topMargin = px(10)
        })
        dlg.show()
    }

    private fun showExitConfirmation() {
        AlertDialog.Builder(this)
            .setTitle("Exit Photo Booth?")
            .setMessage("Are you sure you want to exit the kiosk application?")
            .setPositiveButton("Exit") { _, _ ->
                releaseWebCameraNow()
                PrintHelperService.stop(this)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    finishAndRemoveTask()
                } else {
                    finish()
                }
            }
            .setNeutralButton("Tablet Settings") { _, _ ->
                openTabletSettings()
            }
            .setNegativeButton("Stay", null)
            .show()
    }

    private fun openTabletSettings() {
        try {
            startActivity(Intent(android.provider.Settings.ACTION_SETTINGS))
        } catch (e: Exception) {
            Toast.makeText(this, "Could not open settings", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent?.action == UsbManager.ACTION_USB_DEVICE_ATTACHED) {
            val dev: UsbDevice? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
            }
            Log.i("PBMainActivity", "USB device attached: ${dev?.productName ?: dev?.deviceName}")
            // Android opens this screen for a plugged-in printer or camera, and that closes the roving screen above it
            // (singleTask). The photographer was in roving, so go back there: it finds the printer or camera by itself.
            if (RovingBridgeActivity.openScreen?.get() != null) {
                try { startActivity(Intent(this, RovingBridgeActivity::class.java)) } catch (e: Exception) { Log.w("PBMainActivity", "back to roving", e) }
            }
            if (::webView.isInitialized && !webViewDestroyed) {
                try {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('pb-usb-attached', { detail: { name: '${(dev?.productName ?: dev?.deviceName ?: "").replace("'", "\\'")}' } }));",
                        null
                    )
                } catch (_: Throwable) { }
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == 3001) {
            val results = if (resultCode == RESULT_OK && data != null) {
                val clip = data.clipData
                if (clip != null) {
                    Array(clip.itemCount) { clip.getItemAt(it).uri }
                } else {
                    data.data?.let { arrayOf(it) }
                }
            } else null
            fileUploadCallback?.onReceiveValue(results)
            fileUploadCallback = null
        }
    }
}
