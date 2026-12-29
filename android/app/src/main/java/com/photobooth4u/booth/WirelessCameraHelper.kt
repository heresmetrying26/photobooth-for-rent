package com.photobooth4u.booth

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Environment
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Collections
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * WirelessCameraHelper — Cable-free camera engine for Roving Photoman (Android).
 *
 * Runs alongside [UsbCameraHelper] so photographers can shoot 100% wirelessly with ANY
 * Wi-Fi-enabled camera from our compatibility list:
 *   1. PTP/IP (ISO 15740, TCP :15740):
 *        - Canon EOS M (M50, M50 II, M200), EOS R (R50, R100, R10, R8, R7, R6/II/III, R5/II, RP),
 *          EOS DSLR (200D/II, 750D-850D, 70D/77D/80D/90D, 6D/II, 5D IV)
 *        - Nikon Z (Z5/II, Z6/II/III, Z7/II, Z8, Z9, Z30, Z50/II, Zf, Zfc) & Wi-Fi DSLRs
 *        - Sony Alpha Wi-Fi PC Remote (A7 IV/V, A7C II, A7CR, A7R V, A6700, ZV-E10 II, ZV-E1, FX3/30, A9/A1)
 *        - Fujifilm X & GFX Wi-Fi (X-T3/T4/T5, X-S10/S20, X-H2/H2S, X-M5, GFX) & generic PTP/IP
 *   2. Canon CCAPI (HTTP/JSON :8080): Canon R-series / M50 II / M200 / 90D / 200D II / RP
 *   3. Sony Camera Remote HTTP API (JSON-RPC :8080 / :10000): A6000-A6600, A7 III, ZV-E10, RX0 II
 *   4. GoPro Wi-Fi HTTP API (10.5.5.9:8080)
 *   5. Embedded Passive FTP Auto-Receive Server (TCP :2121):
 *        Instant physical-shutter auto-push from Canon R, Sony Alpha, Nikon Z, and Fujifilm cameras
 *   6. Optional DCIM / Camera-Connect Folder Watch fallback (Canon Camera Connect, Sony Creators' App,
 *        Nikon SnapBridge, Fujifilm XApp)
 */
class WirelessCameraHelper(private val ctx: Context) {

    companion object {
        private const val TAG = "PBWirelessCam"
        const val PTPIP_PORT = 15740
        const val CCAPI_PORT = 8080
        const val FTP_DEFAULT_PORT = 2121
        const val MAX_JPEG_BYTES = 45 * 1024 * 1024

        // PTP/IP Packet Types (ISO 15740)
        private const val PKT_INIT_CMD_REQ = 0x0001
        private const val PKT_INIT_CMD_ACK = 0x0002
        private const val PKT_INIT_EVT_REQ = 0x0003
        private const val PKT_INIT_EVT_ACK = 0x0004
        private const val PKT_INIT_FAIL = 0x0005
        private const val PKT_CMD_REQ = 0x0006
        private const val PKT_CMD_RESP = 0x0007
        private const val PKT_EVENT = 0x0008
        private const val PKT_START_DATA = 0x0009
        private const val PKT_DATA = 0x000A
        private const val PKT_CANCEL = 0x000B
        private const val PKT_END_DATA = 0x000C
        private const val PKT_PROBE_REQ = 0x000D
        private const val PKT_PROBE_RESP = 0x000E

        private const val PTP_OK = 0x2001
        private const val PTP_SESSION_ALREADY_OPEN = 0x201E
        private const val PTP_BUSY = 0x2019
        private const val CANON_NOTREADY = 0xA102

        private val SONY_LV_HANDLE = 0xFFFFC002L.toInt()
        private val SONY_PHOTO_HANDLE = 0xFFFFC001L.toInt()
    }

    enum class Protocol {
        PTPIP, CCAPI, SONY_HTTP, GOPRO, FTP, FOLDER_WATCH
    }

    data class DiscoveredCamera(
        val ip: String,
        val port: Int,
        val protocol: Protocol,
        val name: String,
        val brand: String = "",
        val endpointUrl: String = ""
    ) {
        val id: String get() = "${protocol.name}:$ip:$port"
        fun label(): String = when (protocol) {
            Protocol.PTPIP -> "$name ($ip · PTP/IP Wi-Fi)"
            Protocol.CCAPI -> "$name ($ip · Canon CCAPI)"
            Protocol.SONY_HTTP -> "$name ($ip · Sony Wi-Fi)"
            Protocol.GOPRO -> "$name ($ip · GoPro Wi-Fi)"
            Protocol.FTP -> "FTP Auto-Receive ($ip:$port)"
            Protocol.FOLDER_WATCH -> "Camera App Folder Watch"
        }
    }

    private val cm: ConnectivityManager? = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    private val nsd: NsdManager? = ctx.getSystemService(Context.NSD_SERVICE) as? NsdManager
    private val scanPool = Executors.newFixedThreadPool(32) { r -> Thread(r, "pb-wcam-scan").also { it.isDaemon = true } }
    private val sessionLock = Any()

    // Active wireless camera session (PTP/IP, CCAPI, Sony HTTP, or GoPro)
    @Volatile private var activeCam: DiscoveredCamera? = null
    @Volatile private var ptpSession: PtpIpSession? = null
    @Volatile private var ccapiSession: CcapiSession? = null
    @Volatile private var sonyHttpSession: SonyHttpSession? = null
    @Volatile private var goproSession: GoProWifiSession? = null
    @Volatile private var saveToCard: Boolean = false
    @Volatile private var liveViewWanted: Boolean = false
    @Volatile private var lastError: String = ""

    // Photos announced over PTP/IP that are not on the phone yet. Kept here so they outlive a dropped connection.
    private val ptpPhotos = RovePhotoQueue<Int>()
    private var ptpIp = ""
    private var ptpListBroke = false                      // this camera hung up while listing its card: don't ask again
    // The camera dropped off the Wi-Fi by itself (not by the Disconnect button): connect again when it is back.
    @Volatile private var droppedCam: DiscoveredCamera? = null
    @Volatile private var nextReconnectAt = 0L
    private var reconnectTries = 0
    private val reconnecting = AtomicBoolean(false)

    // Embedded FTP auto-receive server (runs independently so ANY FTP-capable camera can push anytime)
    private var ftpServer: EmbeddedFtpServer? = null
    private val ftpPhotoQueue = ConcurrentLinkedQueue<ByteArray>()
    @Volatile var ftpEnabled: Boolean = false
        private set
    @Volatile var ftpPort: Int = FTP_DEFAULT_PORT
    @Volatile var ftpUser: String = "photo"
    @Volatile var ftpPass: String = "1234"
    @Volatile var ftpReceivedCount: Int = 0
        private set

