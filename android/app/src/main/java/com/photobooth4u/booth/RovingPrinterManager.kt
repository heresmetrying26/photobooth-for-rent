package com.photobooth4u.booth

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.media.ExifInterface
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.util.Base64
import android.util.Log
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.URL
import java.util.Collections
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

/**
 * RovingPrinterManager — Unified auto-discover & auto-connect printer engine for Android Photoman Roving.
 *
 * Compatible with ALL printers supported by photobooth4u:
 *   1. Wi-Fi & Wi-Fi Direct (via [NetPrintBridge]):
 *        Epson EcoTank L8050 / L18050 / L3250 / L3256 / L3150 / ET-8500 / PM-520 (ESC/P-R LPD:515, Raw:9100, IPP:631, Wi-Fi Direct 192.168.223.1),
 *        Canon SELPHY CP1500 / CP1300 / CP1200 / CP1000 / CP910 / QX10 (IPP:631 full-bleed + idle wait),
 *        Canon PIXMA & MegaTank, HP Smart Tank / ENVY, Brother, Liene Amber, DNP WCM Plus, AirPrint/Mopria, Network Thermal :9100
 *   2. Direct USB OTG (via [NetPrintBridge]):
 *        DNP DS-RX1 / DS620 / DS40, Epson L8050 / L3210 / L3250 / L3276, Canon SELPHY, Canon G-series, Thermal 58/80mm
 *   3. Bluetooth Thermal SPP & BLE (via [BTBridge] + [ReceiptRaster]):
 *        Vozy G80 / MP210 / P50, Xprinter, Epson TM, Star TSP143, Rongta, Munbyn, Goojprt, HOIN, PeriPage, Phomemo
 *   4. Offline Laptop Print Station (UDP :47776 auto-discovery + /lan-station endpoints):
 *        ALL Windows & Mac driver printers — DNP, HiTi, Citizen, Mitsubishi, Sinfonia, Fujifilm ASK, Kodak, Canon, Epson, Thermal
 *   5. Laptop Photographer Desk (/send/<token>/rove-cmd):
 *        Frames + QR + prints on the laptop Desk with synced templates & Favorites
 */
class RovingPrinterManager(private val activity: Activity) {

    companion object {
        private const val TAG = "RovingPrinter"
        private const val PREFS = "photobooth_roving_print"
        private const val KEY_TARGET_ID = "selected_target_id"
        private const val KEY_TARGET_NAME = "selected_target_name"
        private const val KEY_TARGET_KIND = "selected_target_kind"
        private const val KEY_TARGET_ADDR = "selected_target_addr"
        private const val KEY_TARGET_PICKED = "selected_target_picked"
        private const val KEY_STATION_HOST = "station_host"
        private const val KEY_STATION_PORT = "station_port"
        private const val KEY_STATION_PIN = "station_pin"
        private const val KEY_STATION_NAME = "station_hostname"
        private const val KEY_STATION_PRINTER = "station_printer"
        private const val KEY_AUTO_PRINT = "auto_print_on"
        private const val KEY_PAPER_KEY = "paper_size_key"
        private const val KEY_COPIES = "default_copies"
        private const val KEY_OVERLAY_PATH = "active_overlay_path"
        private const val KEY_HOLD_QUEUE = "hold_queue_manual"

        const val DISCOVERY_UDP_PORT = 47776
        const val DISCOVERY_MAGIC = "PB4U_DISCOVER_V1"
        val STATION_PORTS = intArrayOf(47777, 47778, 47779, 47787, 47797)
        val WIFI_DIRECT_IPS = listOf(
            "192.168.223.1",   // Epson / HP Wi-Fi Direct (L8050, L3250, ET-8500, PM-520...)
            "192.168.118.1",   // Brother Wi-Fi Direct
            "192.168.18.1",    // Canon SELPHY Direct AP
            "192.168.0.1",     // Canon SELPHY / Brother / HP Direct AP
            "192.168.1.1"      // Generic Wi-Fi Direct / DNP WCM Plus AP
        )
    }

    enum class TargetKind {
        WIFI_DIRECT, WIFI_LAN, USB_DIRECT, BLUETOOTH, LAPTOP_STATION, LAPTOP_DESK
    }

    data class PaperSize(
        val key: String,
        val label: String,
        val widthMm: Double,
        val heightMm: Double,
        val twoUp: Boolean = false,
        val isReceipt: Boolean = false
    )

    val paperSizes: List<PaperSize> = listOf(
        PaperSize("4x6", "4×6 (4R)", 101.6, 152.4),
        PaperSize("2x6", "2×6 Strips (2-up)", 101.6, 152.4, twoUp = true),
        PaperSize("selphy", "SELPHY 4×6 (100×148)", 100.0, 148.0),
        PaperSize("3.5x5", "3.5×5 (3R)", 88.9, 127.0),
        PaperSize("5x7", "5×7 (5R)", 127.0, 177.8),
        PaperSize("a4", "A4", 210.0, 297.0),
        PaperSize("80mm", "80mm Thermal", 80.0, 200.0, isReceipt = true),
        PaperSize("58mm", "58mm Thermal", 58.0, 160.0, isReceipt = true)
    )

    data class PrinterTarget(
        val id: String,
        val name: String,
        val kind: TargetKind,
        val address: String,                 // IP, "usb:...", BT MAC, or "http://ip:port"
        val subPrinterName: String = "",     // Printer name on Laptop Print Station / Desk
        val hostName: String = "",           // Laptop hostname for IP-change auto-reconnect
        val isThermal: Boolean = false,
        val isWifiDirect: Boolean = false,
        val needsPin: Boolean = false
    ) {
        fun badge(): String = when (kind) {
            TargetKind.WIFI_DIRECT -> "Wi-Fi Direct"
            TargetKind.WIFI_LAN -> "Wi-Fi"
            TargetKind.USB_DIRECT -> "USB"
            TargetKind.BLUETOOTH -> "Bluetooth"
            TargetKind.LAPTOP_STATION -> if (needsPin) "Laptop · PIN needed" else "Laptop Print Station"
            TargetKind.LAPTOP_DESK -> "Laptop Desk"
        }
    }

    data class DiscoveredLaptop(
        val ip: String,
        val port: Int,
        val host: String,
        val kind: String,
        val stationEnabled: Boolean,
        val stationMode: String,
        val printers: List<String>,
        val deskEnabled: Boolean,
        val deskPrinter: String,
        val deskAutoPrint: Boolean
    )

    enum class JobStatus { QUEUED, PRINTING, DONE, FAILED }

    data class PrintJob(
        val id: String = UUID.randomUUID().toString().take(8),
        val sourceFile: File,
        val label: String,
        val target: PrinterTarget,
        val paperKey: String,
        val copies: Int,
        val brightness: Int,
        val overlayPath: String,
        val createdAt: Long = System.currentTimeMillis(),
        @Volatile var status: JobStatus = JobStatus.QUEUED,
        @Volatile var error: String = "",
        val deskPhotoId: Int = 0,
        val edit: PhotoEdit = PhotoEdit(exposure = brightness)
    )

    val netBridge = NetPrintBridge(activity, null)
    val btBridge = BTBridge(activity, null)

    private val cm: ConnectivityManager? = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    private val scanExec: ExecutorService = Executors.newSingleThreadExecutor { r -> Thread(r, "pb-rove-prscan").also { it.isDaemon = true } }
    private val manualExec: ExecutorService = Executors.newCachedThreadPool { r -> Thread(r, "pb-rove-manual").also { it.isDaemon = true } }
    private val usbExec: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "pb-rove-usb").also { it.isDaemon = true } }
    private var usbWatch: BroadcastReceiver? = null
    private val selectLock = Any()
    private val printExec: ExecutorService = Executors.newSingleThreadExecutor { r -> Thread(r, "pb-rove-print").also { it.isDaemon = true } }

    // Fast in-memory preview caches (prevents re-decoding huge 24MP JPEGs / 50MP PNG overlays during swipes & sliders)
    private val overlayCacheLock = Any()
    private var cachedOvPreviewPath: String = ""
    private var cachedOvPreviewBmp: Bitmap? = null
    private val basePreviewCache = object : android.util.LruCache<String, Bitmap>(16 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = maxOf(1, value.byteCount / 1024)
    }

    private val targetsMap = ConcurrentHashMap<String, PrinterTarget>()
    private val laptopsMap = ConcurrentHashMap<String, DiscoveredLaptop>()
    val printQueue = CopyOnWriteArrayList<PrintJob>()

    private val scanningFlag = AtomicBoolean(false)
    private val drainingFlag = AtomicBoolean(false)

    @Volatile var activeTarget: PrinterTarget? = null
        private set
    @Volatile private var activePicked = false      // the person tapped this printer; false = the app chose it
    @Volatile var autoPrintEnabled: Boolean = false
    @Volatile var holdQueueManual: Boolean = false
    @Volatile var activePaperKey: String = "4x6"
    @Volatile var defaultCopies: Int = 1
    @Volatile var activeOverlayPath: String = ""

    // Saved Laptop Print Station pairing
    @Volatile var stationHost: String = ""
    @Volatile var stationPort: Int = 47777
    @Volatile var stationPin: String = ""
    @Volatile var stationHostname: String = ""
    @Volatile var stationPrinter: String = ""

    // Active Laptop Photographer Desk pairing (updated by RovingBridgeActivity)
    @Volatile var deskUrl: String = ""
    @Volatile var deskPrinterName: String = ""
    @Volatile var deskPrinters: List<String> = emptyList()

    var onStateChanged: (() -> Unit)? = null
    var onPrintToast: ((String) -> Unit)? = null

    init {
        loadPrefs()
        registerUsbWatch()
    }

    private fun loadPrefs() {
        val p = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        stationHost = p.getString(KEY_STATION_HOST, "") ?: ""
        stationPort = p.getInt(KEY_STATION_PORT, 47777)
        stationPin = p.getString(KEY_STATION_PIN, "") ?: ""
        stationHostname = p.getString(KEY_STATION_NAME, "") ?: ""
        stationPrinter = p.getString(KEY_STATION_PRINTER, "") ?: ""
        autoPrintEnabled = p.getBoolean(KEY_AUTO_PRINT, false)
        holdQueueManual = p.getBoolean(KEY_HOLD_QUEUE, false)
        activePaperKey = p.getString(KEY_PAPER_KEY, "4x6") ?: "4x6"
        defaultCopies = p.getInt(KEY_COPIES, 1).coerceIn(1, 10)
        activeOverlayPath = p.getString(KEY_OVERLAY_PATH, "") ?: ""
        if (activeOverlayPath.isNotEmpty() && !File(activeOverlayPath).exists()) {
            activeOverlayPath = ""
        }
        // Restore remembered direct printer target immediately so it shows ready
        val savedId = p.getString(KEY_TARGET_ID, "") ?: ""
        val savedName = p.getString(KEY_TARGET_NAME, "") ?: ""
        val savedKindStr = p.getString(KEY_TARGET_KIND, "") ?: ""
        val savedAddr = p.getString(KEY_TARGET_ADDR, "") ?: ""
        if (savedId.isNotEmpty() && savedName.isNotEmpty() && savedKindStr.isNotEmpty()) {
            val k = try { TargetKind.valueOf(savedKindStr) } catch (_: Exception) { null }
            if (k != null) {
                activePicked = p.getBoolean(KEY_TARGET_PICKED, false)
                activeTarget = PrinterTarget(
                    id = savedId,
                    name = savedName,
                    kind = k,
                    address = savedAddr,
                    subPrinterName = if (k == TargetKind.LAPTOP_STATION) stationPrinter else "",
                    hostName = stationHostname,
                    isThermal = looksThermal(savedName),
                    isWifiDirect = k == TargetKind.WIFI_DIRECT
                )
            }
        }
    }

    fun savePrefs() {
        val ed = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_STATION_HOST, stationHost)
            .putInt(KEY_STATION_PORT, stationPort)
            .putString(KEY_STATION_PIN, stationPin)
            .putString(KEY_STATION_NAME, stationHostname)
            .putString(KEY_STATION_PRINTER, stationPrinter)
            .putBoolean(KEY_AUTO_PRINT, autoPrintEnabled)
            .putBoolean(KEY_HOLD_QUEUE, holdQueueManual)
            .putString(KEY_PAPER_KEY, activePaperKey)
            .putInt(KEY_COPIES, defaultCopies)
            .putString(KEY_OVERLAY_PATH, activeOverlayPath)
        val t = activeTarget
        if (t != null) {
            ed.putString(KEY_TARGET_ID, t.id)
                .putString(KEY_TARGET_NAME, t.name)
                .putString(KEY_TARGET_KIND, t.kind.name)
                .putString(KEY_TARGET_ADDR, t.address)
                .putBoolean(KEY_TARGET_PICKED, activePicked)
        } else {
            ed.remove(KEY_TARGET_ID).remove(KEY_TARGET_NAME).remove(KEY_TARGET_KIND).remove(KEY_TARGET_ADDR).remove(KEY_TARGET_PICKED)
        }
        ed.apply()
    }

    fun paperFor(key: String): PaperSize = paperSizes.firstOrNull { it.key == key } ?: paperSizes.first()

    fun isScanning(): Boolean = scanningFlag.get()

    fun getDiscoveredTargets(): List<PrinterTarget> =
        targetsMap.values.sortedWith(compareBy({ it.kind.ordinal }, { it.name.lowercase() }))

    fun getDiscoveredLaptops(): List<DiscoveredLaptop> =
        laptopsMap.values.sortedBy { it.host.lowercase() }

    fun pendingQueueCount(): Int = printQueue.count { it.status == JobStatus.QUEUED || it.status == JobStatus.PRINTING }

    fun failedQueueCount(): Int = printQueue.count { it.status == JobStatus.FAILED }

    fun retryAllFailed() {
        var any = false
        for (j in printQueue) {
            if (j.status == JobStatus.FAILED) {
                j.status = JobStatus.QUEUED
                j.error = ""
                any = true
            }
        }
        if (any) {
            notifyChanged()
            drainQueue()
        }
    }

    /** The person chose this printer. */
    fun selectTarget(target: PrinterTarget?) = synchronized(selectLock) { applyTarget(target, picked = target != null) }

    private fun applyTarget(target: PrinterTarget?, picked: Boolean, keepPaper: Boolean = false) {
        activeTarget = target
        activePicked = picked
        if (target != null) {
            if (target.kind == TargetKind.LAPTOP_STATION) {
                if (target.subPrinterName.isNotEmpty()) stationPrinter = target.subPrinterName
                if (target.hostName.isNotEmpty()) stationHostname = target.hostName
            }
            // Auto-pick best paper size for thermal / SELPHY printers
            if (keepPaper) {
                // same printer as before: leave the paper the person set
            } else if (target.isThermal && !paperFor(activePaperKey).isReceipt) {
                activePaperKey = if (target.name.contains("58") || target.name.contains("MP210", true) || target.name.contains("P50", true)) "58mm" else "80mm"
            } else if (!target.isThermal && paperFor(activePaperKey).isReceipt) {
                activePaperKey = if (target.name.contains("SELPHY", true) || target.name.contains("CP1500", true) || target.name.contains("CP1300", true)) "selphy" else "4x6"
            }
        }
        savePrefs()
        notifyChanged()
    }

    /** Updates Photographer Desk printer info synced from /rove-state. */
    fun updateDeskInfo(url: String, printerName: String, printers: List<String>) {
        deskUrl = url
        deskPrinterName = printerName
        deskPrinters = printers
        if (url.isNotEmpty()) {
            val label = if (printerName.isNotEmpty()) "Desk · $printerName" else "Laptop Photographer Desk"
            val t = PrinterTarget(
                id = "desk:primary",
                name = label,
                kind = TargetKind.LAPTOP_DESK,
                address = url,
                subPrinterName = printerName,
                isThermal = looksThermal(printerName)
            )
            targetsMap[t.id] = t
            if (activeTarget == null) {
                synchronized(selectLock) { if (activeTarget == null) applyTarget(t, picked = false) }
            } else if (activeTarget?.kind == TargetKind.LAPTOP_DESK) {
                activeTarget = t
                notifyChanged()
            }
        }
    }

    /** Pairs with a Laptop Print Station via IP + port + 6-digit PIN (or parsed QR pb4u://lan-station?...). */
    fun pairLaptopStation(host: String, port: Int, pin: String, onResult: (Boolean, String, List<String>) -> Unit) {
        val cleanHost = host.trim()
        val cleanPin = pin.trim()
        val usePort = if (port > 0) port else 47777
        manualExec.execute {
            try {
                val (code, body) = lanGet("http://$cleanHost:$usePort/lan-station/status?refresh=1", cleanPin, 4500)
                if (code == 401) {
                    onResult(false, "Wrong 6-digit PIN for $cleanHost", emptyList())
                    return@execute
                }
                if (code != 200 || body.isBlank()) {
                    onResult(false, "Could not connect to Laptop Print Station at $cleanHost:$usePort", emptyList())
                    return@execute
                }
                val j = JSONObject(body)
                if (!j.optBoolean("ok")) {
                    onResult(false, j.optString("error", "Print Station rejected connection"), emptyList())
                    return@execute
                }
                val arr = j.optJSONArray("printers") ?: JSONArray()
                val list = ArrayList<String>()
                for (i in 0 until arr.length()) {
                    val nm = arr.optString(i, "").trim()
                    if (nm.isNotEmpty()) list.add(nm)
                }
                val hname = j.optString("host", cleanHost)
                stationHost = cleanHost
                stationPort = usePort
                stationPin = cleanPin
                stationHostname = hname
                if (list.isNotEmpty() && (stationPrinter.isEmpty() || stationPrinter !in list)) {
                    stationPrinter = list.first()
                }
                registerStationPrinters(cleanHost, usePort, hname, list, needsPin = false)
                if (list.isNotEmpty()) {
                    val chosen = targetsMap["station:$cleanHost:$usePort:${stationPrinter}"]
                        ?: targetsMap.values.firstOrNull { it.kind == TargetKind.LAPTOP_STATION && !it.needsPin }
                    if (chosen != null) selectTarget(chosen)
                }
                savePrefs()
                onResult(true, "Connected to $hname (${list.size} printer(s))", list)
            } catch (e: Exception) {
                onResult(false, "Connection error: ${e.message}", emptyList())
            }
        }
    }

    /** Parses a Laptop Print Station QR payload: pb4u://lan-station?host=...&port=...&pin=... */
    fun tryHandleStationQr(raw: String, onResult: (Boolean, String) -> Unit): Boolean {
        if (!raw.startsWith("pb4u://lan-station", ignoreCase = true)) return false
        return try {
            val uri = android.net.Uri.parse(raw)
            val host = uri.getQueryParameter("host")
                ?: uri.getQueryParameter("ips")?.split(",")?.firstOrNull()?.trim()
                ?: ""
            val port = uri.getQueryParameter("port")?.toIntOrNull() ?: 47777
            val pin = uri.getQueryParameter("pin") ?: ""
            if (host.isEmpty() || pin.length != 6) {
                onResult(false, "Incomplete Print Station QR code")
                return true
            }
            pairLaptopStation(host, port, pin) { ok, msg, _ -> onResult(ok, msg) }
            true
        } catch (e: Exception) {
            onResult(false, "Could not read Print Station QR: ${e.message}")
            true
        }
    }

    // =========================================================================
    // Automatic Discovery & Auto-Connect (Zero-Click Printer Connection!)
    // =========================================================================

    fun startAutoDiscovery(onDone: (() -> Unit)? = null) {
        if (!scanningFlag.compareAndSet(false, true)) return
        notifyChanged()
        scanExec.execute {
            try {
                // 0. A printer on the USB port shows right away; the searches below take several seconds
                if (netBridge.hasUsbPrinter() || activeTarget?.kind == TargetKind.USB_DIRECT) {
                    val ip0 = localWifiIp()
                    collectNetAndUsbPrinters(ip0)
                    autoSelectBestPrinter(ip0, settled = false)
                    notifyChanged()
                }

                // 1. Trigger NetPrintBridge Bonjour/mDNS + LAN sweep + instant Wi-Fi Direct gateway probe
                val extraIps = ArrayList<String>(WIFI_DIRECT_IPS)
                val myIp = localWifiIp()
                if (myIp.isNotEmpty()) {
                    val gw = myIp.substringBeforeLast('.') + ".1"
                    if (gw !in extraIps) extraIps.add(0, gw)
                }
                try { netBridge.discoverForHelper(extraIps) } catch (_: Exception) { }
                try { netBridge.scan() } catch (_: Exception) { }

                // 2. UDP LAN discovery beacon (port 47776) for Laptop Desktop / Print Helper
                discoverLaptopsUdp()

                // 3. Also refresh any previously saved Laptop Print Station (even if DHCP changed IP!)
                reconnectSavedLaptopStation()

                // 4. Collect USB + Wi-Fi + Wi-Fi Direct printers from NetPrintBridge
                collectNetAndUsbPrinters(myIp)

                // 5. Collect paired Bluetooth thermal printers from BTBridge
                collectBluetoothPrinters()

                // 6. Auto-connect best available printer right away
                autoSelectBestPrinter(myIp, settled = false)
                notifyChanged()

                // 7. Give Bonjour & subnet sweep ~3.5s to pick up slower Wi-Fi printers, then refresh again
                Thread.sleep(3500L)
                collectNetAndUsbPrinters(myIp)
                autoSelectBestPrinter(myIp, settled = true)
                notifyChanged()
            } catch (e: Exception) {
                Log.w(TAG, "Auto-discovery error: ${e.message}")
            } finally {
                scanningFlag.set(false)
                notifyChanged()
                onDone?.invoke()
            }
        }
    }

    private fun discoverLaptopsUdp() {
        var ds: DatagramSocket? = null
        try {
            ds = DatagramSocket()
            ds.broadcast = true
            ds.soTimeout = 450
            try { activeWifiNetwork()?.bindSocket(ds) } catch (_: Exception) { }
            val probe = DISCOVERY_MAGIC.toByteArray(Charsets.UTF_8)
            val bcastTargets = LinkedHashSet<String>()
            bcastTargets.add("255.255.255.255")
            bcastTargets.add("192.168.137.255") // Windows Mobile Hotspot
            val myIp = localWifiIp()
            if (myIp.isNotEmpty()) {
                bcastTargets.add(myIp.substringBeforeLast('.') + ".255")
                bcastTargets.add(myIp.substringBeforeLast('.') + ".1")
            }
            if (stationHost.isNotEmpty()) bcastTargets.add(stationHost)

            for (addrStr in bcastTargets) {
                try {
                    val addr = InetAddress.getByName(addrStr)
                    ds.send(DatagramPacket(probe, probe.size, addr, DISCOVERY_UDP_PORT))
                } catch (_: Exception) { }
            }

            val buf = ByteArray(4096)
            val end = System.currentTimeMillis() + 1400L
            while (System.currentTimeMillis() < end) {
                val pkt = DatagramPacket(buf, buf.size)
                try {
                    ds.receive(pkt)
                } catch (_: Exception) {
                    continue
                }
                val ip = pkt.address?.hostAddress ?: continue
                val txt = String(pkt.data, 0, pkt.length, Charsets.UTF_8).trim()
                if (!txt.startsWith("{")) continue
                try {
                    val j = JSONObject(txt)
                    if (j.optString("app") != "photobooth4u-lan") continue
                    val port = j.optInt("port", 47777)
                    val host = j.optString("host", ip)
                    val kind = j.optString("kind", "desktop")
                    val stObj = j.optJSONObject("station")
                    val dkObj = j.optJSONObject("desk")
                    val pList = ArrayList<String>()
                    val pArr = stObj?.optJSONArray("printers")
                    if (pArr != null) {
                        for (i in 0 until pArr.length()) {
                            val nm = pArr.optString(i, "").trim()
                            if (nm.isNotEmpty()) pList.add(nm)
                        }
                    }
                    val laptop = DiscoveredLaptop(
                        ip = ip,
                        port = port,
                        host = host,
                        kind = kind,
                        stationEnabled = stObj?.optBoolean("enabled", false) == true,
                        stationMode = stObj?.optString("mode", "auto") ?: "auto",
                        printers = pList,
                        deskEnabled = dkObj?.optBoolean("enabled", false) == true,
                        deskPrinter = dkObj?.optString("printer", "") ?: "",
                        deskAutoPrint = dkObj?.optBoolean("autoPrint", false) == true
                    )
                    laptopsMap[host.ifEmpty { ip }] = laptop

                    // If this matches our saved Laptop Print Station hostname (even on a new DHCP IP!), auto-update!
                    val isPaired = stationPin.length == 6 && (
                        (stationHostname.isNotEmpty() && stationHostname.equals(host, ignoreCase = true)) ||
                            stationHost == ip
                        )
                    if (isPaired) {
                        stationHost = ip
                        stationPort = port
                        stationHostname = host
                        savePrefs()
                    }
                    if (laptop.stationEnabled) {
                        registerStationPrinters(ip, port, host, pList, needsPin = !isPaired)
                    }
                } catch (_: Exception) { }
            }
        } catch (_: Exception) {
        } finally {
            try { ds?.close() } catch (_: Exception) { }
        }
    }

    private fun reconnectSavedLaptopStation() {
        if (stationHost.isEmpty() || stationPin.length != 6) return
        val (code, body) = lanGet("http://$stationHost:$stationPort/lan-station/status", stationPin, 2500)
        if (code == 200 && body.isNotEmpty()) {
            try {
                val j = JSONObject(body)
                if (j.optBoolean("ok")) {
                    val hname = j.optString("host", stationHostname.ifEmpty { stationHost })
                    stationHostname = hname
                    val arr = j.optJSONArray("printers") ?: JSONArray()
                    val list = ArrayList<String>()
                    for (i in 0 until arr.length()) {
                        val nm = arr.optString(i, "").trim()
                        if (nm.isNotEmpty()) list.add(nm)
                    }
                    registerStationPrinters(stationHost, stationPort, hname, list, needsPin = false)
                }
            } catch (_: Exception) { }
        }
    }

    private fun registerStationPrinters(ip: String, port: Int, host: String, printers: List<String>, needsPin: Boolean) {
        if (printers.isEmpty()) {
            val id = "station:$ip:$port:__default"
            targetsMap[id] = PrinterTarget(
                id = id,
                name = "$host Print Station",
                kind = TargetKind.LAPTOP_STATION,
                address = "http://$ip:$port",
                subPrinterName = "",
                hostName = host,
                needsPin = needsPin
            )
            return
        }
        for (p in printers) {
            val id = "station:$ip:$port:$p"
            targetsMap[id] = PrinterTarget(
                id = id,
                name = "$p ($host)",
                kind = TargetKind.LAPTOP_STATION,
                address = "http://$ip:$port",
                subPrinterName = p,
                hostName = host,
                isThermal = looksThermal(p),
                needsPin = needsPin
            )
        }
    }

    private fun collectNetAndUsbPrinters(myIp: String) {
        try {
            val raw = JSONObject(netBridge.list())
            val arr = raw.optJSONArray("printers") ?: return
            val usbNow = HashSet<String>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val ip = o.optString("id", "").trim().ifEmpty { o.optString("ip", "").trim() }
                if (ip.isEmpty()) continue
                val name = o.optString("name", "").trim().ifEmpty { "Printer ($ip)" }
                val isUsb = o.optBoolean("usb", false) || ip.startsWith("usb:")
                val hasIpp = o.optBoolean("ipp", false)
                val hasRaw = o.optBoolean("raw", false)
                val hasLpd = o.optBoolean("lpd", false)
                val isEscpr = o.optBoolean("escpr", false) || o.optBoolean("epsonL", false)
                val isDnp = o.optBoolean("dnp", false)
                val isSelphy = o.optBoolean("selphy", false)
                val isCanon = o.optBoolean("canon", false)
                if (!isUsb && !hasIpp && !hasRaw && !hasLpd && !isEscpr) continue

                val wifiDirect = !isUsb && (
                    ip == "192.168.223.1" ||
                        ip == "192.168.118.1" ||
                        ip == "192.168.18.1" ||
                        (myIp.startsWith("192.168.223.") && ip.startsWith("192.168.223.")) ||
                        (myIp.startsWith("192.168.118.") && ip.startsWith("192.168.118."))
                    )
                val kind = when {
                    isUsb -> TargetKind.USB_DIRECT
                    wifiDirect -> TargetKind.WIFI_DIRECT
                    else -> TargetKind.WIFI_LAN
                }
                val thermal = !isDnp && !isSelphy && !isEscpr && !isCanon && (
                    looksThermal(name) || (!hasIpp && !hasLpd && hasRaw && !name.contains("epson", true))
                    )
                val id = if (isUsb) ip else "net:$ip"
                if (isUsb) usbNow.add(id)
                targetsMap[id] = PrinterTarget(
                    id = id,
                    name = name,
                    kind = kind,
                    address = ip,
                    isThermal = thermal,
                    isWifiDirect = wifiDirect
                )
            }
            // An unplugged USB printer never comes back at its old address: take it off the list, or the app stays on it
            targetsMap.entries.removeAll { it.value.kind == TargetKind.USB_DIRECT && it.key !in usbNow }
        } catch (e: Exception) {
            Log.w(TAG, "collectNetAndUsbPrinters: ${e.message}")
        }
    }

    private fun collectBluetoothPrinters() {
        try {
            if (!btBridge.isAvailable() || !btBridge.isEnabled()) return
            val arr = JSONArray(btBridge.listDevices())
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val addr = o.optString("address", "").trim()
                val name = o.optString("name", "").trim()
                val likely = o.optBoolean("likely", false)
                if (addr.isEmpty() || name.isEmpty() || !likely) continue
                val id = "bt:$addr"
                targetsMap[id] = PrinterTarget(
                    id = id,
                    name = name,
                    kind = TargetKind.BLUETOOTH,
                    address = addr,
                    isThermal = true
                )
            }
        } catch (_: Exception) { }
    }

    /** Puts the roving screen on the right printer for what is connected now (rules in [RovingPrinterChoice]). */
    private fun autoSelectBestPrinter(myIp: String, settled: Boolean) {
        synchronized(selectLock) {
            val cur = activeTarget
            val onPrinterAp = myIp.startsWith("192.168.223.") || myIp.startsWith("192.168.118.") || myIp.startsWith("192.168.18.")
            val next = RovingPrinterChoice.choose(getDiscoveredTargets(), cur, activePicked, onPrinterAp, settled) ?: return
            if (next == cur) return
            // The same printer at a new address, or now with its real name, is still the person's own choice.
            val sameKind = cur != null && next.kind == cur.kind
            val samePrinter = sameKind && (next.id == cur?.id || next.name.equals(cur?.name, ignoreCase = true))
            applyTarget(next, picked = activePicked && sameKind, keepPaper = samePrinter)
        }
    }

    // =========================================================================
    // USB printer plugged in / unplugged / switched off and on
    // =========================================================================

    private fun registerUsbWatch() {
        val rx = object : BroadcastReceiver() {
            @Suppress("DEPRECATION")
            override fun onReceive(c: Context?, i: Intent?) {
                val d = i?.getParcelableExtra<UsbDevice>(UsbManager.EXTRA_DEVICE) ?: return
                if (!netBridge.isUsbPrinter(d)) return
                if (i.action == UsbManager.ACTION_USB_DEVICE_DETACHED) {
                    netBridge.forgetUsbDevice(d.deviceName)
                    refreshUsb(0L)
                } else {
                    refreshUsb(700L)     // give the printer a moment to finish starting its USB port
                }
            }
        }
        val f = IntentFilter().apply {
            addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
        }
        try {
            ContextCompat.registerReceiver(activity, rx, f, ContextCompat.RECEIVER_NOT_EXPORTED)
            usbWatch = rx
        } catch (e: Exception) {
            Log.w(TAG, "USB watch unavailable: ${e.message}")
        }
        netBridge.onUsbPermission = { refreshUsb(0L) }
    }

    /** Reads the USB port again, without the slow Wi-Fi / Bluetooth / laptop search. */
    fun refreshUsb(delayMs: Long = 0L) {
        try {
            usbExec.schedule({
                try {
                    val before = activeTarget?.id
                    val ip = localWifiIp()
                    collectNetAndUsbPrinters(ip)
                    autoSelectBestPrinter(ip, settled = !scanningFlag.get())
                    val t = activeTarget
                    if (t != null && t.kind == TargetKind.USB_DIRECT && t.id != before) onPrintToast?.invoke("USB printer connected: ${t.name}")
                    notifyChanged()
                } catch (e: Exception) {
                    Log.w(TAG, "refreshUsb: ${e.message}")
                }
            }, delayMs, TimeUnit.MILLISECONDS)
        } catch (_: java.util.concurrent.RejectedExecutionException) { }
    }

    /** True when the printer in use is a USB printer that is unplugged or switched off. */
    fun activeUsbMissing(): Boolean {
        val t = activeTarget ?: return false
        return t.kind == TargetKind.USB_DIRECT && !targetsMap.containsKey(t.id)
    }

    /** Manually adds a Wi-Fi / Wi-Fi Direct printer by IP (e.g. 192.168.223.1 for Epson L8050). */
    fun addDirectPrinterByIp(ipRaw: String, onDone: (Boolean, String) -> Unit) {
        val ip = ipRaw.trim()
        manualExec.execute {
            try {
                val res = netBridge.addByIp(ip)
                if (res == "bad") {
                    onDone(false, "Enter a valid IPv4 address (e.g. 192.168.223.1)")
                    return@execute
                }
                Thread.sleep(2200L)
                collectNetAndUsbPrinters(localWifiIp())
                val found = targetsMap["net:$ip"]
                if (found != null) {
                    selectTarget(found)
                    onDone(true, "Connected to ${found.name} ($ip)")
                } else {
                    onDone(false, "No printer answered at $ip on port 631, 9100, or 515")
                }
            } catch (e: Exception) {
                onDone(false, "Probe failed: ${e.message}")
            }
        }
    }

    // =========================================================================
    // Print Queue & Execution Engine (Auto-Print + Add to Print Queue)
    // =========================================================================

    fun enqueuePrint(
        sourceFile: File,
        label: String,
        copies: Int = defaultCopies,
        paperKey: String = activePaperKey,
        brightness: Int = 0,
        overlayPath: String = activeOverlayPath,
        targetOverride: PrinterTarget? = null,
        forcePrintNow: Boolean = false,
        deskPhotoId: Int = 0,
        edit: PhotoEdit? = null
    ): PrintJob? {
        val target = targetOverride ?: activeTarget
        if (target == null) {
            onPrintToast?.invoke("No printer connected yet — open the Printers tab to auto-connect.")
            return null
        }
        if (target.needsPin) {
            onPrintToast?.invoke("Open the Printers tab to enter the 6-digit PIN for ${target.hostName}.")
            return null
        }
        val effectiveEdit = edit ?: PhotoEdit(exposure = brightness)
        val job = PrintJob(
            sourceFile = sourceFile,
            label = label,
            target = target,
            paperKey = paperKey,
            copies = copies.coerceIn(1, 20),
            brightness = effectiveEdit.exposure,
            overlayPath = overlayPath,
            deskPhotoId = deskPhotoId,
            edit = effectiveEdit
        )
        printQueue.add(0, job)
        while (printQueue.size > 60) printQueue.removeAt(printQueue.size - 1)
        notifyChanged()
        if (forcePrintNow || !holdQueueManual) {
            drainQueue()
        }
        return job
    }

    fun printAllQueued() {
        drainQueue()
    }

    fun retryJob(job: PrintJob) {
        job.status = JobStatus.QUEUED
        job.error = ""
        notifyChanged()
        drainQueue()
    }

    fun removeJob(job: PrintJob) {
        if (job.status != JobStatus.PRINTING) {
            printQueue.remove(job)
            notifyChanged()
        }
    }

    fun clearCompletedJobs() {
        printQueue.removeAll { it.status == JobStatus.DONE || it.status == JobStatus.FAILED }
        notifyChanged()
    }

    private fun drainQueue() {
        if (!drainingFlag.compareAndSet(false, true)) return
        printExec.execute {
            try {
                while (true) {
                    val next = printQueue.lastOrNull { it.status == JobStatus.QUEUED } ?: break
                    next.status = JobStatus.PRINTING
                    next.error = ""
                    notifyChanged()
                    val (ok, err) = executeJob(next)
                    if (ok) {
                        next.status = JobStatus.DONE
                        onPrintToast?.invoke("Printed ${next.label} ×${next.copies} → ${next.target.name}")
                    } else {
                        next.status = JobStatus.FAILED
                        next.error = err
                        onPrintToast?.invoke("Print failed (${next.target.name}): $err")
                    }
                    notifyChanged()
                }
            } finally {
                drainingFlag.set(false)
            }
        }
    }

    private fun executeJob(job: PrintJob): Pair<Boolean, String> {
        val paper = paperFor(job.paperKey)
        return try {
            when (job.target.kind) {
                TargetKind.LAPTOP_DESK -> executeDeskPrint(job)
                TargetKind.LAPTOP_STATION -> executeLaptopStationPrint(job, paper)
                TargetKind.BLUETOOTH -> executeBluetoothPrint(job, paper)
                TargetKind.WIFI_DIRECT, TargetKind.WIFI_LAN, TargetKind.USB_DIRECT -> executeDirectNetOrUsbPrint(job, paper)
            }
        } catch (e: Exception) {
            Log.w(TAG, "executeJob failed: ${e.message}", e)
            false to (e.message ?: "Printing failed")
        }
    }

    private fun executeDeskPrint(job: PrintJob): Pair<Boolean, String> {
        val base = job.target.address.trimEnd('/')
        if (base.isEmpty()) return false to "Laptop Desk URL not configured"
        if (job.deskPhotoId > 0) {
            val urlStr = "$base/rove-cmd?do=make&ids=${job.deskPhotoId}&copies=${job.copies}&printNow=1"
            val (code, body) = lanPost(urlStr, "", "", 8000)
            return if (code in 200..299) true to "" else false to "Laptop Desk answered HTTP $code ($body)"
        }
        // Upload the photo to Laptop Desk /photo first, then instruct Desk to frame & print it with exact copies!
        val paper = paperFor(job.paperKey)
        val rawBytes = renderPrintableJpeg(job.sourceFile, paper, job.edit, job.overlayPath)
            ?: (try { job.sourceFile.readBytes() } catch (_: Exception) { null })
            ?: return false to "Could not read photo file"
        val upName = "studio_${System.currentTimeMillis()}.jpg"
        val (uCode, uBody) = lanPostBytes("$base/photo?name=$upName&id=$upName", rawBytes, 20_000)
        if (uCode !in 200..299) {
            return false to "Could not send photo to Laptop Desk (HTTP $uCode)"
        }
        val savedName = try { JSONObject(uBody).optString("name", "") } catch (_: Exception) { "" }
        val targetParam = if (savedName.isNotEmpty()) "name=${android.net.Uri.encode(savedName)}" else "name=latest"
        val (cCode, cBody) = lanPost("$base/rove-cmd?do=make&$targetParam&copies=${job.copies}&printNow=1", "", "", 8000)
        return if (cCode in 200..299) true to "" else false to "Laptop Desk print command failed (HTTP $cCode $cBody)"
    }

    private fun executeLaptopStationPrint(job: PrintJob, paper: PaperSize): Pair<Boolean, String> {
        val rendered = renderPrintableJpeg(job.sourceFile, paper, job.edit, job.overlayPath)
            ?: return false to "Could not prepare photo for print"
        val b64 = "data:image/jpeg;base64," + Base64.encodeToString(rendered, Base64.NO_WRAP)
        val payload = JSONObject().apply {
            put("printer", job.target.subPrinterName.ifEmpty { stationPrinter })
            put("widthMm", paper.widthMm)
            put("heightMm", paper.heightMm)
            put("twoUp", paper.twoUp)
            put("copies", job.copies)
            put("paper", paper.label)
            put("fromName", "Photoman Android")
            if (paper.isReceipt) put("fit", "width")
            put("pages", JSONArray().put(b64))
        }
        val urlStr = "${job.target.address.trimEnd('/')}/lan-station/print"
        val (code, body) = lanPost(urlStr, payload.toString(), stationPin, 45_000)
        if (code in 200..299) {
            try {
                val j = JSONObject(body)
                if (j.optBoolean("ok", true)) return true to ""
                return false to j.optString("error", "Laptop station refused print")
            } catch (_: Exception) {
                return true to ""
            }
        }
        return false to "Laptop Print Station HTTP $code"
    }

    private fun executeDirectNetOrUsbPrint(job: PrintJob, paper: PaperSize): Pair<Boolean, String> {
        val rendered = renderPrintableJpeg(job.sourceFile, paper, job.edit, job.overlayPath)
            ?: return false to "Could not render print image"
        val b64 = Base64.encodeToString(rendered, Base64.NO_WRAP)
        val pages = JSONArray()
        for (i in 0 until job.copies) pages.put(b64)
        val opts = JSONObject().apply {
            put("borderless", !paper.isReceipt)
            put("quality", "high")
            put("media", "photo")
        }
        val fit = if (paper.isReceipt || job.target.isThermal) "width" else null
        // A job made before the USB printer was replugged still has its old address: use where the printer is now
        val usbNow = targetsMap.values.filter { it.kind == TargetKind.USB_DIRECT }
        val address = if (job.target.kind != TargetKind.USB_DIRECT || usbNow.any { it.id == job.target.id }) job.target.address
            else usbNow.firstOrNull { it.name.equals(job.target.name, ignoreCase = true) }?.address
                ?: usbNow.singleOrNull()?.address
                ?: if (netBridge.hasUsbPrinter()) job.target.address
                else return false to "The USB printer is unplugged or switched off. Plug it in, then tap Retry."
        val err = netBridge.printFromHelper(
            printerName = address,
            widthMm = paper.widthMm,
            heightMm = paper.heightMm,
            pagesArr = pages,
            fit = fit,
            receipt = if (fit == "width") JSONObject().put("quality", "best") else null,
            options = opts
        )
        return if (err == null) true to "" else false to err
    }

    private fun executeBluetoothPrint(job: PrintJob, paper: PaperSize): Pair<Boolean, String> {
        if (!btBridge.isConnected()) {
            val connRes = JSONObject(btBridge.connect(job.target.address))
            if (!connRes.optBoolean("ok", false)) {
                return false to connRes.optString("error", "Could not connect to Bluetooth printer ${job.target.name}")
            }
        }
        val bmp = renderPrintableBitmap(job.sourceFile, paper, job.edit, job.overlayPath)
            ?: return false to "Could not decode photo for thermal print"
        return try {
            val is58 = paper.widthMm <= 60.0 || job.target.name.contains("58") ||
                job.target.name.contains("MP210", true) || job.target.name.contains("P50", true)
            val rollPx = if (is58) 384 else 576
            val opt = if (is58) {
                ReceiptRaster.Options(ReceiptRaster.Dither.ATKINSON, 160, 32, 0, sharpen = true, slowPrint = false, toneLift = true)
            } else {
                ReceiptRaster.Options.DEFAULT_THERMAL
            }
            val escpos = ReceiptRaster.build(bmp, rollPx, opt)
            val b64 = Base64.encodeToString(escpos, Base64.NO_WRAP)
            for (c in 0 until job.copies) {
                val r = if (is58) JSONObject(btBridge.writePaced(b64, 128, 18)) else JSONObject(btBridge.write(b64))
                if (!r.optBoolean("ok", false)) {
                    return false to r.optString("error", "Bluetooth write failed")
                }
                if (c < job.copies - 1) Thread.sleep(1200L)
            }
            true to ""
        } finally {
            try { bmp.recycle() } catch (_: Exception) { }
        }
    }

    // =========================================================================
    // On-Device High-Quality Photo Framing, Snapseed Crop/Tune & Overlay Compositor
    // =========================================================================

    /** Loads & caches an EXIF-upright preview bitmap (~maxSide px) for instant 60fps Snapseed editing. */
    fun loadBasePreviewBitmap(sourceFile: File, maxSide: Int = 1280): Bitmap? {
        val key = "${sourceFile.absolutePath}:$maxSide"
        basePreviewCache.get(key)?.let { if (!it.isRecycled) return it }
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(sourceFile.absolutePath, bounds)
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / sample > maxSide * 2) sample *= 2
            val raw = BitmapFactory.decodeFile(sourceFile.absolutePath, BitmapFactory.Options().apply {
                inSampleSize = sample
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }) ?: return null
            val upright = applyExifRotation(raw, readExifOrientation(sourceFile))
            val longest = maxOf(upright.width, upright.height)
            val scaled = if (longest > maxSide) {
                val r = maxSide.toFloat() / longest.toFloat()
                val sw = (upright.width * r).toInt().coerceAtLeast(1)
                val sh = (upright.height * r).toInt().coerceAtLeast(1)
                Bitmap.createScaledBitmap(upright, sw, sh, true).also {
                    if (it !== upright) try { upright.recycle() } catch (_: Exception) { }
                }
            } else upright
            basePreviewCache.put(key, scaled)
            scaled
        } catch (e: Throwable) {
            Log.w(TAG, "loadBasePreviewBitmap: ${e.message}")
            null
        }
    }

    /** Loads & caches a memory-safe downscaled preview overlay PNG (~maxSide px) so 50MP overlays never OOM! */
    fun loadOverlayPreviewBitmap(overlayPath: String, maxSide: Int = 1280): Bitmap? {
        if (overlayPath.isBlank()) return null
        val f = File(overlayPath)
        if (!f.exists()) return null
        synchronized(overlayCacheLock) {
            val cached = cachedOvPreviewBmp
            if (cachedOvPreviewPath == overlayPath && cached != null && !cached.isRecycled) return cached
        }
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(overlayPath, bounds)
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / sample > maxSide * 2) sample *= 2
            val raw = BitmapFactory.decodeFile(overlayPath, BitmapFactory.Options().apply {
                inSampleSize = sample
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }) ?: return null
            val longest = maxOf(raw.width, raw.height)
            val scaled = if (longest > maxSide) {
                val r = maxSide.toFloat() / longest.toFloat()
                val sw = (raw.width * r).toInt().coerceAtLeast(1)
                val sh = (raw.height * r).toInt().coerceAtLeast(1)
                Bitmap.createScaledBitmap(raw, sw, sh, true).also {
                    if (it !== raw) try { raw.recycle() } catch (_: Exception) { }
                }
            } else raw
            synchronized(overlayCacheLock) {
                cachedOvPreviewPath = overlayPath
                cachedOvPreviewBmp = scaled
            }
            scaled
        } catch (e: Throwable) {
            Log.w(TAG, "loadOverlayPreviewBitmap: ${e.message}")
            null
        }
    }

    fun renderPreviewBitmap(sourceFile: File, brightness: Int, overlayPath: String, maxSide: Int = 1080): Bitmap? =
        renderPreviewBitmap(sourceFile, PhotoEdit(exposure = brightness), overlayPath, maxSide)

    fun renderPreviewBitmap(sourceFile: File, edit: PhotoEdit, overlayPath: String, maxSide: Int = 1200): Bitmap? {
        return try {
            val base = loadBasePreviewBitmap(sourceFile, maxSide) ?: return null
            val ov = loadOverlayPreviewBitmap(overlayPath, maxSide)
            val photoAspect = base.width.toFloat() / maxOf(1, base.height)
            val ovAspect = ov?.let { it.width.toFloat() / maxOf(1, it.height) }
            val paper = paperFor(activePaperKey)
            val paperAspect = if (paper.twoUp) 1f / 3f else {
                val s = minOf(paper.widthMm, paper.heightMm).toFloat()
                val l = maxOf(paper.widthMm, paper.heightMm).toFloat()
                if (photoAspect >= 1f) l / s else s / l
            }

            val toned = if (edit.hasToneEdits()) RovingDevelopEngine.applyToBitmap(base, edit.toAdjMap(), mutateInPlace = false) else base
            if (ov == null && !edit.hasCropEdits()) {
                if (toned !== base) return toned
                return base.copy(Bitmap.Config.ARGB_8888, false) ?: base
            }

            val aspect = edit.targetAspect(ovAspect, paperAspect, photoAspect, paper.twoUp).coerceIn(0.25f, 3.0f)
            val outW: Int
            val outH: Int
            if (aspect >= 1f) {
                outW = maxSide
                outH = (maxSide / aspect).toInt().coerceAtLeast(1)
            } else {
                outH = maxSide
                outW = (maxSide * aspect).toInt().coerceAtLeast(1)
            }
            val out = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
            val c = Canvas(out)
            c.drawColor(Color.WHITE)
            val dst = RectF(0f, 0f, outW.toFloat(), outH.toFloat())
            val mat = PhotoEditRenderer.buildDrawMatrix(toned.width.toFloat(), toned.height.toFloat(), dst, edit)
            val p = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
            c.drawBitmap(toned, mat, p)
            if (toned !== base) try { toned.recycle() } catch (_: Exception) { }
            if (ov != null && !ov.isRecycled) {
                c.drawBitmap(ov, null, dst, p)
            }
            out
        } catch (e: Throwable) {
            Log.w(TAG, "renderPreviewBitmap: ${e.message}")
            null
        }
    }

    fun renderBakedEditJpeg(sourceFile: File, edit: PhotoEdit, maxDim: Int = 3600): ByteArray? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(sourceFile.absolutePath, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > maxDim) sample *= 2
        val raw = BitmapFactory.decodeFile(sourceFile.absolutePath, BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }) ?: return null
        val upright = applyExifRotation(raw, readExifOrientation(sourceFile))
        val toned = if (edit.hasToneEdits()) PhotoEditRenderer.bakeToneToBitmap(upright, edit) else upright
        val photoAspect = toned.width.toFloat() / maxOf(1, toned.height)
        val outBmp = if (edit.hasCropEdits()) {
            val targetAspect = edit.targetAspect(null, photoAspect, photoAspect).coerceIn(0.25f, 3.0f)
            val longSide = minOf(maxDim, maxOf(toned.width, toned.height))
            val outW = if (targetAspect >= 1f) longSide else (longSide * targetAspect).toInt().coerceAtLeast(1)
            val outH = if (targetAspect >= 1f) (longSide / targetAspect).toInt().coerceAtLeast(1) else longSide
            val canvasBmp = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
            val c = Canvas(canvasBmp)
            c.drawColor(Color.WHITE)
            val dst = RectF(0f, 0f, outW.toFloat(), outH.toFloat())
            val mat = PhotoEditRenderer.buildDrawMatrix(toned.width.toFloat(), toned.height.toFloat(), dst, edit)
            c.drawBitmap(toned, mat, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG))
            try { toned.recycle() } catch (_: Exception) { }
            canvasBmp
        } else toned
        return try {
            val bos = ByteArrayOutputStream(512 * 1024)
            outBmp.compress(Bitmap.CompressFormat.JPEG, 96, bos)
            bos.toByteArray()
        } finally {
            try { outBmp.recycle() } catch (_: Exception) { }
        }
    }

    private fun renderPrintableBitmap(sourceFile: File, paper: PaperSize, edit: PhotoEdit, overlayPath: String): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(sourceFile.absolutePath, bounds)
        var sample = 1
        // Full 3600px decode ceiling so 4x6, 5x7, A4 and Epson L8050 720dpi prints stay razor sharp!
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 3600) sample *= 2
        val raw = BitmapFactory.decodeFile(sourceFile.absolutePath, BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }) ?: return null
        val upright = applyExifRotation(raw, readExifOrientation(sourceFile))
        val photo = if (edit.hasToneEdits()) PhotoEditRenderer.bakeToneToBitmap(upright, edit) else upright

        val overlayBmp = if (overlayPath.isNotBlank() && File(overlayPath).exists()) {
            try { BitmapFactory.decodeFile(overlayPath) } catch (_: Exception) { null }
        } else null

        try {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
            if (paper.isReceipt) {
                val outW = if (paper.widthMm <= 60.0) 384 else 576
                val aspect = if (overlayBmp != null) overlayBmp.width.toFloat() / maxOf(1, overlayBmp.height)
                else edit.targetAspect(null, photo.width.toFloat() / maxOf(1, photo.height), photo.width.toFloat() / maxOf(1, photo.height))
                val outH = (outW / aspect.coerceIn(0.35f, 2.5f)).toInt().coerceIn(200, 1400)
                val canvasBmp = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
                val c = Canvas(canvasBmp)
                c.drawColor(Color.WHITE)
                val dst = RectF(0f, 0f, outW.toFloat(), outH.toFloat())
                c.drawBitmap(photo, PhotoEditRenderer.buildDrawMatrix(photo.width.toFloat(), photo.height.toFloat(), dst, edit), paint)
                if (overlayBmp != null) c.drawBitmap(overlayBmp, null, dst, paint)
                try { photo.recycle() } catch (_: Exception) { }
                return canvasBmp
            }

            // Match paper orientation to overlay (if set) or rotated photo orientation
            val rotSwapped = ((edit.rotate90 % 360 + 360) % 360).let { it == 90 || it == 270 }
            val effPhotoW = if (rotSwapped) photo.height else photo.width
            val effPhotoH = if (rotSwapped) photo.width else photo.height
            val wantLand = when {
                paper.twoUp -> false // 2-up 2x6 strips sit side-by-side on portrait 4x6 sheet (1200x1800)
                overlayBmp != null -> overlayBmp.width > overlayBmp.height
                else -> effPhotoW > effPhotoH
            }
            val shortPx = (minOf(paper.widthMm, paper.heightMm) / 25.4 * 300.0).toInt().coerceIn(600, 2480)
            val longPx = (maxOf(paper.widthMm, paper.heightMm) / 25.4 * 300.0).toInt().coerceIn(900, 3508)
            val outW = if (wantLand) longPx else shortPx
            val outH = if (wantLand) shortPx else longPx

            val canvasBmp = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(canvasBmp)
            canvas.drawColor(Color.WHITE)

            if (paper.twoUp) {
                val halfW = outW / 2
                val leftDst = RectF(0f, 0f, halfW.toFloat(), outH.toFloat())
                val rightDst = RectF(halfW.toFloat(), 0f, outW.toFloat(), outH.toFloat())
                canvas.save(); canvas.clipRect(leftDst)
                canvas.drawBitmap(photo, PhotoEditRenderer.buildDrawMatrix(photo.width.toFloat(), photo.height.toFloat(), leftDst, edit), paint)
                canvas.restore()
                canvas.save(); canvas.clipRect(rightDst)
                canvas.drawBitmap(photo, PhotoEditRenderer.buildDrawMatrix(photo.width.toFloat(), photo.height.toFloat(), rightDst, edit), paint)
                canvas.restore()
                if (overlayBmp != null) {
                    if (overlayBmp.width < overlayBmp.height * 0.55f) {
                        canvas.drawBitmap(overlayBmp, null, Rect(0, 0, halfW, outH), paint)
                        canvas.drawBitmap(overlayBmp, null, Rect(halfW, 0, outW, outH), paint)
                    } else {
                        canvas.drawBitmap(overlayBmp, null, Rect(0, 0, outW, outH), paint)
                    }
                }
            } else {
                val fullDst = RectF(0f, 0f, outW.toFloat(), outH.toFloat())
                val drawDst = if (overlayBmp == null && edit.aspectKey != "frame") {
                    val photoRatio = photo.width.toFloat() / maxOf(1, photo.height)
                    val sheetRatio = outW.toFloat() / maxOf(1, outH)
                    val wantRatio = edit.targetAspect(null, sheetRatio, photoRatio, false).coerceIn(0.25f, 3.0f)
                    if (abs(wantRatio - sheetRatio) > 0.03f) {
                        val rw: Float
                        val rh: Float
                        if (sheetRatio > wantRatio) {
                            rh = outH.toFloat()
                            rw = rh * wantRatio
                        } else {
                            rw = outW.toFloat()
                            rh = rw / wantRatio
                        }
                        val lx = (outW - rw) * 0.5f
                        val ty = (outH - rh) * 0.5f
                        RectF(lx, ty, lx + rw, ty + rh)
                    } else fullDst
                } else fullDst
                canvas.save()
                canvas.clipRect(drawDst)
                canvas.drawBitmap(photo, PhotoEditRenderer.buildDrawMatrix(photo.width.toFloat(), photo.height.toFloat(), drawDst, edit), paint)
                canvas.restore()
                if (overlayBmp != null) {
                    canvas.drawBitmap(overlayBmp, null, Rect(0, 0, outW, outH), paint)
                }
            }
            try { photo.recycle() } catch (_: Exception) { }
            return canvasBmp
        } finally {
            try { overlayBmp?.recycle() } catch (_: Exception) { }
        }
    }

    private fun renderPrintableJpeg(sourceFile: File, paper: PaperSize, edit: PhotoEdit, overlayPath: String): ByteArray? {
        val bmp = renderPrintableBitmap(sourceFile, paper, edit, overlayPath) ?: return null
        return try {
            val bos = ByteArrayOutputStream(512 * 1024)
            bmp.compress(Bitmap.CompressFormat.JPEG, 96, bos)
            bos.toByteArray()
        } finally {
            try { bmp.recycle() } catch (_: Exception) { }
        }
    }

    private fun readExifOrientation(file: File): Int = try {
        ExifInterface(file.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    } catch (_: Exception) { ExifInterface.ORIENTATION_NORMAL }

    private fun applyExifRotation(bmp: Bitmap, orientation: Int): Bitmap {
        val m = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> m.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> m.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> m.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.postScale(1f, -1f)
            else -> return bmp
        }
        return try {
            Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true).also { if (it !== bmp) bmp.recycle() }
        } catch (_: Throwable) { bmp }
    }

    // =========================================================================
    // LAN HTTP & Network Helpers
    // =========================================================================

    private fun looksThermal(name: String): Boolean =
        Regex("thermal|receipt|vozy|voxy|mp210|g80|p50|xprinter|xp-|tm-t|tm-m|tsp143|munbyn|rongta|rpp|rp30|hoin|goojprt|peripage|phomemo|pos-?58|pos-?80|58mm|80mm", RegexOption.IGNORE_CASE)
            .containsMatchIn(name)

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

    private fun localWifiIp(): String {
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
                    if (a is Inet4Address && !a.isLoopbackAddress && !a.isLinkLocalAddress) return a.hostAddress ?: ""
                }
            }
        } catch (_: Exception) { }
        return ""
    }

    private fun lanGet(urlStr: String, pin: String, timeoutMs: Int): Pair<Int, String> {
        var c: HttpURLConnection? = null
        return try {
            val u = URL(urlStr)
            val net = activeWifiNetwork()
            c = (try { net?.openConnection(u) } catch (_: Exception) { null } ?: u.openConnection()) as HttpURLConnection
            c.requestMethod = "GET"
            c.connectTimeout = timeoutMs
            c.readTimeout = timeoutMs
            c.useCaches = false
            if (pin.isNotEmpty()) c.setRequestProperty("X-PB-Pin", pin)
            val code = c.responseCode
            val s = if (code in 200..299) c.inputStream else c.errorStream
            val body = s?.bufferedReader()?.use { it.readText() } ?: ""
            code to body
        } catch (_: Exception) {
            0 to ""
        } finally {
            try { c?.disconnect() } catch (_: Exception) { }
        }
    }

    private fun lanPost(urlStr: String, jsonBody: String, pin: String, timeoutMs: Int): Pair<Int, String> {
        var c: HttpURLConnection? = null
        return try {
            val u = URL(urlStr)
            val net = activeWifiNetwork()
            c = (try { net?.openConnection(u) } catch (_: Exception) { null } ?: u.openConnection()) as HttpURLConnection
            c.requestMethod = "POST"
            c.connectTimeout = 5000
            c.readTimeout = timeoutMs
            c.useCaches = false
            if (pin.isNotEmpty()) c.setRequestProperty("X-PB-Pin", pin)
            if (jsonBody.isNotEmpty()) {
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                val bytes = jsonBody.toByteArray(Charsets.UTF_8)
                c.setFixedLengthStreamingMode(bytes.size)
                c.outputStream.use { it.write(bytes); it.flush() }
            }
            val code = c.responseCode
            val s = if (code in 200..299) c.inputStream else c.errorStream
            val body = s?.bufferedReader()?.use { it.readText() } ?: ""
            code to body
        } catch (e: Exception) {
            0 to (e.message ?: "Network error")
        } finally {
            try { c?.disconnect() } catch (_: Exception) { }
        }
    }

    private fun lanPostBytes(urlStr: String, bytes: ByteArray, timeoutMs: Int): Pair<Int, String> {
        var c: HttpURLConnection? = null
        return try {
            val u = URL(urlStr)
            val net = activeWifiNetwork()
            c = (try { net?.openConnection(u) } catch (_: Exception) { null } ?: u.openConnection()) as HttpURLConnection
            c.requestMethod = "POST"
            c.connectTimeout = 5000
            c.readTimeout = timeoutMs
            c.useCaches = false
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/octet-stream")
            c.setFixedLengthStreamingMode(bytes.size)
            c.outputStream.use { it.write(bytes); it.flush() }
            val code = c.responseCode
            val s = if (code in 200..299) c.inputStream else c.errorStream
            val body = s?.bufferedReader()?.use { it.readText() } ?: ""
            code to body
        } catch (e: Exception) {
            0 to (e.message ?: "Network error")
        } finally {
            try { c?.disconnect() } catch (_: Exception) { }
        }
    }

    private fun notifyChanged() {
        activity.runOnUiThread { try { onStateChanged?.invoke() } catch (_: Exception) { } }
    }

    fun shutdown() {
        try { usbWatch?.let { activity.unregisterReceiver(it) } } catch (_: Exception) { }
        usbWatch = null
        netBridge.onUsbPermission = null
        try { usbExec.shutdownNow() } catch (_: Exception) { }
        try { netBridge.shutdown() } catch (_: Exception) { }
        try { btBridge.disconnect() } catch (_: Exception) { }
        try { scanExec.shutdownNow() } catch (_: Exception) { }
        try { manualExec.shutdownNow() } catch (_: Exception) { }
        try { printExec.shutdownNow() } catch (_: Exception) { }
        basePreviewCache.evictAll()
        synchronized(overlayCacheLock) {
            cachedOvPreviewBmp = null
            cachedOvPreviewPath = ""
        }
    }
}