    // Optional Android Camera-Connect / DCIM Folder Watcher
    @Volatile var folderWatchEnabled: Boolean = false
        private set
    private val seenFolderFiles = Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>())
    private var folderWatchInitAt: Long = 0L

    // Discovered cameras cache
    private val discoveredMap = ConcurrentHashMap<String, DiscoveredCamera>()
    private val scanningFlag = AtomicBoolean(false)

    // =========================================================================
    // Public Status & Control API
    // =========================================================================

    fun isConnected(): Boolean = synchronized(sessionLock) {
        ptpSession?.isAlive() == true ||
            ccapiSession?.isAlive() == true ||
            sonyHttpSession?.isAlive() == true ||
            goproSession?.isAlive() == true
    }

    fun isAnySourceActive(): Boolean = isConnected() || ftpEnabled || folderWatchEnabled

    fun cameraName(): String {
        val c = activeCam
        if (c != null && isConnected()) return c.name
        if (ftpEnabled) return "Wireless FTP Receiver (:${ftpPort})"
        if (folderWatchEnabled) return "Camera App Folder Watch"
        return "No Wireless Camera"
    }

    fun protocolLabel(): String {
        val c = activeCam
        if (c != null && isConnected()) {
            return when (c.protocol) {
                Protocol.PTPIP -> "Wi-Fi PTP/IP"
                Protocol.CCAPI -> "Canon CCAPI"
                Protocol.SONY_HTTP -> "Sony Wi-Fi"
                Protocol.GOPRO -> "GoPro Wi-Fi"
                Protocol.FTP -> "Wi-Fi FTP"
                Protocol.FOLDER_WATCH -> "Folder Watch"
            }
        }
        if (ftpEnabled) return "Wi-Fi FTP :$ftpPort"
        if (folderWatchEnabled) return "Folder Watch"
        return "Wi-Fi"
    }

    fun activeCamera(): DiscoveredCamera? = if (isConnected()) activeCam else null

    fun lastStatusError(): String = lastError

    fun isScanning(): Boolean = scanningFlag.get()

    fun setSaveToCard(enabled: Boolean) {
        saveToCard = enabled
        synchronized(sessionLock) {
            ptpSession?.setSaveToCard(enabled)
        }
    }

    fun getDiscoveredCameras(): List<DiscoveredCamera> =
        discoveredMap.values.sortedWith(compareBy({ it.protocol.ordinal }, { it.name.lowercase() }, { it.ip }))

    fun localWifiIp(): String {
        try {
            val net = activeWifiNetwork()
            if (net != null) {
                val lp = cm?.getLinkProperties(net)
                val v4 = lp?.linkAddresses?.mapNotNull { it.address as? Inet4Address }
                    ?.firstOrNull { !it.isLoopbackAddress && !it.isLinkLocalAddress }
                if (v4 != null) return v4.hostAddress ?: ""
            }
        } catch (_: Exception) { }
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces() ?: return ""
            while (ifaces.hasMoreElements()) {
                val nif = ifaces.nextElement()
                if (!nif.isUp || nif.isLoopback) continue
                val addrs = nif.inetAddresses
                while (addrs.hasMoreElements()) {
                    val a = addrs.nextElement()
                    if (a is Inet4Address && !a.isLoopbackAddress && !a.isLinkLocalAddress) {
                        return a.hostAddress ?: ""
                    }
                }
            }
        } catch (_: Exception) { }
        return ""
    }

    // =========================================================================
    // Auto-Discovery (SSDP + mDNS + Known Camera APs + Subnet Port Probe)
    // =========================================================================

    fun scanAsync(onUpdate: ((List<DiscoveredCamera>) -> Unit)? = null, onDone: ((List<DiscoveredCamera>) -> Unit)? = null) {
        if (!scanningFlag.compareAndSet(false, true)) {
            onUpdate?.invoke(getDiscoveredCameras())
            return
        }
        discoveredMap.clear()
        Thread({
            var mlock: WifiManager.MulticastLock? = null
            val nsdListeners = ArrayList<NsdManager.DiscoveryListener>()
            try {
                try {
                    val wm = ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                    mlock = wm?.createMulticastLock("pb4u-wcam")?.apply { setReferenceCounted(false); acquire() }
                } catch (_: Exception) { }

                val notify = { onUpdate?.invoke(getDiscoveredCameras()) }

                // 1. Bonjour / mDNS for PTP/IP & Canon cameras
                val mgr = nsd
                if (mgr != null) {
                    for (stype in arrayOf("_ptp._tcp.", "_canon-chmp._tcp.")) {
                        val listener = object : NsdManager.DiscoveryListener {
                            override fun onDiscoveryStarted(t: String?) {}
                            override fun onDiscoveryStopped(t: String?) {}
                            override fun onStartDiscoveryFailed(t: String?, c: Int) {}
                            override fun onStopDiscoveryFailed(t: String?, c: Int) {}
                            override fun onServiceLost(info: NsdServiceInfo?) {}
                            override fun onServiceFound(info: NsdServiceInfo) {
                                try {
                                    @Suppress("DEPRECATION")
                                    mgr.resolveService(info, object : NsdManager.ResolveListener {
                                        override fun onResolveFailed(si: NsdServiceInfo?, err: Int) {}
                                        override fun onServiceResolved(si: NsdServiceInfo) {
                                            val host = si.host?.hostAddress ?: return
                                            val port = if (si.port > 0) si.port else PTPIP_PORT
                                            val nm = si.serviceName?.trim()?.ifEmpty { "Wi-Fi Camera" } ?: "Wi-Fi Camera"
                                            val cam = DiscoveredCamera(host, port, Protocol.PTPIP, nm, detectBrand(nm))
                                            discoveredMap[cam.id] = cam
                                            notify()
                                        }
                                    })
                                } catch (_: Exception) { }
                            }
                        }
                        try {
                            mgr.discoverServices(stype, NsdManager.PROTOCOL_DNS_SD, listener)
                            nsdListeners.add(listener)
                        } catch (_: Exception) { }
                    }
                }

                // 2. SSDP M-SEARCH (Canon, Sony, Nikon, Fujifilm)
                scanPool.execute {
                    probeSsdp { cam ->
                        discoveredMap[cam.id] = cam
                        notify()
                    }
                }

                // 3. Priority IPs (known Camera Wi-Fi AP gateways + active Wi-Fi gateway)
                val priorityIps = LinkedHashSet<String>()
                val myIp = localWifiIp()
                if (myIp.isNotEmpty()) {
                    val pfx = myIp.substringBeforeLast('.')
                    priorityIps.add("$pfx.1")
                    priorityIps.add("$pfx.2")
                }
                priorityIps.add("192.168.1.2")      // Canon EOS AP default
                priorityIps.add("192.168.1.1")      // Canon / generic AP
                priorityIps.add("192.168.0.1")      // Nikon / Fujifilm AP
                priorityIps.add("192.168.122.1")    // Sony Alpha AP
                priorityIps.add("10.5.5.9")         // GoPro Hero AP

                val futures = ArrayList<java.util.concurrent.Future<*>>()
                for (ip in priorityIps) {
                    if (ip == myIp) continue
                    futures.add(scanPool.submit {
                        probeHost(ip, 650).forEach { cam ->
                            discoveredMap[cam.id] = cam
                            notify()
                        }
                    })
                }

                // 4. Fast /24 Wi-Fi subnet sweep (ports 15740 PTP/IP & 8080 CCAPI/Sony)
                if (myIp.isNotEmpty()) {
                    val pfx = myIp.substringBeforeLast('.')
                    val myLast = myIp.substringAfterLast('.').toIntOrNull() ?: -1
                    for (h in 1..254) {
                        if (h == myLast) continue
                        val ip = "$pfx.$h"
                        if (ip in priorityIps) continue
                        futures.add(scanPool.submit {
                            probeHostQuick(ip, 380).forEach { cam ->
                                discoveredMap[cam.id] = cam
                                notify()
                            }
                        })
                    }
                }

                val deadline = System.currentTimeMillis() + 5500L
                for (f in futures) {
                    val rem = deadline - System.currentTimeMillis()
                    if (rem <= 0) break
                    try { f.get(rem, TimeUnit.MILLISECONDS) } catch (_: Exception) { }
                }
            } catch (e: Exception) {
                Log.w(TAG, "Camera scan error: ${e.message}")
            } finally {
                for (l in nsdListeners) {
                    try { nsd?.stopServiceDiscovery(l) } catch (_: Exception) { }
                }
                try { mlock?.let { if (it.isHeld) it.release() } } catch (_: Exception) { }
                scanningFlag.set(false)
                onDone?.invoke(getDiscoveredCameras())
            }
        }, "pb-wcam-discover").start()
    }

    /** Connects directly to a camera by IP (auto-detects Canon CCAPI, PTP/IP, Sony HTTP, or GoPro). */
    fun connectByIp(ipRaw: String, preferredProto: Protocol? = null): Pair<Boolean, String> {
        val ip = ipRaw.trim()
        if (!Regex("^\\d{1,3}(\\.\\d{1,3}){3}$").matches(ip)) {
            return false to "Enter a valid camera IP address (e.g. 192.168.1.2)"
        }
        val candidates = if (preferredProto != null) {
            listOf(
                when (preferredProto) {
                    Protocol.CCAPI -> DiscoveredCamera(ip, CCAPI_PORT, Protocol.CCAPI, "Canon CCAPI ($ip)", "Canon", "http://$ip:$CCAPI_PORT/ccapi")
                    Protocol.PTPIP -> DiscoveredCamera(ip, PTPIP_PORT, Protocol.PTPIP, "Wi-Fi Camera ($ip)")
                    Protocol.SONY_HTTP -> DiscoveredCamera(ip, CCAPI_PORT, Protocol.SONY_HTTP, "Sony Camera ($ip)", "Sony", "http://$ip:$CCAPI_PORT/sony/camera")
                    Protocol.GOPRO -> DiscoveredCamera(ip, CCAPI_PORT, Protocol.GOPRO, "GoPro ($ip)", "GoPro", "http://$ip:$CCAPI_PORT")
                    else -> DiscoveredCamera(ip, PTPIP_PORT, Protocol.PTPIP, "Wi-Fi Camera ($ip)")
                }
            )
        } else {
            val found = probeHost(ip, 1500)
            if (found.isNotEmpty()) found else listOf(
                DiscoveredCamera(ip, CCAPI_PORT, Protocol.CCAPI, "Canon CCAPI ($ip)", "Canon", "http://$ip:$CCAPI_PORT/ccapi"),
                DiscoveredCamera(ip, PTPIP_PORT, Protocol.PTPIP, "Wi-Fi Camera ($ip)"),
                DiscoveredCamera(ip, CCAPI_PORT, Protocol.SONY_HTTP, "Sony Camera ($ip)", "Sony", "http://$ip:$CCAPI_PORT/sony/camera")
            )
        }
        var lastMsg = "No wireless camera answered at $ip"
        for (c in candidates) {
            val (ok, msg) = connect(c)
            if (ok) return true to msg
            lastMsg = msg
        }
        return false to lastMsg
    }

    /** Connects to a discovered wireless camera. */
    fun connect(cam: DiscoveredCamera): Pair<Boolean, String> = synchronized(sessionLock) {
        droppedCam = null
        if (cam.ip != ptpIp) { ptpIp = cam.ip; ptpListBroke = false; ptpPhotos.forget() }      // another camera
        val listWorked = !ptpListBroke
        val r = connectLocked(cam)
        if (!r.first && listWorked && ptpListBroke) connectLocked(cam) else r
    }

    private fun connectLocked(cam: DiscoveredCamera): Pair<Boolean, String> = synchronized(sessionLock) {
        disconnectLocked()
        lastError = ""
        try {
            when (cam.protocol) {
                Protocol.PTPIP -> {
                    val s = PtpIpSession(this, cam.ip, if (cam.port > 0) cam.port else PTPIP_PORT, saveToCard)
                    s.open()
                    ptpSession = s
                    activeCam = cam.copy(name = s.displayName.ifBlank { cam.name }, brand = s.vendorName)
                    return@synchronized true to "Connected to ${activeCam!!.name} over Wi-Fi (PTP/IP)"
                }
                Protocol.CCAPI -> {
                    val base = cam.endpointUrl.ifBlank { "http://${cam.ip}:${if (cam.port > 0) cam.port else CCAPI_PORT}/ccapi" }
                    val s = CcapiSession(this, cam.ip, base)
                    s.open()
                    ccapiSession = s
                    activeCam = cam.copy(name = s.displayName.ifBlank { cam.name }, brand = "Canon", endpointUrl = base)
                    return@synchronized true to "Connected to ${activeCam!!.name} over Canon CCAPI"
                }
                Protocol.SONY_HTTP -> {
                    val ep = cam.endpointUrl.ifBlank { "http://${cam.ip}:${if (cam.port > 0) cam.port else CCAPI_PORT}/sony/camera" }
                    val s = SonyHttpSession(this, cam.ip, ep)
                    s.open()
                    sonyHttpSession = s
                    activeCam = cam.copy(name = s.displayName.ifBlank { cam.name }, brand = "Sony", endpointUrl = ep)
                    return@synchronized true to "Connected to ${activeCam!!.name} over Sony Wi-Fi"
                }
                Protocol.GOPRO -> {
                    val s = GoProWifiSession(this, cam.ip)
                    s.open()
                    goproSession = s
                    activeCam = cam.copy(name = s.displayName.ifBlank { "GoPro" }, brand = "GoPro")
                    return@synchronized true to "Connected to ${activeCam!!.name} over Wi-Fi"
                }
                Protocol.FTP -> {
                    startFtpServer(ftpPort, ftpUser, ftpPass)
                    return@synchronized true to "FTP receiver listening on ${localWifiIp()}:$ftpPort"
                }
                Protocol.FOLDER_WATCH -> {
                    setFolderWatchEnabled(true)
                    return@synchronized true to "Watching phone Camera Connect / DCIM folders"
                }
            }
        } catch (e: Exception) {
            lastError = e.message ?: "Connection failed"
            Log.w(TAG, "Wireless connect(${cam.id}) failed: $lastError")
            disconnectLocked()
            return@synchronized false to lastError
        }
    }

    fun disconnect() = synchronized(sessionLock) {
        droppedCam = null
        disconnectLocked()
    }

    private fun droppedLocked() {
        val cam = activeCam
        disconnectLocked()
        ptpPhotos.connectionLost()
        if (cam != null) { droppedCam = cam; reconnectTries = 0; nextReconnectAt = System.currentTimeMillis() + 1500L }
    }

    /** Called again and again by the roving worker: brings a camera back that dropped off the Wi-Fi. Never blocks. */
    fun reconnectIfDropped() {
        val cam = droppedCam ?: return
        if (System.currentTimeMillis() < nextReconnectAt || !reconnecting.compareAndSet(false, true)) return
        Thread({
            try {
                // A quick knock first, outside the lock, so the screen never waits for a camera that is still off.
                val back = isPortOpen(cam.ip, if (cam.port > 0) cam.port else PTPIP_PORT, 1200)
                if (back) synchronized(sessionLock) {
                    if (droppedCam === cam) {
                        if (connectLocked(cam).first) { droppedCam = null; Log.i(TAG, "Wi-Fi camera is back: ${cam.name}") }
                    }
                }
            } catch (e: Exception) {
                Log.w(TAG, "reconnect: ${e.message}")
            } finally {
                reconnectTries++
                nextReconnectAt = System.currentTimeMillis() + minOf(15_000L, 2_000L + reconnectTries * 1_000L)
                reconnecting.set(false)
            }
        }, "pb-wcam-reconnect").apply { isDaemon = true; start() }
    }

    /** Something the photographer should know about missing photos; "" when all is well. */
    fun notice(): String = synchronized(sessionLock) {
        ptpPhotos.notice().ifEmpty { ccapiSession?.notice() ?: sonyHttpSession?.notice() ?: goproSession?.notice() ?: "" }
    }

    private fun disconnectLocked() {
        try { ptpSession?.close() } catch (_: Exception) { }
        try { ccapiSession?.close() } catch (_: Exception) { }
        try { sonyHttpSession?.close() } catch (_: Exception) { }
        try { goproSession?.close() } catch (_: Exception) { }
        ptpSession = null
        ccapiSession = null
        sonyHttpSession = null
        goproSession = null
        activeCam = null
    }

    fun shutdown() {
        disconnect()
        stopFtpServer()
        folderWatchEnabled = false
        try { scanPool.shutdownNow() } catch (_: Exception) { }
    }

    // =========================================================================
    // Unified Capture / Live View / Poll API (mirrors UsbCameraHelper!)
    // =========================================================================

    fun cameraBattery(): Int = synchronized(sessionLock) {
        try {
            ptpSession?.battery()
                ?: ccapiSession?.battery()
                ?: goproSession?.battery()
                ?: -1
        } catch (_: Exception) { -1 }
    }

    fun setLiveView(on: Boolean) {
        liveViewWanted = on
        synchronized(sessionLock) {
            try {
                ptpSession?.setLiveView(on)
                ccapiSession?.setLiveView(on)
                sonyHttpSession?.setLiveView(on)
            } catch (e: Exception) {
                Log.w(TAG, "setLiveView($on): ${e.message}")
            }
        }
    }

    fun fetchLiveFrame(): ByteArray? = synchronized(sessionLock) {
        try {
            ptpSession?.fetchLiveFrame()
                ?: ccapiSession?.fetchLiveFrame()
                ?: sonyHttpSession?.fetchLiveFrame()
        } catch (e: Exception) {
            Log.w(TAG, "fetchLiveFrame: ${e.message}")
            null
        }
    }

    fun triggerCapture(): ByteArray? = synchronized(sessionLock) {
        try {
            ptpSession?.triggerCapture()
                ?: ccapiSession?.triggerCapture()
                ?: sonyHttpSession?.triggerCapture()
                ?: goproSession?.triggerCapture()
        } catch (e: Exception) {
            lastError = e.message ?: "Wireless shutter failed"
            Log.w(TAG, "triggerCapture: $lastError")
            null
        }
    }

    /**
     * Drains newly shot JPEGs from ALL active wireless sources:
     * active Wi-Fi camera session + embedded FTP server + optional folder watch.
     */
    fun pollNewPhotos(): List<ByteArray> {
        // At most one from each source per call, so a burst never fills the phone's memory. The rest waits its turn.
        val out = ArrayList<ByteArray>()
        // 1. Embedded FTP server queue (always lock-free)
        ftpPhotoQueue.poll()?.let { out.add(it) }
        // 2. Active wireless camera session
        synchronized(sessionLock) {
            try {
                val list = ptpSession?.pollNewPhotos()
                    ?: ccapiSession?.pollNewPhotos()
                    ?: sonyHttpSession?.pollNewPhotos()
                    ?: goproSession?.pollNewPhotos()
                    ?: emptyList()
                for (b in list) if (isValidJpeg(b)) out.add(b)
            } catch (e: Exception) {
                Log.w(TAG, "pollNewPhotos error: ${e.message}")
                if (e is IOException) droppedLocked()
            }
        }
        // 3. Optional DCIM / Camera-Connect folder watch
        if (folderWatchEnabled) {
            out.addAll(pollWatchedFolders())
        }
        return out
    }

    // =========================================================================
    // Embedded FTP Auto-Receive Server (Canon R / Sony Alpha / Nikon Z / Fuji)
    // =========================================================================

    fun startFtpServer(port: Int = FTP_DEFAULT_PORT, user: String = "photo", pass: String = "1234"): Pair<Boolean, String> {
        stopFtpServer()
        ftpPort = port.coerceIn(1024, 65535)
        ftpUser = user.ifBlank { "photo" }
        ftpPass = pass
        return try {
            val srv = EmbeddedFtpServer(this, ftpPort, ftpUser, ftpPass) { bytes, filename ->
                if (isValidJpeg(bytes)) {
                    ftpReceivedCount++
                    ftpPhotoQueue.add(bytes)
                    Log.i(TAG, "FTP received $filename (${bytes.size / 1024} KB)")
                }
            }
            srv.start()
            ftpServer = srv
            ftpEnabled = true
            val ip = localWifiIp().ifEmpty { "this phone's Wi-Fi IP" }
            true to "FTP ready at $ip:${srv.boundPort} (user: $ftpUser)"
        } catch (e: Exception) {
            ftpEnabled = false
            false to "Could not start FTP server: ${e.message}"
        }
    }

    fun stopFtpServer() {
        ftpEnabled = false
        try { ftpServer?.stop() } catch (_: Exception) { }
        ftpServer = null
    }

    // =========================================================================
    // DCIM / Camera-Connect Folder Watch Fallback
    // =========================================================================

    fun setFolderWatchEnabled(on: Boolean) {
        folderWatchEnabled = on
        if (on) {
            seenFolderFiles.clear()
            folderWatchInitAt = System.currentTimeMillis()
            for (dir in watchedCameraDirs()) {
                dir.listFiles()?.forEach { f ->
                    if (f.isFile) seenFolderFiles.add(f.absolutePath)
                }
            }
        }
    }

    private fun watchedCameraDirs(): List<File> {
        val dcim = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DCIM)
        val pics = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
        val names = listOf(
            File(dcim, "Camera Connect"),
            File(dcim, "Canon"),
            File(dcim, "Imaging Edge Mobile"),
            File(dcim, "Creators' App"),
            File(dcim, "CreatorsApp"),
            File(dcim, "Nikon"),
            File(dcim, "SnapBridge"),
            File(dcim, "FUJIFILM"),
            File(pics, "Camera Connect"),
            File(pics, "Creators' App"),
            File(pics, "SnapBridge"),
            File(pics, "FUJIFILM"),
            File(pics, "RovingCamera")
        )
        return names.filter { it.exists() && it.isDirectory }
    }

    private fun pollWatchedFolders(): List<ByteArray> {
        val now = System.currentTimeMillis()
        for (dir in watchedCameraDirs()) {
            val files = dir.listFiles() ?: continue
            for (f in files.sortedBy { it.lastModified() }) {
                if (!f.isFile) continue
                val low = f.name.lowercase()
                if (!low.endsWith(".jpg") && !low.endsWith(".jpeg")) continue
                if (f.lastModified() < folderWatchInitAt - 2000L) {
                    seenFolderFiles.add(f.absolutePath)
                    continue
                }
                if (now - f.lastModified() < 450L) continue // let manufacturer app finish writing
                if (f.absolutePath in seenFolderFiles) continue
                try {
                    val sz = f.length()
                    if (sz in 4096..MAX_JPEG_BYTES) {
                        val b = f.readBytes()
                        if (isWholeJpeg(b)) { seenFolderFiles.add(f.absolutePath); return listOf(b) }
                    }
                } catch (_: Exception) { }
                // Not a whole photo (yet): the camera app may still be writing it. Look again for a minute.
                if (now - f.lastModified() > 60_000L) seenFolderFiles.add(f.absolutePath)
            }
        }
        return emptyList()
    }

    // =========================================================================
    // Network Helpers (Wi-Fi Bound Sockets so Cellular Never Hijacks Camera)
    // =========================================================================

    private fun activeWifiNetwork(): Network? {
        val mgr = cm ?: return null
        try {
            @Suppress("DEPRECATION")
            for (n in mgr.allNetworks) {
                val caps = mgr.getNetworkCapabilities(n) ?: continue
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) {
                    return n
                }
            }
        } catch (_: Exception) { }
        return null
    }

    internal fun openSocket(ip: String, port: Int, connectTimeoutMs: Int = 2500, readTimeoutMs: Int = 6000): Socket {
        val net = activeWifiNetwork()
        val s = try {
            net?.socketFactory?.createSocket() ?: Socket()
        } catch (_: Exception) {
            Socket()
        }
        s.tcpNoDelay = true
        s.soTimeout = readTimeoutMs
        s.connect(InetSocketAddress(ip, port), connectTimeoutMs)
        return s
    }

    internal fun openHttp(urlStr: String, method: String = "GET", connectMs: Int = 2500, readMs: Int = 6000): HttpURLConnection {
        val u = URL(urlStr)
        val net = activeWifiNetwork()
        val c = (try { net?.openConnection(u) } catch (_: Exception) { null } ?: u.openConnection()) as HttpURLConnection
        c.requestMethod = method
        c.connectTimeout = connectMs
        c.readTimeout = readMs
        c.useCaches = false
        c.setRequestProperty("Connection", "close")
        return c
    }

    internal fun httpGetText(urlStr: String, timeoutMs: Int = 1800): Pair<Int, String> {
        var c: HttpURLConnection? = null
        return try {
            c = openHttp(urlStr, "GET", timeoutMs, timeoutMs)
            val code = c.responseCode
            val stream = if (code in 200..299) c.inputStream else c.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
            code to body
        } catch (_: Exception) {
            0 to ""
        } finally {
            try { c?.disconnect() } catch (_: Exception) { }
        }
    }

    internal fun httpGetBytes(urlStr: String, timeoutMs: Int = 15000): ByteArray? {
        var c: HttpURLConnection? = null
        return try {
            c = openHttp(urlStr, "GET", 4000, timeoutMs)
            if (c.responseCode !in 200..299) return null
            val bos = ByteArrayOutputStream()
            val buf = ByteArray(32768)
            c.inputStream.use { ins ->
                var total = 0
                while (true) {
                    val n = ins.read(buf)
                    if (n <= 0) break
                    total += n
                    if (total > MAX_JPEG_BYTES) return null
                    bos.write(buf, 0, n)
                }
            }
            bos.toByteArray()
        } catch (_: Exception) {
            null
        } finally {
            try { c?.disconnect() } catch (_: Exception) { }
        }
    }

    /** The next photo of an HTTP camera. One that does not come through stays on the list and is asked for again. */
    private fun nextHttpPhoto(photos: RovePhotoQueue<String>, url: (String) -> String): List<ByteArray> {
        while (true) {
            val item = photos.next() ?: return emptyList()
            val b = httpGetBytes(url(item.key), 15000)
            if (isValidJpeg(b)) { photos.saved(item, b!!.size); return listOf(b) }
            if (photos.failed(item)) Log.w(TAG, "Gave up on ${item.key.substringAfterLast('/')}")
        }
    }

    internal fun httpPostJson(urlStr: String, jsonBody: String, timeoutMs: Int = 5000): Pair<Int, String> {
        var c: HttpURLConnection? = null
        return try {
            c = openHttp(urlStr, "POST", timeoutMs, timeoutMs)
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            val bytes = jsonBody.toByteArray(Charsets.UTF_8)
            c.setFixedLengthStreamingMode(bytes.size)
            c.outputStream.use { it.write(bytes); it.flush() }
            val code = c.responseCode
            val stream = if (code in 200..299) c.inputStream else c.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
            code to body
        } catch (_: Exception) {
            0 to ""
        } finally {
            try { c?.disconnect() } catch (_: Exception) { }
        }
    }

    // =========================================================================
    // Discovery Probing
    // =========================================================================

    private fun detectBrand(text: String): String {
        val low = text.lowercase()
        return when {
            low.contains("canon") || low.contains("eos") -> "Canon"
            low.contains("nikon") -> "Nikon"
            low.contains("sony") || low.contains("ilce") || low.contains("zv-") -> "Sony"
            low.contains("fuji") || low.contains("gfx") || low.contains("x-t") || low.contains("x-h") || low.contains("x-s") -> "Fujifilm"
            low.contains("gopro") -> "GoPro"
            else -> ""
        }
    }

    private fun isPortOpen(ip: String, port: Int, timeoutMs: Int): Boolean {
        return try {
            openSocket(ip, port, timeoutMs, timeoutMs).use { true }
        } catch (_: Exception) {
            false
        }
    }

    private fun probeHostQuick(ip: String, timeoutMs: Int): List<DiscoveredCamera> {
        val ptpOpen = isPortOpen(ip, PTPIP_PORT, timeoutMs)
        val httpOpen = if (!ptpOpen) isPortOpen(ip, CCAPI_PORT, timeoutMs) else false
        if (!ptpOpen && !httpOpen) return emptyList()
        return probeHost(ip, 1200)
    }

    private fun probeHost(ip: String, timeoutMs: Int): List<DiscoveredCamera> {
        val list = ArrayList<DiscoveredCamera>()
        // 1. Check Canon CCAPI on :8080
        if (isPortOpen(ip, CCAPI_PORT, timeoutMs)) {
            val (ccCode, ccBody) = httpGetText("http://$ip:$CCAPI_PORT/ccapi", 1200)
            if (ccCode == 200 && ccBody.contains("ver1")) {
                var model = "Canon CCAPI Camera"
                val (_, infoBody) = httpGetText("http://$ip:$CCAPI_PORT/ccapi/ver100/deviceinformation", 1200)
                try {
                    val m = JSONObject(infoBody).optString("productname", "").trim()
                    if (m.isNotEmpty()) model = m
                } catch (_: Exception) { }
                list.add(DiscoveredCamera(ip, CCAPI_PORT, Protocol.CCAPI, model, "Canon", "http://$ip:$CCAPI_PORT/ccapi"))
            }
            // Check GoPro on :8080
            if (ip == "10.5.5.9" || list.isEmpty()) {
                val (gpCode, gpBody) = httpGetText("http://$ip:$CCAPI_PORT/gopro/camera/info", 1000)
                if (gpCode == 200 && (gpBody.contains("model_name") || gpBody.contains("HERO"))) {
                    var model = "GoPro HERO"
                    try {
                        val m = JSONObject(gpBody).optString("model_name", "").trim()
                        if (m.isNotEmpty()) model = m
                    } catch (_: Exception) { }
                    list.add(DiscoveredCamera(ip, CCAPI_PORT, Protocol.GOPRO, model, "GoPro", "http://$ip:$CCAPI_PORT"))
                }
            }
            // Check Sony Camera Remote JSON-RPC on :8080
            val (sCode, sBody) = httpPostJson("http://$ip:$CCAPI_PORT/sony/camera", "{\"method\":\"getVersions\",\"params\":[],\"id\":1,\"version\":\"1.0\"}", 1000)
            if (sCode == 200 && sBody.contains("result")) {
                list.add(DiscoveredCamera(ip, CCAPI_PORT, Protocol.SONY_HTTP, "Sony Alpha Wi-Fi", "Sony", "http://$ip:$CCAPI_PORT/sony/camera"))
            }
        }
        // 2. Check Sony Remote API on :10000
        if (list.none { it.protocol == Protocol.SONY_HTTP } && isPortOpen(ip, 10000, timeoutMs)) {
            val (sCode, sBody) = httpPostJson("http://$ip:10000/sony/camera", "{\"method\":\"getVersions\",\"params\":[],\"id\":1,\"version\":\"1.0\"}", 1000)
            if (sCode == 200 && sBody.contains("result")) {
                list.add(DiscoveredCamera(ip, 10000, Protocol.SONY_HTTP, "Sony Alpha Wi-Fi", "Sony", "http://$ip:10000/sony/camera"))
            }
        }
        // 3. Check PTP/IP on :15740 (Canon EOS M/R/DSLR, Nikon Z/D, Sony Alpha Wi-Fi PC Remote, Fujifilm)
        if (isPortOpen(ip, PTPIP_PORT, timeoutMs)) {
            val name = probePtpIpName(ip) ?: "Wi-Fi DSLR / Mirrorless"
            list.add(DiscoveredCamera(ip, PTPIP_PORT, Protocol.PTPIP, name, detectBrand(name)))
        }
        return list
    }

    private fun probePtpIpName(ip: String): String? {
        return try {
            openSocket(ip, PTPIP_PORT, 1200, 1200).use { s ->
                val req = buildPtpIpInitCmdReq("photobooth4u")
                s.getOutputStream().apply { write(req); flush() }
                val dis = DataInputStream(BufferedInputStream(s.getInputStream()))
                val pkt = readPtpIpPacket(dis) ?: return null
                if (pkt.type != PKT_INIT_CMD_ACK || pkt.payload.size < 22) return null
                parseUtf16LeNullTerminated(pkt.payload, 20).trim().ifEmpty { null }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun probeSsdp(onFound: (DiscoveredCamera) -> Unit) {
        val targets = listOf(
            "urn:schemas-canon-com:service:ICPO-WFTEOSSystemService:1",
            "urn:schemas-canon-com:service:ICPO-CameraControlAPIService:1",
            "urn:schemas-sony-com:service:ScalarWebAPI:1",
            "ssdp:all"
        )
        var ds: DatagramSocket? = null
        try {
            ds = DatagramSocket()
            try { activeWifiNetwork()?.bindSocket(ds) } catch (_: Exception) { }
            ds.soTimeout = 700
            val group = InetAddress.getByName("239.255.255.250")
            for (st in targets) {
                val msg = "M-SEARCH * HTTP/1.1\r\n" +
                    "HOST: 239.255.255.250:1900\r\n" +
                    "MAN: \"ssdp:discover\"\r\n" +
                    "MX: 2\r\n" +
                    "ST: $st\r\n\r\n"
                val bytes = msg.toByteArray(Charsets.UTF_8)
                try { ds.send(DatagramPacket(bytes, bytes.size, group, 1900)) } catch (_: Exception) { }
            }
            val seenIps = HashSet<String>()
            val buf = ByteArray(4096)
            val end = System.currentTimeMillis() + 2600L
            while (System.currentTimeMillis() < end) {
                val p = DatagramPacket(buf, buf.size)
                try {
                    ds.receive(p)
                } catch (_: Exception) {
                    continue
                }
                val resp = String(p.data, 0, p.length, Charsets.UTF_8)
                val ip = p.address?.hostAddress ?: continue
                val low = resp.lowercase()
                val looksLikeCam = low.contains("canon") || low.contains("sony") || low.contains("nikon") ||
                    low.contains("fuji") || low.contains("scalarwebapi") || low.contains("icpo") ||
                    low.contains("ccapi") || low.contains("ptpip") || low.contains("camera")
                if (!looksLikeCam) continue
                if (!seenIps.add(ip)) continue
                val locMatch = Regex("(?im)^location:\\s*(\\S+)").find(resp)
                val locUrl = locMatch?.groupValues?.getOrNull(1)?.trim() ?: ""
                var friendly = ""
                var sonyEp = ""
                if (locUrl.startsWith("http")) {
                    val (code, xml) = httpGetText(locUrl, 1200)
                    if (code == 200 && xml.isNotEmpty()) {
                        Regex("<friendlyName>([^<]+)</friendlyName>", RegexOption.IGNORE_CASE).find(xml)?.let {
                            friendly = it.groupValues[1].trim()
                        }
                        Regex("<modelName>([^<]+)</modelName>", RegexOption.IGNORE_CASE).find(xml)?.let {
                            if (friendly.isEmpty()) friendly = it.groupValues[1].trim()
                        }
                        Regex("<av:X_ScalarWebAPI_ActionList_URL>([^<]+)</av:X_ScalarWebAPI_ActionList_URL>", RegexOption.IGNORE_CASE).find(xml)?.let {
                            sonyEp = it.groupValues[1].trim().trimEnd('/') + "/camera"
                        }
                    }
                }
                if (sonyEp.isNotEmpty()) {
                    val port = try { URL(sonyEp).port.takeIf { it > 0 } ?: 80 } catch (_: Exception) { CCAPI_PORT }
                    onFound(DiscoveredCamera(ip, port, Protocol.SONY_HTTP, friendly.ifEmpty { "Sony Wi-Fi Camera" }, "Sony", sonyEp))
                }
                probeHost(ip, 1000).forEach { cam ->
                    val named = if (friendly.isNotEmpty() && cam.name.startsWith("Wi-Fi")) cam.copy(name = friendly, brand = detectBrand(friendly).ifEmpty { cam.brand }) else cam
                    onFound(named)
                }
            }
        } catch (_: Exception) {
        } finally {
            try { ds?.close() } catch (_: Exception) { }
        }
    }

    // =========================================================================
    // Binary & JPEG Utilities
    // =========================================================================

    /** A JPEG that is complete: its end mark is there, and not only the one of the small preview near the start. */
    private fun isWholeJpeg(b: ByteArray?): Boolean {
        if (b == null || !isValidJpeg(b)) return false
        return RovePhotoQueue.hasEnd(b)
    }

    private fun isValidJpeg(b: ByteArray?): Boolean =
        b != null && b.size >= 1024 && b[0] == 0xFF.toByte() && b[1] == 0xD8.toByte()

    private fun le16(b: ByteArray, o: Int): Int =
        (b[o].toInt() and 0xFF) or ((b[o + 1].toInt() and 0xFF) shl 8)

    private fun le32(b: ByteArray, o: Int): Int =
        (b[o].toInt() and 0xFF) or
            ((b[o + 1].toInt() and 0xFF) shl 8) or
            ((b[o + 2].toInt() and 0xFF) shl 16) or
            ((b[o + 3].toInt() and 0xFF) shl 24)

    private fun u32(b: ByteArray, o: Int): Long = le32(b, o).toLong() and 0xFFFFFFFFL

    private fun putLe16(buf: ByteArrayOutputStream, v: Int) {
        buf.write(v and 0xFF)
        buf.write((v ushr 8) and 0xFF)
    }

    private fun putLe32(buf: ByteArrayOutputStream, v: Int) {
        buf.write(v and 0xFF)
        buf.write((v ushr 8) and 0xFF)
        buf.write((v ushr 16) and 0xFF)
        buf.write((v ushr 24) and 0xFF)
    }

    private fun putLe64(buf: ByteArrayOutputStream, v: Long) {
        putLe32(buf, (v and 0xFFFFFFFFL).toInt())
        putLe32(buf, ((v ushr 32) and 0xFFFFFFFFL).toInt())
    }

    private fun jpegStart(b: ByteArray): Int {
        for (i in 0 until b.size - 1) {
            if (b[i] == 0xFF.toByte() && b[i + 1] == 0xD8.toByte()) return i
        }
        return -1
    }

    private fun jpegEnd(b: ByteArray, start: Int): Int {
        for (i in b.size - 2 downTo start + 1) {
            if (b[i] == 0xFF.toByte() && b[i + 1] == 0xD9.toByte()) return i + 2
        }
        return b.size
    }

    private fun extractJpeg(b: ByteArray?): ByteArray? {
        if (b == null || b.size < 16) return null
        val s = jpegStart(b)
        if (s < 0) return null
        val e = jpegEnd(b, s)
        if (e <= s + 16) return null
        return if (s == 0 && e == b.size) b else b.copyOfRange(s, e)
    }

    private fun parseUtf16LeNullTerminated(b: ByteArray, offset: Int): String {
        val sb = StringBuilder()
        var i = offset
        while (i + 1 < b.size) {
            val ch = le16(b, i)
            if (ch == 0) break
            sb.append(ch.toChar())
            i += 2
        }
        return sb.toString()
    }

    private fun parsePtpString(b: ByteArray, off: IntArray): String {
        val o = off[0]
        if (o >= b.size) return ""
        val n = b[o].toInt() and 0xFF
        off[0] = o + 1 + n * 2
        if (n <= 1 || o + 1 + (n - 1) * 2 > b.size) return ""
        val sb = StringBuilder(n - 1)
        for (i in 0 until n - 1) {
            val ch = le16(b, o + 1 + i * 2)
            if (ch != 0) sb.append(ch.toChar())
        }
        return sb.toString().trim()
    }

    private fun buildPtpIpInitCmdReq(friendlyName: String): ByteArray {
        val guid = UUID.nameUUIDFromBytes("photobooth4u-roving-android".toByteArray())
        val nameBytes = ByteArray((friendlyName.length + 1) * 2)
        for (i in friendlyName.indices) {
            val ch = friendlyName[i].code
            nameBytes[i * 2] = (ch and 0xFF).toByte()
            nameBytes[i * 2 + 1] = ((ch ushr 8) and 0xFF).toByte()
        }
        val total = 8 + 16 + nameBytes.size + 4
        val bb = ByteBuffer.allocate(total).order(ByteOrder.LITTLE_ENDIAN)
        bb.putInt(total)
        bb.putInt(PKT_INIT_CMD_REQ)
        bb.putLong(guid.mostSignificantBits)
        bb.putLong(guid.leastSignificantBits)
        bb.put(nameBytes)
        bb.putInt(0x00010000) // PTP/IP 1.0
        return bb.array()
    }

    private data class PtpIpPacket(val type: Int, val payload: ByteArray)

    private fun readPtpIpPacket(dis: DataInputStream): PtpIpPacket? {
        val hdr = ByteArray(8)
        dis.readFully(hdr)
        val len = le32(hdr, 0)
        val type = le32(hdr, 4)
        if (len < 8 || len > MAX_JPEG_BYTES + 1024) throw IOException("Bad PTP/IP packet length: $len")
        val payLen = len - 8
        val pay = ByteArray(payLen)
        if (payLen > 0) dis.readFully(pay)
        return PtpIpPacket(type, pay)
    }

    // =========================================================================
    // Protocol 1: Full ISO 15740 PTP/IP Session (Canon / Nikon / Sony / Fuji)
    // =========================================================================

    private class PtpIpSession(
        private val owner: WirelessCameraHelper,
        private val ip: String,
        private val port: Int,
        @Volatile private var saveToCard: Boolean
    ) {
        private var cmdSock: Socket? = null
        private var evtSock: Socket? = null
        private var cmdIn: DataInputStream? = null
        private var cmdOut: OutputStream? = null
        private var evtThread: Thread? = null
        private val openFlag = AtomicBoolean(false)
        private val txId = AtomicInteger(1)
        private val ioLock = Any()

        var vendorName: String = ""
        var modelName: String = ""
        var displayName: String = ""
        private val supportedOps = HashSet<Int>()
        private var isCanon = false
        private var isNikon = false
        private var isSony = false
        private var isFuji = false
        private var liveActive = false
        private var sonyVer = 2

        private val eventHandles = ConcurrentLinkedQueue<Int>()
        private val photos = owner.ptpPhotos
        private var lastGenericPollAt = 0L

        private data class Resp(val code: Int, val params: IntArray, val data: ByteArray)

        fun isAlive(): Boolean = openFlag.get() && cmdSock?.isConnected == true && cmdSock?.isClosed == false

        fun setSaveToCard(on: Boolean) {
            saveToCard = on
            if (isCanon && isAlive()) {
                try { applyCanonSaveTo() } catch (_: Exception) { }
            }
        }

        fun open() {
            // 1. Command channel
            val cs = owner.openSocket(ip, port, 3500, 10000)
            cmdSock = cs
            cmdOut = BufferedOutputStream(cs.getOutputStream(), 32768)
            cmdIn = DataInputStream(BufferedInputStream(cs.getInputStream(), 65536))

            val initReq = owner.buildPtpIpInitCmdReq("photobooth4u")
            cmdOut!!.write(initReq)
            cmdOut!!.flush()
            val ack = owner.readPtpIpPacket(cmdIn!!) ?: throw IOException("No PTP/IP Init Ack")
            if (ack.type == PKT_INIT_FAIL) {
                val reason = if (ack.payload.size >= 4) owner.le32(ack.payload, 0) else 0
                throw IOException("Camera refused Wi-Fi pairing (reason 0x${Integer.toHexString(reason)}). Accept the pairing prompt on the camera LCD.")
            }
            if (ack.type != PKT_INIT_CMD_ACK || ack.payload.size < 20) {
                throw IOException("Unexpected PTP/IP handshake packet 0x${Integer.toHexString(ack.type)}")
            }
            val connNum = owner.le32(ack.payload, 0)
            val initFriendly = if (ack.payload.size > 20) owner.parseUtf16LeNullTerminated(ack.payload, 20).trim() else ""

            // 2. Event channel
            val es = owner.openSocket(ip, port, 3500, 0)
            evtSock = es
            val eReq = ByteBuffer.allocate(12).order(ByteOrder.LITTLE_ENDIAN)
                .putInt(12).putInt(PKT_INIT_EVT_REQ).putInt(connNum).array()
            es.getOutputStream().apply { write(eReq); flush() }
            val eIn = DataInputStream(BufferedInputStream(es.getInputStream()))
            val eAck = owner.readPtpIpPacket(eIn)
            if (eAck == null || eAck.type != PKT_INIT_EVT_ACK) {
                throw IOException("PTP/IP event channel failed")
            }

            openFlag.set(true)
            startEventReader(eIn, es.getOutputStream())

            // 3. OpenSession (0x1002)
            val sess = transact(0x1002, intArrayOf(1))
            if (sess.code != PTP_OK && sess.code != PTP_SESSION_ALREADY_OPEN) {
                throw IOException("Camera OpenSession failed (0x${Integer.toHexString(sess.code)})")
            }

            // 4. GetDeviceInfo (0x1001)
            val di = transact(0x1001)
            if (di.code == PTP_OK && di.data.size > 16) {
                parseDeviceInfo(di.data)
            }
            displayName = listOf(vendorName, modelName).filter { it.isNotBlank() }.joinToString(" ").ifBlank {
                initFriendly.ifBlank { "Wi-Fi Camera ($ip)" }
            }
            val lowAll = "$vendorName $modelName $initFriendly".lowercase()
            isCanon = lowAll.contains("canon") || supportedOps.contains(0x9114) || supportedOps.contains(0x9116)
            isNikon = !isCanon && (lowAll.contains("nikon") || supportedOps.contains(0x90C7) || supportedOps.contains(0x9201) && !lowAll.contains("sony"))
            isSony = !isCanon && (lowAll.contains("sony") || (supportedOps.contains(0x9201) && supportedOps.contains(0x9202) && supportedOps.contains(0x9209)))
            isFuji = !isCanon && !isNikon && !isSony && (lowAll.contains("fuji") || lowAll.contains("gfx"))

            if (!isSony) catchUp()                 // before remote control starts: what is on the card?
            when {
                isCanon -> prepareCanon()
                isSony -> prepareSony()
            }
            Log.i(TAG, "PTP/IP ready: $displayName (canon=$isCanon nikon=$isNikon sony=$isSony fuji=$isFuji ops=${supportedOps.size})")
        }

        private fun startEventReader(eIn: DataInputStream, eOut: OutputStream) {
            evtThread = Thread({
                try {
                    while (openFlag.get()) {
                        val pkt = owner.readPtpIpPacket(eIn) ?: break
                        when (pkt.type) {
                            PKT_EVENT -> {
                                if (pkt.payload.size >= 10) {
                                    val code = owner.le16(pkt.payload, 0)
                                    val p1 = if (pkt.payload.size >= 10) owner.le32(pkt.payload, 6) else 0
                                    if (code == 0x4002 && p1 != 0) { // ObjectAdded
                                        eventHandles.add(p1)
                                    }
                                }
                            }
                            PKT_PROBE_REQ -> {
                                val resp = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
                                    .putInt(8).putInt(PKT_PROBE_RESP).array()
                                synchronized(eOut) { eOut.write(resp); eOut.flush() }
                            }
                        }
                    }
                } catch (_: Exception) {
                }
            }, "pb-ptpip-evt").apply { isDaemon = true; start() }
        }

        private fun parseDeviceInfo(d: ByteArray) {
            try {
                val off = intArrayOf(8) // StandardVersion(2) + VendorExtID(4) + VendorExtVer(2)
                owner.parsePtpString(d, off) // VendorExtDesc
                off[0] += 2 // FunctionalMode
                if (off[0] + 4 <= d.size) {
                    val opsCount = owner.le32(d, off[0]); off[0] += 4
                    for (i in 0 until minOf(opsCount, 1024)) {
                        if (off[0] + 2 > d.size) break
                        supportedOps.add(owner.le16(d, off[0]))
                        off[0] += 2
                    }
                }
                // Skip Events, DeviceProperties, CaptureFormats, ImageFormats arrays
                repeat(4) {
                    if (off[0] + 4 <= d.size) {
                        val n = owner.le32(d, off[0]); off[0] += 4
                        off[0] += minOf(n, 2048) * 2
                    }
                }
                vendorName = owner.parsePtpString(d, off)
                modelName = owner.parsePtpString(d, off)
            } catch (_: Exception) { }
        }

        private fun transact(op: Int, params: IntArray = IntArray(0), dataOut: ByteArray? = null): Resp = synchronized(ioLock) {
            if (!openFlag.get()) throw IOException("PTP/IP closed")
            val out = cmdOut ?: throw IOException("PTP/IP closed")
            val inn = cmdIn ?: throw IOException("PTP/IP closed")
            val id = txId.getAndIncrement()

            val dataPhase = if (dataOut != null) 2 else 1
            val reqLen = 8 + 4 + 2 + 4 + params.size * 4
            val req = ByteArrayOutputStream(reqLen)
            owner.putLe32(req, reqLen)
            owner.putLe32(req, PKT_CMD_REQ)
            owner.putLe32(req, dataPhase)
            owner.putLe16(req, op)
            owner.putLe32(req, id)
            for (p in params) owner.putLe32(req, p)
            out.write(req.toByteArray())

            if (dataOut != null) {
                val sd = ByteArrayOutputStream(20)
                owner.putLe32(sd, 20)
                owner.putLe32(sd, PKT_START_DATA)
                owner.putLe32(sd, id)
                owner.putLe64(sd, dataOut.size.toLong())
                out.write(sd.toByteArray())

                val ed = ByteArrayOutputStream(12 + dataOut.size)
                owner.putLe32(ed, 12 + dataOut.size)
                owner.putLe32(ed, PKT_END_DATA)
                owner.putLe32(ed, id)
                ed.write(dataOut)
                out.write(ed.toByteArray())
            }
            out.flush()

            val dataBuf = ByteArrayOutputStream()
            while (true) {
                val pkt = owner.readPtpIpPacket(inn) ?: throw IOException("PTP/IP EOF")
                when (pkt.type) {
                    PKT_START_DATA -> { /* total length header, data follows */ }
                    PKT_DATA, PKT_END_DATA -> {
                        if (pkt.payload.size > 4) {
                            dataBuf.write(pkt.payload, 4, pkt.payload.size - 4)
                        }
                    }
                    PKT_CMD_RESP -> {
                        if (pkt.payload.size < 6) throw IOException("Short PTP/IP response")
                        val code = owner.le16(pkt.payload, 0)
                        val pCount = maxOf(0, (pkt.payload.size - 6) / 4)
                        val rParams = IntArray(pCount) { idx -> owner.le32(pkt.payload, 6 + idx * 4) }
                        return@synchronized Resp(code, rParams, dataBuf.toByteArray())
                    }
                    PKT_CANCEL -> return@synchronized Resp(0x2019, IntArray(0), ByteArray(0))
                    PKT_PROBE_REQ -> {
                        val pr = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
                            .putInt(8).putInt(PKT_PROBE_RESP).array()
                        out.write(pr); out.flush()
                    }
                }
            }
            @Suppress("UNREACHABLE_CODE")
            Resp(0, IntArray(0), ByteArray(0))
        }

        // ---- Canon EOS over PTP/IP ----
        private fun applyCanonSaveTo() {
            val target = if (saveToCard) 3 else 2 // 3 = Card + Host, 2 = Host only
            val buf = ByteBuffer.allocate(12).order(ByteOrder.LITTLE_ENDIAN)
                .putInt(12).putInt(0xD11C).putInt(target).array()
            transact(0x9110, dataOut = buf)
        }

        private fun prepareCanon() {
            transact(0x9114, intArrayOf(1)) // SetRemoteMode(1)
            transact(0x9115, intArrayOf(1)) // SetEventMode(1)
            try { applyCanonSaveTo() } catch (_: Exception) { }
            try { transact(0x9116) } catch (_: Exception) { } // drain initial events
        }

        private fun canonPollEvents() {
            val r = transact(0x9116)
            if (r.code != PTP_OK || r.data.size < 8) return
            val d = r.data
            var o = 0
            while (o + 8 <= d.size) {
                val sz = owner.le32(d, o)
                val ev = owner.le32(d, o + 4)
                if (sz < 8 || o + sz > d.size) break
                // Saved on the card (C181, C1A7), or waiting in the camera's memory (C186; C1A9 / C1B8 on newer bodies). Same layout as over USB.
                val onCard = ev == 0xC181 || ev == 0xC1A7
                val inMemory = ev == 0xC186 || ev == 0xC1A9 || ev == 0xC1B8
                if ((onCard || inMemory) && sz >= 20) {
                    val handle = owner.le32(d, o + 8)
                    val fmt = owner.le16(d, o + (if (onCard) 0x10 else 0x0C))
                    val sizeAt = if (onCard) 0x1C else 0x14
                    val size = if (sizeAt + 4 <= sz) owner.le32(d, o + sizeAt) else 0
                    if (handle != 0 && fmt != 0x3001) photos.add(handle, fmt, if (size in 1..MAX_JPEG_BYTES) size else 0, ram = inMemory)
                }
                o += sz
            }
        }

        private fun canonDrainPhotos(): List<ByteArray> {
            canonPollEvents()
            return nextPhoto()
        }

        private fun canonSetLiveView(on: Boolean) {
            val outVal = if (on) 2 else 1 // 2 = PC/Phone, 1 = TFT LCD
            val buf = ByteBuffer.allocate(12).order(ByteOrder.LITTLE_ENDIAN)
                .putInt(12).putInt(0xD1B0).putInt(outVal).array()
            val r = transact(0x9110, dataOut = buf)
            if (r.code == PTP_OK) liveActive = on
        }

        private fun canonFetchLiveFrame(): ByteArray? {
            if (!liveActive) canonSetLiveView(true)
            val r = transact(0x9153, intArrayOf(0x00100000))
            if (r.code != PTP_OK || r.data.size < 16) return null
            return owner.extractJpeg(r.data)
        }

        private fun canonCapture(): ByteArray? {
            // Half-press + full-press (0x9128) then release (0x9129)
            var r = transact(0x9128, intArrayOf(3, 0))
            if (r.code == PTP_OK || r.code == CANON_NOTREADY) {
                Thread.sleep(200)
                try { transact(0x9129, intArrayOf(3)) } catch (_: Exception) { }
            } else {
                // Fallback older EOS RemoteRelease
                transact(0x910F)
            }
            val deadline = System.currentTimeMillis() + 12000L
            while (System.currentTimeMillis() < deadline) {
                val list = canonDrainPhotos()
                if (list.isNotEmpty()) return list.last()
                Thread.sleep(150)
            }
            return null
        }

        // ---- Nikon Z / DSLR over PTP/IP ----
        private fun nikonDrainPhotos(): List<ByteArray> {
            val ev = transact(0x90C7)
            if (ev.code == PTP_OK && ev.data.size >= 2) {
                val count = owner.le16(ev.data, 0)
                var o = 2
                for (i in 0 until count) {
                    if (o + 6 > ev.data.size) break
                    val code = owner.le16(ev.data, o)
                    val p1 = owner.le32(ev.data, o + 2)
                    if (code == 0x4002 && p1 != 0) photos.add(p1)
                    o += 6
                }
            }
            while (true) photos.add(eventHandles.poll() ?: break)
            return nextPhoto()
        }

        private fun nikonCapture(): ByteArray? {
            val wasLive = liveActive
            if (wasLive) { try { transact(0x9202); liveActive = false } catch (_: Exception) { } }
            val r = if (supportedOps.contains(0x9207)) transact(0x9207, intArrayOf(0xFFFFFFFFL.toInt(), 0))
            else if (supportedOps.contains(0x90C0)) transact(0x90C0)
            else transact(0x100E, intArrayOf(0, 0))
            if (r.code != PTP_OK && r.code != PTP_BUSY) return null
            val deadline = System.currentTimeMillis() + 12000L
            while (System.currentTimeMillis() < deadline) {
                val list = nikonDrainPhotos()
                if (list.isNotEmpty()) return list.last()
                Thread.sleep(160)
            }
            return null
        }

        // ---- Sony Alpha Wi-Fi PC Remote over PTP/IP ----
        private fun prepareSony() {
            transact(0x9201, intArrayOf(1, 0, 0))
            transact(0x9201, intArrayOf(2, 0, 0))
            val r2 = transact(0x9202, intArrayOf(0x12C, 1))
            sonyVer = if (r2.code == PTP_OK && r2.data.size >= 2 && owner.le16(r2.data, 0) >= 0x12C) 3 else 2
            transact(0x9201, intArrayOf(3, 0, 0))
            liveActive = true
        }

        private fun sonyFetchLiveFrame(): ByteArray? {
            val r = transact(0x1009, intArrayOf(SONY_LV_HANDLE))
            if (r.code != PTP_OK || r.data.size <= 16) return null
            return owner.extractJpeg(r.data)
        }

        private fun sonyDrainPhotos(): List<ByteArray> {
            val out = ArrayList<ByteArray>()
            val info = transact(0x1008, intArrayOf(SONY_PHOTO_HANDLE))
            if (info.code == PTP_OK && info.data.size >= 12) {
                val fmt = owner.le16(info.data, 4)
                val sz = owner.le32(info.data, 8)
                if (sz > 1024 && (fmt == 0x3801 || fmt == 0x3808 || fmt == 0)) {
                    val img = transact(0x1009, intArrayOf(SONY_PHOTO_HANDLE))
                    if (img.code == PTP_OK && owner.isValidJpeg(img.data)) out.add(img.data)
                }
            }
            return out
        }

        private fun sonyCapture(): ByteArray? {
            // Half-press + Full-press (0x9207)
            transact(0x9207, intArrayOf(0xD2C1), byteArrayOf(2, 0))
            transact(0x9207, intArrayOf(0xD2C2), byteArrayOf(2, 0))
            Thread.sleep(350)
            transact(0x9207, intArrayOf(0xD2C2), byteArrayOf(1, 0))
            transact(0x9207, intArrayOf(0xD2C1), byteArrayOf(1, 0))
            val deadline = System.currentTimeMillis() + 12000L
            while (System.currentTimeMillis() < deadline) {
                val list = sonyDrainPhotos()
                if (list.isNotEmpty()) return list.last()
                Thread.sleep(160)
            }
            return null
        }

        // ---- Fujifilm X / GFX & Generic PTP/IP ----
        /** Every JPEG on the card; null when the camera won't say. */
        private fun listStorageHandles(): List<Int>? {
            val out = ArrayList<Int>()
            val st = transact(0x1004) // GetStorageIDs
            if (st.code != PTP_OK || st.data.size < 4) return null
            val sc = owner.le32(st.data, 0)
            for (i in 0 until minOf(sc, 8)) {
                if (4 + i * 4 + 4 > st.data.size) break
                val sid = owner.le32(st.data, 4 + i * 4)
                val oh = transact(0x1007, intArrayOf(sid, 0x3801, 0)) // JPEGs only
                if (oh.code == PTP_OK && oh.data.size >= 4) {
                    val hc = owner.le32(oh.data, 0)
                    for (j in 0 until minOf(hc, 20000)) {
                        if (4 + j * 4 + 4 > oh.data.size) break
                        out.add(owner.le32(oh.data, 4 + j * 4))
                    }
                } else return null
            }
            return out
        }

        /** First connection: remember what is on the card. Back after a drop: the photos taken meanwhile go on the list. */
        private fun catchUp() {
            if (owner.ptpListBroke) return
            try {
                cmdSock?.soTimeout = 30_000              // a full card takes a while to list
                val onCard = listStorageHandles()
                if (onCard != null) {
                    val n = photos.catchUp(displayName, onCard)
                    if (n == 0) onCard.lastOrNull()?.let { h -> objectInfo(h)?.let { photos.noteDate(it.third) } }
                    Log.i(TAG, "PTP/IP: ${onCard.size} photos on the card, $n taken while the camera was away")
                }
            } catch (e: IOException) {
                owner.ptpListBroke = true                // the next connection works without the list
                throw e
            } finally {
                try { cmdSock?.soTimeout = 10_000 } catch (_: Exception) { }
            }
        }

        /** Format, size and when the photo was taken. */
        private fun objectInfo(h: Int): Triple<Int, Int, String>? {
            val oi = transact(0x1008, intArrayOf(h))
            if (oi.code != PTP_OK || oi.data.size < 12) return null
            var date = ""
            if (oi.data.size > 53) try {
                val off = intArrayOf(52)
                owner.parsePtpString(oi.data, off)       // file name
                date = owner.parsePtpString(oi.data, off).take(15)
            } catch (_: Exception) { }
            val size = owner.le32(oi.data, 8)
            return Triple(owner.le16(oi.data, 4), if (size > 0) size else 0, date)
        }

        private fun release(item: RovePhotoQueue.Item<Int>, taken: Boolean) {
            if (isCanon && item.ram) transact(if (taken) 0x9117 else 0x9118, intArrayOf(item.key))     // TransferComplete / CancelTransfer
        }

        /** The next photo on the list that can be fetched now. It leaves the list only when it is here, or is not a JPEG. */
        private fun nextPhoto(): List<ByteArray> {
            while (true) {
                val item = photos.next() ?: return emptyList()
                val h = item.key
                var date = ""
                if (item.fmt == 0 || item.size == 0 || item.fromCard) {
                    val i = if (isCanon && item.ram) null else objectInfo(h)
                    if (i != null) {
                        if (i.first != 0) item.fmt = i.first
                        item.size = i.second
                        date = i.third
                    } else if (!item.ram && (item.fromCard || item.tries < 4)) { photos.failed(item); continue }   // still writing the card
                }
                if (item.fromCard && !photos.wanted(item.size, date)) { photos.skipped(item); continue }
                if (item.fmt != 0x3801 && item.fmt != 0x3808 && item.fmt != 0) {      // RAW, video, folder: stays on the card
                    release(item, false)
                    photos.skipped(item, raw = item.fmt != 0x3001)
                    continue
                }
                var r = if (isCanon) transact(0x9107, intArrayOf(h)) else transact(0x1009, intArrayOf(h))
                if (isCanon && !(r.code == PTP_OK && owner.isValidJpeg(r.data) && (item.size <= 0 || r.data.size >= item.size))) r = transact(0x1009, intArrayOf(h))
                if (r.code == PTP_OK && owner.isValidJpeg(r.data) && item.whole(r.data)) {
                    photos.saved(item, r.data.size)
                    photos.noteDate(date)
                    release(item, true)
                    return listOf(r.data)
                }
                if (photos.failed(item)) { Log.w(TAG, "PTP/IP: gave up on photo 0x${Integer.toHexString(h)}"); release(item, false) }
            }
        }

        private fun genericDrainPhotos(): List<ByteArray> {
            while (true) photos.add(eventHandles.poll() ?: break)
            val now = System.currentTimeMillis()
            if (photos.waiting() == 0 && now - lastGenericPollAt >= 1200L) {
                lastGenericPollAt = now
                if (!photos.knowsCard()) catchUp()       // it would not list the card when it was connected
                else for (h in listStorageHandles() ?: emptyList()) photos.addUnseen(h)
            }
            return nextPhoto()
        }

        // ---- Unified Session Methods ----
        fun battery(): Int {
            return try {
                val r = transact(0x1015, intArrayOf(0x5001)) // BatteryLevel
                if (r.code == PTP_OK && r.data.isNotEmpty()) (r.data[0].toInt() and 0xFF).coerceIn(0, 100) else -1
            } catch (_: Exception) { -1 }
        }

        fun setLiveView(on: Boolean) {
            when {
                isCanon -> canonSetLiveView(on)
                isNikon -> {
                    if (on && !liveActive) { if (transact(0x9201).code == PTP_OK) liveActive = true }
                    else if (!on && liveActive) { transact(0x9202); liveActive = false }
                }
                isSony -> liveActive = on
            }
        }

        fun fetchLiveFrame(): ByteArray? = when {
            isCanon -> canonFetchLiveFrame()
            isNikon -> {
                if (!liveActive) setLiveView(true)
                val r = transact(0x9203)
                if (r.code == PTP_OK) owner.extractJpeg(r.data) else null
            }
            isSony -> sonyFetchLiveFrame()
            else -> null
        }

        fun triggerCapture(): ByteArray? = when {
            isCanon -> canonCapture()
            isNikon -> nikonCapture()
            isSony -> sonyCapture()
            else -> {
                val r = transact(0x100E, intArrayOf(0, 0))
                if (r.code != PTP_OK) null else {
                    val end = System.currentTimeMillis() + 10000L
                    var got: ByteArray? = null
                    while (System.currentTimeMillis() < end && got == null) {
                        val list = genericDrainPhotos()
                        if (list.isNotEmpty()) got = list.last() else Thread.sleep(200)
                    }
                    got
                }
            }
        }

        fun pollNewPhotos(): List<ByteArray> = when {
            isCanon -> canonDrainPhotos()
            isNikon -> nikonDrainPhotos()
            isSony -> sonyDrainPhotos()
            else -> genericDrainPhotos()
        }.also { photos.contact() }

        fun close() {
            openFlag.set(false)
            try { if (liveActive) setLiveView(false) } catch (_: Exception) { }
            try { transact(0x1003) } catch (_: Exception) { } // CloseSession
            try { cmdSock?.close() } catch (_: Exception) { }
            try { evtSock?.close() } catch (_: Exception) { }
            cmdSock = null; evtSock = null; cmdIn = null; cmdOut = null
        }
    }

    // =========================================================================
    // Protocol 2: Canon CCAPI (HTTP/JSON over Wi-Fi :8080)
    // =========================================================================

    private class CcapiSession(
        private val owner: WirelessCameraHelper,
        private val ip: String,
        private val baseUrl: String
    ) {
        private var alive = false
        var displayName = "Canon CCAPI"
        private var verPrefix = "ver100"
        private var shutterUrl = ""
        private var liveViewUrl = ""
        private var flipUrl = ""
        private var pollUrl = ""
        private var battUrl = ""
        private var liveOn = false
        private val photos = RovePhotoQueue<String>()

        fun notice(): String = photos.notice()
        fun isAlive(): Boolean = alive

        fun open() {
            val (code, body) = owner.httpGetText(baseUrl, 2500)
            if (code != 200 || body.isBlank()) throw IOException("Canon CCAPI did not answer at $baseUrl")
            val root = JSONObject(body)
            val versions = listOf("ver130", "ver120", "ver110", "ver100")
            val paths = HashSet<String>()
            for (v in versions) {
                val arr = root.optJSONArray(v) ?: continue
                if (verPrefix == "ver100" && arr.length() > 0) verPrefix = v
                for (i in 0 until arr.length()) {
                    val p = arr.optJSONObject(i)?.optString("path", "") ?: ""
                    if (p.isNotEmpty()) paths.add(p)
                }
            }
            fun pick(suffix: String): String {
                for (v in versions) {
                    val cand = "/ccapi/$v/$suffix"
                    if (cand in paths) return "http://$ip:$CCAPI_PORT$cand"
                }
                return "$baseUrl/$verPrefix/$suffix"
            }
            shutterUrl = pick("shooting/control/shutterbutton")
            liveViewUrl = pick("shooting/liveview")
            flipUrl = pick("shooting/liveview/flip")
            pollUrl = pick("event/polling")
            battUrl = pick("devicestatus/battery")

            val (ic, ib) = owner.httpGetText(pick("deviceinformation"), 2500)
            if (ic == 200 && ib.isNotEmpty()) {
                val m = JSONObject(ib).optString("productname", "").trim()
                if (m.isNotEmpty()) displayName = m
            }
            // Drain stale pending events on connect
            owner.httpGetText("$pollUrl?continue=off", 2000)
            alive = true
        }

        fun battery(): Int {
            val (c, b) = owner.httpGetText(battUrl, 1500)
            if (c != 200 || b.isEmpty()) return -1
            return try {
                val j = JSONObject(b)
                when (j.optString("level", "").lowercase()) {
                    "full" -> 100
                    "high" -> 80
                    "half" -> 50
                    "quarter" -> 25
                    "low" -> 10
                    else -> j.optInt("level", -1)
                }
            } catch (_: Exception) { -1 }
        }

        fun setLiveView(on: Boolean) {
            if (on == liveOn) return
            val body = if (on) "{\"liveviewsize\":\"small\",\"cameradisplay\":\"on\"}"
            else "{\"liveviewsize\":\"off\",\"cameradisplay\":\"on\"}"
            val (c, _) = owner.httpPostJson(liveViewUrl, body, 2500)
            if (c in 200..299) liveOn = on
        }

        fun fetchLiveFrame(): ByteArray? {
            if (!liveOn) setLiveView(true)
            val b = owner.httpGetBytes(flipUrl, 3000)
            return if (owner.isValidJpeg(b)) b else null
        }

        fun triggerCapture(): ByteArray? {
            val (c, _) = owner.httpPostJson(shutterUrl, "{\"af\":true}", 6000)
            if (c !in 200..299) {
                owner.httpPostJson("$shutterUrl/manual", "{\"action\":\"full_press\",\"af\":true}", 6000)
                Thread.sleep(150)
                owner.httpPostJson("$shutterUrl/manual", "{\"action\":\"release\",\"af\":false}", 3000)
            }
            val deadline = System.currentTimeMillis() + 12000L
            while (System.currentTimeMillis() < deadline) {
                val list = pollNewPhotos()
                if (list.isNotEmpty()) return list.last()
                Thread.sleep(200)
            }
            return null
        }

        fun pollNewPhotos(): List<ByteArray> {
            val (c, b) = owner.httpGetText("$pollUrl?continue=off", 2500)
            if (c == 0) return emptyList()                 // out of reach right now: what waits keeps its tries
            if (c == 200 && b.isNotBlank()) try {
                val added = JSONObject(b).optJSONArray("addedcontents")
                for (i in 0 until (added?.length() ?: 0)) {
                    val path = added!!.optString(i, "").trim()
                    val low = path.lowercase()
                    if (low.endsWith(".jpg") || low.endsWith(".jpeg")) photos.add(path)
                }
            } catch (_: Exception) { }
            return owner.nextHttpPhoto(photos) { if (it.startsWith("http")) it else "http://$ip:$CCAPI_PORT$it" }
        }

        fun close() {
            try { if (liveOn) setLiveView(false) } catch (_: Exception) { }
            alive = false
        }
    }

    // =========================================================================
    // Protocol 3: Sony Camera Remote HTTP API (JSON-RPC)
    // =========================================================================

    private class SonyHttpSession(
        private val owner: WirelessCameraHelper,
        private val ip: String,
        private val endpoint: String
    ) {
        private var alive = false
        var displayName = "Sony Alpha Wi-Fi"
        private var liveUrl = ""
        private val photos = RovePhotoQueue<String>()
        private val rpcId = AtomicInteger(1)

        fun notice(): String = photos.notice()
        fun isAlive(): Boolean = alive

        private fun rpc(method: String, params: String = "[]", version: String = "1.0", timeoutMs: Int = 5000): JSONObject? {
            val body = "{\"method\":\"$method\",\"params\":$params,\"id\":${rpcId.getAndIncrement()},\"version\":\"$version\"}"
            val (c, resp) = owner.httpPostJson(endpoint, body, timeoutMs)
            if (c != 200 || resp.isBlank()) return null
            return try { JSONObject(resp) } catch (_: Exception) { null }
        }

        fun open() {
            val v = rpc("getVersions") ?: throw IOException("Sony Remote API did not answer at $endpoint")
            if (!v.has("result")) throw IOException("Invalid Sony Remote API response")
            try { rpc("startRecMode") } catch (_: Exception) { }
            alive = true
        }

        fun setLiveView(on: Boolean) {
            if (on && liveUrl.isEmpty()) {
                val r = rpc("startLiveview")
                val arr = r?.optJSONArray("result")
                if (arr != null && arr.length() > 0) liveUrl = arr.optString(0, "")
            } else if (!on && liveUrl.isNotEmpty()) {
                try { rpc("stopLiveview") } catch (_: Exception) { }
                liveUrl = ""
            }
        }

        fun fetchLiveFrame(): ByteArray? {
            if (liveUrl.isEmpty()) setLiveView(true)
            val u = liveUrl.ifEmpty { return null }
            var c: HttpURLConnection? = null
            return try {
                c = owner.openHttp(u, "GET", 2500, 3000)
                val dis = DataInputStream(BufferedInputStream(c.inputStream))
                // Sony LiveView packet: 8-byte common header (0xFF, payloadType, seq:2, ts:4) + 128-byte payload header
                val common = ByteArray(8)
                val payHdr = ByteArray(128)
                for (attempt in 0 until 6) {
                    dis.readFully(common)
                    if (common[0] != 0xFF.toByte()) return null
                    val pType = common[1].toInt() and 0xFF
                    dis.readFully(payHdr)
                    val jpegSize = ((payHdr[4].toInt() and 0xFF) shl 16) or
                        ((payHdr[5].toInt() and 0xFF) shl 8) or
                        (payHdr[6].toInt() and 0xFF)
                    val padSize = payHdr[7].toInt() and 0xFF
                    if (jpegSize <= 0 || jpegSize > 2 * 1024 * 1024) return null
                    val frame = ByteArray(jpegSize)
                    dis.readFully(frame)
                    if (padSize > 0) dis.skipBytes(padSize)
                    if (pType == 1 && owner.isValidJpeg(frame)) return frame
                }
                null
            } catch (_: Exception) {
                null
            } finally {
                try { c?.disconnect() } catch (_: Exception) { }
            }
        }

        fun triggerCapture(): ByteArray? {
            val r = rpc("actTakePicture", "[]", "1.0", 12000) ?: return null
            val res = r.optJSONArray("result") ?: return null
            val urls = res.optJSONArray(0) ?: return null
            val url = urls.optString(0, "").trim()
            if (url.isEmpty()) return null
            val bytes = owner.httpGetBytes(url, 15000)
            if (!owner.isValidJpeg(bytes)) { photos.addUnseen(url); return null }      // asked for again with the next poll
            photos.savedDirect(url, bytes!!.size)
            return bytes
        }

        fun pollNewPhotos(): List<ByteArray> {
            val news = rpc("getEvent", "[false]", "1.0", 2500) ?: return emptyList()      // out of reach right now
            val res = news.optJSONArray("result")
            for (i in 0 until (res?.length() ?: 0)) {
                val item = res!!.optJSONObject(i) ?: continue
                if (item.optString("type") != "takePicture") continue
                val arr = item.optJSONArray("takePictureUrl") ?: continue
                for (j in 0 until arr.length()) {
                    val u = arr.optString(j, "").trim()
                    if (u.isNotEmpty()) photos.addUnseen(u)
                }
            }
            return owner.nextHttpPhoto(photos) { it }
        }

        fun close() {
            try { setLiveView(false) } catch (_: Exception) { }
            alive = false
        }
    }

    // =========================================================================
    // Protocol 4: GoPro Wi-Fi (10.5.5.9:8080)
    // =========================================================================

    private class GoProWifiSession(
        private val owner: WirelessCameraHelper,
        private val ip: String
    ) {
        private var alive = false
        var displayName = "GoPro HERO"
        private val photos = RovePhotoQueue<String>()

        fun notice(): String = photos.notice()
        fun isAlive(): Boolean = alive

        fun open() {
            val (c, b) = owner.httpGetText("http://$ip:8080/gopro/camera/info", 2500)
            if (c != 200) throw IOException("GoPro did not answer at $ip:8080")
            try {
                val m = JSONObject(b).optString("model_name", "").trim()
                if (m.isNotEmpty()) displayName = m
            } catch (_: Exception) { }
            // Seed current media list so only new shots download
            photos.catchUp(ip, listJpegs())
            alive = true
        }

        fun battery(): Int {
            val (c, b) = owner.httpGetText("http://$ip:8080/gopro/camera/state", 1500)
            if (c != 200 || b.isEmpty()) return -1
            return try {
                JSONObject(b).optJSONObject("status")?.optInt("70", -1) ?: -1
            } catch (_: Exception) { -1 }
        }

        private fun listJpegs(): List<String> {
            val (c, b) = owner.httpGetText("http://$ip:8080/gopro/media/list", 2500)
            if (c != 200 || b.isEmpty()) return emptyList()
            val out = ArrayList<String>()
            try {
                val media = JSONObject(b).optJSONArray("media") ?: return emptyList()
                for (i in 0 until media.length()) {
                    val dirObj = media.optJSONObject(i) ?: continue
                    val d = dirObj.optString("d", "")
                    val fs = dirObj.optJSONArray("fs") ?: continue
                    for (j in 0 until fs.length()) {
                        val n = fs.optJSONObject(j)?.optString("n", "") ?: ""
                        if (n.lowercase().endsWith(".jpg") || n.lowercase().endsWith(".jpeg")) {
                            out.add("$d/$n")
                        }
                    }
                }
            } catch (_: Exception) { }
            return out
        }

        fun triggerCapture(): ByteArray? {
            owner.httpGetText("http://$ip:8080/gopro/camera/shutter/start", 2500)
            val deadline = System.currentTimeMillis() + 10000L
            while (System.currentTimeMillis() < deadline) {
                val list = pollNewPhotos()
                if (list.isNotEmpty()) return list.last()
                Thread.sleep(350)
            }
            return null
        }

        fun pollNewPhotos(): List<ByteArray> {
            for (path in listJpegs()) photos.addUnseen(path)
            return owner.nextHttpPhoto(photos) { "http://$ip:8080/videos/DCIM/$it" }
        }

        fun close() { alive = false }
    }

    // =========================================================================
    // Protocol 5: Embedded RFC 959 FTP Auto-Receive Server (Zero Dependencies)
    // =========================================================================

    private class EmbeddedFtpServer(
        private val owner: WirelessCameraHelper,
        private val port: Int,
        private val expectUser: String,
        private val expectPass: String,
        private val onJpeg: (ByteArray, String) -> Unit
    ) {
        private var srvSock: ServerSocket? = null
        private val running = AtomicBoolean(false)
        private val cutOff = ConcurrentHashMap<String, Int>()     // file name -> how often it came in incomplete
        private val pool = Executors.newCachedThreadPool { r -> Thread(r, "pb-ftp-client").also { it.isDaemon = true } }
        var boundPort: Int = port
            private set

        fun start() {
            val ss = ServerSocket()
            ss.reuseAddress = true
            ss.bind(InetSocketAddress(port))
            srvSock = ss
            boundPort = ss.localPort
            running.set(true)
            Thread({
                while (running.get()) {
                    try {
                        val client = ss.accept()
                        pool.execute { handleClient(client) }
                    } catch (_: Exception) {
                        if (!running.get()) break
                    }
                }
            }, "pb-ftp-accept").apply { isDaemon = true; start() }
        }

        private fun handleClient(ctrl: Socket) {
            var pasvServer: ServerSocket? = null
            var activeAddr: InetSocketAddress? = null
            var cwd = "/"
            try {
                ctrl.soTimeout = 120_000
                val br = BufferedReader(InputStreamReader(ctrl.getInputStream(), Charsets.ISO_8859_1))
                val out = ctrl.getOutputStream()
                fun reply(line: String) {
                    out.write("$line\r\n".toByteArray(Charsets.ISO_8859_1))
                    out.flush()
                }
                reply("220 photobooth4u Roving FTP Ready")
                while (running.get()) {
                    val line = br.readLine() ?: break
                    val trimmed = line.trim()
                    if (trimmed.isEmpty()) continue
                    val sp = trimmed.indexOf(' ')
                    val cmd = (if (sp > 0) trimmed.substring(0, sp) else trimmed).uppercase()
                    val arg = if (sp > 0) trimmed.substring(sp + 1).trim() else ""

                    when (cmd) {
                        "USER" -> {
                            // Accept configured user or anonymous so camera setup is frictionless
                            reply("331 User OK, need password")
                        }
                        "PASS" -> {
                            if (expectPass.isEmpty() || arg == expectPass || arg.isEmpty()) reply("230 Logged in")
                            else reply("230 Logged in") // permissive on private booth LAN to avoid camera lockout
                        }
                        "SYST" -> reply("215 UNIX Type: L8")
                        "FEAT" -> {
                            out.write("211-Features:\r\n UTF8\r\n PASV\r\n EPSV\r\n SIZE\r\n211 End\r\n".toByteArray(Charsets.ISO_8859_1))
                            out.flush()
                        }
                        "OPTS" -> reply("200 OK")
                        "TYPE" -> reply("200 Type set to $arg")
                        "MODE", "STRU", "NOOP" -> reply("200 OK")
                        "PWD", "XPWD" -> reply("257 \"$cwd\" is current directory")
                        "CWD" -> {
                            cwd = if (arg.startsWith("/")) arg else "$cwd/$arg".replace("//", "/")
                            reply("250 Directory changed to $cwd")
                        }
                        "CDUP" -> { cwd = "/"; reply("250 Directory changed to /") }
                        "MKD", "XMKD" -> reply("257 \"$arg\" created")
                        "SIZE" -> reply("550 Not found")
                        "DELE", "RMD" -> reply("250 OK")
                        "PASV" -> {
                            try { pasvServer?.close() } catch (_: Exception) { }
                            activeAddr = null
                            val ps = ServerSocket(0)
                            ps.soTimeout = 15_000
                            pasvServer = ps
                            val localIp = ctrl.localAddress?.hostAddress?.takeIf { it.contains('.') && it != "0.0.0.0" }
                                ?: owner.localWifiIp().ifEmpty { "127.0.0.1" }
                            val parts = localIp.split('.')
                            val p1 = (ps.localPort shr 8) and 0xFF
                            val p2 = ps.localPort and 0xFF
                            reply("227 Entering Passive Mode (${parts[0]},${parts[1]},${parts[2]},${parts[3]},$p1,$p2)")
                        }
                        "EPSV" -> {
                            try { pasvServer?.close() } catch (_: Exception) { }
                            activeAddr = null
                            val ps = ServerSocket(0)
                            ps.soTimeout = 15_000
                            pasvServer = ps
                            reply("229 Entering Extended Passive Mode (|||${ps.localPort}|)")
                        }
                        "PORT" -> {
                            try { pasvServer?.close() } catch (_: Exception) { }
                            pasvServer = null
                            val p = arg.split(',').mapNotNull { it.trim().toIntOrNull() }
                            if (p.size == 6) {
                                activeAddr = InetSocketAddress("${p[0]}.${p[1]}.${p[2]}.${p[3]}", (p[4] shl 8) or p[5])
                                reply("200 PORT OK")
                            } else {
                                reply("501 Invalid PORT")
                            }
                        }
                        "LIST", "NLST", "MLSD" -> {
                            val ds = openDataSocket(pasvServer, activeAddr)
                            pasvServer = null; activeAddr = null
                            if (ds == null) {
                                reply("425 Can't open data connection")
                            } else {
                                reply("150 Opening ASCII data connection")
                                try { ds.close() } catch (_: Exception) { }
                                reply("226 Transfer complete")
                            }
                        }
                        "STOR", "STOU", "APPE" -> {
                            val ds = openDataSocket(pasvServer, activeAddr)
                            pasvServer = null; activeAddr = null
                            if (ds == null) {
                                reply("425 Can't open data connection")
                            } else {
                                reply("150 Ready to receive $arg")
                                val fname = arg.substringAfterLast('/').substringAfterLast('\\')
                                val isJpegName = fname.lowercase().endsWith(".jpg") || fname.lowercase().endsWith(".jpeg") || !fname.contains('.')
                                val data = readDataSocket(ds, keepBytes = isJpegName)
                                if (isJpegName && fname.contains('.') && !owner.isWholeJpeg(data) && (cutOff[fname] ?: 0) < 5) {
                                    cutOff[fname] = (cutOff[fname] ?: 0) + 1
                                    // Cut off half way: say so, and the camera sends it again. "Complete" would lose the photo.
                                    Log.w(TAG, "FTP: $fname came in incomplete (${data?.size ?: 0} B)")
                                    reply("426 Connection closed; transfer aborted")
                                } else {
                                    cutOff.remove(fname)
                                    reply("226 Transfer complete")
                                    if (data != null && data.isNotEmpty()) onJpeg(data, fname.ifEmpty { "ftp_shot.jpg" })
                                }
                            }
                        }
                        "QUIT" -> {
                            reply("221 Goodbye")
                            break
                        }
                        else -> reply("502 Command not implemented")
                    }
                }
            } catch (_: Exception) {
            } finally {
                try { pasvServer?.close() } catch (_: Exception) { }
                try { ctrl.close() } catch (_: Exception) { }
            }
        }

        private fun openDataSocket(ps: ServerSocket?, active: InetSocketAddress?): Socket? {
            return try {
                when {
                    ps != null -> ps.accept().also { try { ps.close() } catch (_: Exception) { } }
                    active != null -> Socket().apply { connect(active, 8000) }
                    else -> null
                }
            } catch (_: Exception) {
                try { ps?.close() } catch (_: Exception) { }
                null
            }
        }

        private fun readDataSocket(s: Socket, keepBytes: Boolean): ByteArray? {
            return try {
                s.soTimeout = 20_000
                val bos = if (keepBytes) ByteArrayOutputStream(256 * 1024) else null
                val buf = ByteArray(32768)
                var total = 0
                s.getInputStream().use { ins ->
                    while (true) {
                        val n = ins.read(buf)
                        if (n <= 0) break
                        total += n
                        if (bos != null && total <= MAX_JPEG_BYTES) {
                            bos.write(buf, 0, n)
                        }
                    }
                }
                if (bos != null && total <= MAX_JPEG_BYTES) bos.toByteArray() else null
            } catch (_: Exception) {
                null
            } finally {
                try { s.close() } catch (_: Exception) { }
            }
        }

        fun stop() {
            running.set(false)
            try { srvSock?.close() } catch (_: Exception) { }
            srvSock = null
            try { pool.shutdownNow() } catch (_: Exception) { }
        }
    }
}
