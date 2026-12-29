import UIKit
import PhotosUI

protocol RovingStudioDelegate: AnyObject {
    func studioIsUsbCameraConnected() -> Bool
    func studioUsbCameraName() -> String
    func studioFetchUsbLiveFrame() -> Data?
    func studioSetUsbLiveView(_ on: Bool)
    func studioTriggerAnyCapture(completion: @escaping (Data?, String?) -> Void)
    func studioLaunchQrScanner()
    func studioLaunchPhoneCamera()
    func studioSendPhotoToLaptopDesk(url: URL, edit: PhotoEdit)
    func studioPresenterViewController() -> UIViewController
    func studioShowToast(_ message: String)
    /// Opens the Session Gallery grid (used by the top Grid button in Studio).
    func studioOpenSessionGallery()
    /// The laptop desk's "My presets" (empty until the desk QR is scanned / the desk has none).
    func studioDeskEditPresets() -> [DeskEditPreset]
    /// Asks the laptop for its current "My presets"; onDone runs on the main thread when they arrived.
    func studioRefreshDeskEditPresets(_ onDone: @escaping () -> Void)
}

/**
 * RovingStudioOverlay — Zero-lag Photoman Wireless Studio UI for iOS (iPhone & iPad).
 *
 * Designed for fast one-thumb dark-venue operation:
 *   1. Clean Dark Studio Stage: compact Camera / Printer / Grid pills, swipeable framed photos,
 *      direct [✎ Edit] [Print] [To Desk] actions, 24-shot scrollable bottom filmstrip scrubber,
 *      and LIVE / Shutter / Modes dock.
 *   2. Dedicated 4-Tab Printing Processes Hub (Print / Auto / Queue / Printers).
 *   3. Full-Screen Lightroom-Style Mobile Editor:
 *        - Pinned photo + toggleable live RGB histogram HUD + press-and-hold compare + draggable Before/After split
 *        - 60-step Undo/Redo, 1-tap Auto Fix, Copy/Paste settings, Preset Strength (0–150%)
 *        - 8-tool bottom icon rail: Looks (live preview cards + synced Desk presets), Light, Colour,
 *          8-colour HSL Mixer, Effects (Clarity/Dehaze/Vignette/Grain), Skin, AI/Local Masks, Crop & Reframe.
 */
final class RovingStudioOverlay: UIView, PHPickerViewControllerDelegate {

    static let tabPrint = 0
    static let tabAuto = 1
    static let tabQueue = 2
    static let tabPrinters = 3

    private static let toolLooks = 0
    private static let toolLight = 1
    private static let toolColor = 2
    private static let toolHsl = 3
    private static let toolEffects = 4
    private static let toolSkin = 5
    private static let toolMasks = 6
    private static let toolCrop = 7
    private static let maxHistory = 60

    struct StudioShot {
        let url: URL
        let timeStr: String
        var edit: PhotoEdit
    }

    private let wirelessCam: WirelessCameraHelper
    private let printerMgr: RovingPrinterManager
    weak var delegate: RovingStudioDelegate?

    private let renderQueue = DispatchQueue(label: "com.photobooth4u.studio.render", qos: .userInitiated)
    private let stateLock = NSLock()
    private var shots: [StudioShot] = []
    private var currentIndex = 0
    private var studioVisibleFlag = false
    private var stageRenderGen = 0
    private var sheetRenderGen = 0
    private var histGen = 0
    private var lookThumbGen = 0

    private var applyToneToNewShots = false
    private var defaultToneTemplate = PhotoEdit()
    private var shownDeskPresets: [DeskEditPreset] = []
    private var deskPresetHintShown = false

    private var liveViewOn = false
    private var liveThread: Thread?
    private let liveLock = NSLock()

    // Top bar
    private let camPillBtn = UIButton(type: .system)
    private let printerPillBtn = UIButton(type: .system)

    // Stage & Filmstrip
    private let stageImageView = UIImageView()
    private let emptyBox = UIStackView()
    private let liveBadge = UILabel()
    private let editedBadge = UILabel()
    private let stageQuickRow = UIStackView()
    private let counterLabel = UILabel()
    private let filmstripScroll = UIScrollView()
    private let filmstripStack = UIStackView()
    private var filmstripThumbCache: [String: UIImage] = [:]

    // Bottom dock
    private let liveToggleBtn = UIButton(type: .system)
    private let shutterBtn = UIButton(type: .system)
    private let modesDockBtn = UIButton(type: .system)

    // 4-Tab Printing Processes Hub
    private let printHubBackdrop = UIView()
    private var activeHubTab = RovingStudioOverlay.tabPrint
    private var hubTabBtns: [UIButton] = []
    private let tabPrintPane = UIStackView()
    private let tabAutoPane = UIStackView()
    private let tabQueuePane = UIStackView()
    private let tabPrintersPane = UIStackView()

    // Tab 0: Instant Print
    private let instPreview = UIImageView()
    private let instMetaLabel = UILabel()
    private let instOverlayLabel = UILabel()
    private let instPrinterChip = UIButton(type: .system)
    private let instCopiesLabel = UILabel()
    private let instPaperStack = UIStackView()
    private var instShot: StudioShot?
    private var instCopies = 1
    private var instPaperKey = "4x6"

    // Tab 1: Auto-Print
    private let autoMasterCard = UIView()
    private let autoMasterSwitch = UISwitch()
    private let autoStatusLabel = UILabel()
    private let autoPrinterChip = UIButton(type: .system)
    private let autoCopiesStack = UIStackView()
    private let autoPaperStack = UIStackView()
    private let autoOverlayLabel = UILabel()

    // Tab 2: Queue
    private let queueSummaryLabel = UILabel()
    private let queuePrintAllBtn = UIButton(type: .system)
    private let queueRetryFailedBtn = UIButton(type: .system)
    private let queueListStack = UIStackView()

    // Tab 3: Printers
    private let printersStatusLabel = UILabel()
    private let printersListStack = UIStackView()

    // Lightroom-Style Mobile Editor Overlay
    private let editorOverlay = UIView()
    let cropCanvas = SnapseedCropCanvasView()
    private let undoBtn = UIButton(type: .system)
    private let redoBtn = UIButton(type: .system)
    private let autoFixBtn = UIButton(type: .system)
    private let splitBtn = UIButton(type: .system)
    private let moreBtn = UIButton(type: .system)
    private let histogramView = RgbHistogramView()
    private let histPillBtn = UIButton(type: .system)
    private var histogramVisible = true

    private var activeTool = RovingStudioOverlay.toolLooks
    private var toolRailButtons: [UIButton] = []
    private var toolPanes: [UIView] = []

    // Tool 0: Looks
    private let paneLooks = UIView()
    private let looksCardsStack = UIStackView()
    private var presetAmountSlider: StudioSliderRow!
    private var looksThumbBase: UIImage?
    private var lookThumbCache: [String: UIImage] = [:]

    // Tools 1, 2, 4: Light, Colour, Effects
    private let paneLight = UIView()
    private let paneColor = UIView()
    private let paneEffects = UIView()
    private var developSliders: [String: StudioSliderRow] = [:]

    // Tool 3: HSL Mixer
    private let paneHsl = UIView()
    private var selectedHslBand = 0
    private var hslDotButtons: [UIButton] = []
    private let hslBandLabel = UILabel()
    private var hslHueSlider: StudioSliderRow!
    private var hslSatSlider: StudioSliderRow!
    private var hslLumSlider: StudioSliderRow!

    // Tool 5 & 6: Skin & Masks
    let paneSkin = UIView()
    let paneMasks = UIView()
    let lookSkinSwitch = UISwitch()
    let lookSkinBox = UIStackView()
    let lookChipsHolder = UIStackView()
    let lookMaskPanel = UIStackView()
    var lookSkinOpen = false
    var lookSel = -1
    var lookOverlay = false
    var lookErase = false
    var lookDrag = ""
    var lookDragOffset = CGPoint.zero
    var lookMasksTabActive = false
    var lookBrushRadius: CGFloat = 0.04
    var lookBrushFeather = 50
    var lookSmallCache: (UIImage, DeskLook.Small)?

    // Tool 7: Crop & Reframe
    private let paneCrop = UIView()
    private var straightenRow: StudioSliderRow!
    private let aspectChipsStack = UIStackView()

    // Editor Session State (Undo/Redo + Copy/Paste)
    private var editorShotUrl: URL?
    var editorDraft = PhotoEdit()
    var editorSyncing = false
    private var historyStack: [PhotoEdit] = []
    private var historyIndex = -1
    private var copiedLook: PhotoEdit?

    // Wireless Camera Modal
    private let cameraModalBackdrop = UIView()
    private let cameraModalStatus = UILabel()
    private let cameraModalList = UIStackView()
    private let cameraFtpSwitch = UISwitch()
    private let cameraFtpInfo = UILabel()

    init(wirelessCam: WirelessCameraHelper, printerMgr: RovingPrinterManager) {
        self.wirelessCam = wirelessCam
        self.printerMgr = printerMgr
        super.init(frame: .zero)
        isHidden = true
        backgroundColor = studioColor("#0C0C10")
        buildLayout()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

    // MARK: - Thread-Safe State Queries (ZERO DispatchQueue.main.sync deadlocks!)

    func isStudioVisible() -> Bool {
        stateLock.lock(); defer { stateLock.unlock() }
        return studioVisibleFlag
    }

    func isLiveViewActive() -> Bool {
        liveLock.lock(); defer { liveLock.unlock() }
        return liveViewOn
    }

    // MARK: - Public Control

    func showStudio() {
        stateLock.lock(); studioVisibleFlag = true; stateLock.unlock()
        isHidden = false
        refreshTopPills()
        refreshStage()
    }

    func hideStudio() {
        stopLiveView()
        stateLock.lock(); studioVisibleFlag = false; stateLock.unlock()
        editorOverlay.isHidden = true
        printHubBackdrop.isHidden = true
        cameraModalBackdrop.isHidden = true
        isHidden = true
    }

    func showPrintHub(tab: Int = RovingStudioOverlay.tabPrint) {
        if isHidden { showStudio() }
        instShot = currentShot()
        instCopies = printerMgr.defaultCopies
        instPaperKey = printerMgr.activePaperKey
        printHubBackdrop.isHidden = false
        bringSubviewToFront(printHubBackdrop)
        selectHubTab(tab)
        if tab == Self.tabPrinters && !printerMgr.isScanning() {
            printerMgr.startAutoDiscovery { [weak self] in
                DispatchQueue.main.async {
                    self?.refreshHubUi()
                    self?.refreshTopPills()
                }
            }
        }
    }

    func showPrinterSheet() { showPrintHub(tab: Self.tabPrinters) }
    func showQueueSheet() { showPrintHub(tab: Self.tabQueue) }

    func showCameraSheet() {
        if isHidden { showStudio() }
        cameraModalBackdrop.isHidden = false
        bringSubviewToFront(cameraModalBackdrop)
        refreshCameraModal()
        if !wirelessCam.isScanning() {
            wirelessCam.scanAsync(
                onUpdate: { [weak self] _ in DispatchQueue.main.async { self?.refreshCameraModal() } },
                onDone: { [weak self] _ in
                    DispatchQueue.main.async {
                        self?.refreshCameraModal()
                        self?.refreshTopPills()
                    }
                }
            )
        }
    }

    func openEditorForFile(url: URL) {
        guard FileManager.default.fileExists(atPath: url.path) else {
            delegate?.studioShowToast("Photo file not found on device")
            return
        }
        stateLock.lock()
        if let idx = shots.firstIndex(where: { $0.url.path == url.path }) {
            currentIndex = idx
        } else {
            let df = DateFormatter()
            df.dateFormat = "HH:mm:ss"
            let dt = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date()
            shots.insert(StudioShot(url: url, timeStr: df.string(from: dt), edit: PhotoEdit()), at: 0)
            currentIndex = 0
        }
        stateLock.unlock()
        if isHidden { showStudio() }
        openSnapseedEditor()
    }

    func openSnapseedEditor() {
        stateLock.lock()
        guard !shots.isEmpty else { stateLock.unlock(); return }
        let idx = max(0, min(shots.count - 1, currentIndex))
        let target = shots[idx]
        stateLock.unlock()

        if isHidden { showStudio() }
        if isLiveViewActive() { stopLiveView() }
        printHubBackdrop.isHidden = true
        editorShotUrl = target.url
        editorDraft = target.edit
        resetHistory(with: editorDraft)
        lookSel = -1; lookOverlay = false; lookSkinOpen = false; lookDrag = ""
        looksThumbBase = nil
        lookThumbCache.removeAll()
        editorOverlay.isHidden = false
        bringSubviewToFront(editorOverlay)
        selectEditorTool(Self.toolLooks)

        let paper = printerMgr.paperFor(printerMgr.activePaperKey)
        cropCanvas.paperIsTwoUp = paper.twoUp
        cropCanvas.paperAspect = paper.twoUp ? (1.0 / 3.0) : CGFloat(min(paper.widthMm, paper.heightMm) / max(paper.widthMm, paper.heightMm))
        cropCanvas.baseImage = nil
        cropCanvas.splitCompare = false
        cropCanvas.splitPos = 0.5
        cropCanvas.comparingOriginal = false
        cropCanvas.edit = editorDraft
        updateSplitButtonUi()
        updateHistogramVisibility()
        syncEditorControls()

        // Presets saved on the laptop desk since the last check show up without restarting the app.
        delegate?.studioRefreshDeskEditPresets { [weak self] in
            guard let self = self, !self.editorOverlay.isHidden else { return }
            self.rebuildLookCards()
        }

        stateLock.lock(); sheetRenderGen += 1; let gen = sheetRenderGen; stateLock.unlock()
        let ovPath = printerMgr.activeOverlayPath
        renderQueue.async { [weak self] in
            guard let self = self else { return }
            self.stateLock.lock(); let stale = (gen != self.sheetRenderGen); self.stateLock.unlock()
            if stale { return }
            let base = self.printerMgr.loadBasePreviewImage(sourceUrl: target.url, maxPixelSize: 1280)
            let ov = self.printerMgr.loadOverlayPreviewImage(overlayPath: ovPath, maxPixelSize: 1280)
            let thumbBase = base.map { Self.makeSmallThumb($0, maxSide: 140) }
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.stateLock.lock(); let ok = (gen == self.sheetRenderGen); self.stateLock.unlock()
                if ok && !self.editorOverlay.isHidden {
                    self.looksThumbBase = thumbBase
                    self.cropCanvas.baseImage = base
                    self.cropCanvas.overlayImage = ov
                    self.rebuildLookCards()
                }
            }
        }
    }

    func restoreExistingShots(from dir: URL) {
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        let sorted = files
            .filter { $0.pathExtension.lowercased() == "jpg" || $0.pathExtension.lowercased() == "jpeg" }
            .sorted { a, b in
                let da = (try? a.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
                let db = (try? b.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
                return da > db
            }
            .prefix(80)
        let df = DateFormatter()
        df.dateFormat = "HH:mm:ss"
        stateLock.lock()
        for f in sorted {
            if !shots.contains(where: { $0.url.path == f.path }) {
                let dt = (try? f.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date()
                shots.append(StudioShot(url: f, timeStr: df.string(from: dt), edit: PhotoEdit()))
            }
        }
        stateLock.unlock()
    }

    func onNewPhotoCaptured(url: URL, defaultBrightness: Int = 0) {
        let df = DateFormatter()
        df.dateFormat = "HH:mm:ss"
        let ts = df.string(from: Date())
        stateLock.lock()
        var initEdit: PhotoEdit
        if applyToneToNewShots {
            initEdit = defaultToneTemplate.resetCrop()
        } else {
            initEdit = PhotoEdit(exposure: defaultBrightness)
        }
        let shot = StudioShot(url: url, timeStr: ts, edit: initEdit)
        shots.insert(shot, at: 0)
        if shots.count > 150 { shots.removeLast(shots.count - 150) }
        currentIndex = 0
        stateLock.unlock()

        if printerMgr.autoPrintEnabled, let t = printerMgr.activeTarget, !t.needsPin {
            printerMgr.enqueuePrint(
                sourceUrl: url,
                label: "Shot \(ts)",
                copies: printerMgr.defaultCopies,
                paperKey: printerMgr.activePaperKey,
                brightness: initEdit.exposure,
                overlayPath: printerMgr.activeOverlayPath,
                forcePrintNow: true,
                edit: initEdit
            )
        }

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.refreshTopPills()
            if !self.isHidden && !self.isLiveViewActive() {
                self.refreshStage()
            } else if !self.isHidden {
                self.refreshCounter()
            }
        }
    }

    func refreshAllUi() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.refreshTopPills()
            if !self.printHubBackdrop.isHidden { self.refreshHubUi() }
            if !self.cameraModalBackdrop.isHidden { self.refreshCameraModal() }
        }
    }

    func stopLiveView() {
        liveLock.lock()
        liveViewOn = false
        let t = liveThread
        liveThread = nil
        liveLock.unlock()
        t?.cancel()
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.liveToggleBtn.setTitle("LIVE\nOff", for: .normal)
            self.liveToggleBtn.backgroundColor = studioColor("#242430")
            self.liveToggleBtn.setTitleColor(studioColor("#D4D1DC"), for: .normal)
            self.liveBadge.isHidden = true
            self.refreshStage()
        }
    }

    private func currentShot() -> StudioShot? {
        stateLock.lock(); defer { stateLock.unlock() }
        guard !shots.isEmpty else { return nil }
        return shots[max(0, min(shots.count - 1, currentIndex))]
    }

    // MARK: - Main Studio Layout

    private func buildLayout() {
        let rootStack = UIStackView()
        rootStack.axis = .vertical
        rootStack.spacing = 0
        rootStack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(rootStack)

        NSLayoutConstraint.activate([
            rootStack.topAnchor.constraint(equalTo: safeAreaLayoutGuide.topAnchor),
            rootStack.leadingAnchor.constraint(equalTo: safeAreaLayoutGuide.leadingAnchor),
            rootStack.trailingAnchor.constraint(equalTo: safeAreaLayoutGuide.trailingAnchor),
            rootStack.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor)
        ])

        // 1. Compact Top Status Bar: [←] [Camera] [Printer] [Grid]
        let topBar = UIStackView()
        topBar.axis = .horizontal
        topBar.alignment = .center
        topBar.spacing = 7
        topBar.backgroundColor = studioColor("#13131A")
        topBar.layoutMargins = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
        topBar.isLayoutMarginsRelativeArrangement = true

        let backBtn = makePill("←", bg: "#242432", fg: .white, action: #selector(backTapped))
        backBtn.widthAnchor.constraint(equalToConstant: 38).isActive = true

        configurePill(camPillBtn, title: "Camera", bg: "#3B1E1C", fg: .white, action: #selector(camPillTapped))
        camPillBtn.titleLabel?.lineBreakMode = .byTruncatingTail
        configurePill(printerPillBtn, title: "Printer", bg: "#3B1E1C", fg: .white, action: #selector(printerPillTapped))
        printerPillBtn.titleLabel?.lineBreakMode = .byTruncatingTail

        let gridBtn = makePill("Grid", bg: "#242432", fg: studioColor("#E2DFEA"), action: #selector(gridTapped))
        gridBtn.widthAnchor.constraint(equalToConstant: 52).isActive = true

        topBar.addArrangedSubview(backBtn)
        topBar.addArrangedSubview(camPillBtn)
        topBar.addArrangedSubview(printerPillBtn)
        topBar.addArrangedSubview(gridBtn)
        camPillBtn.widthAnchor.constraint(equalTo: printerPillBtn.widthAnchor, multiplier: 0.92).isActive = true
        rootStack.addArrangedSubview(topBar)

        // 2. Center Full-Bleed Stage
        let stageContainer = UIView()
        stageContainer.backgroundColor = studioColor("#09090D")
        stageContainer.translatesAutoresizingMaskIntoConstraints = false
        stageContainer.setContentHuggingPriority(.defaultLow, for: .vertical)

        stageImageView.contentMode = .scaleAspectFit
        stageImageView.isUserInteractionEnabled = true
        stageImageView.translatesAutoresizingMaskIntoConstraints = false
        stageContainer.addSubview(stageImageView)

        let tapStage = UITapGestureRecognizer(target: self, action: #selector(stageTapped))
        let swipeLeft = UISwipeGestureRecognizer(target: self, action: #selector(swipedLeft))
        swipeLeft.direction = .left
        let swipeRight = UISwipeGestureRecognizer(target: self, action: #selector(swipedRight))
        swipeRight.direction = .right
        stageImageView.addGestureRecognizer(tapStage)
        stageImageView.addGestureRecognizer(swipeLeft)
        stageImageView.addGestureRecognizer(swipeRight)

        // Empty State
        emptyBox.axis = .vertical
        emptyBox.alignment = .center
        emptyBox.spacing = 8
        emptyBox.translatesAutoresizingMaskIntoConstraints = false
        let emptyTitle = UILabel()
        emptyTitle.text = "Photoman Studio"
        emptyTitle.font = .boldSystemFont(ofSize: 20)
        emptyTitle.textColor = studioColor("#F4F2F8")
        let emptySub = UILabel()
        emptySub.text = "Connect your camera over Wi-Fi, FTP, or USB to shoot, grade in Lightroom style, and print on the spot."
        emptySub.font = .systemFont(ofSize: 12.5)
        emptySub.textColor = studioColor("#9B97A8")
        emptySub.textAlignment = .center
        emptySub.numberOfLines = 0
        emptyBox.addArrangedSubview(emptyTitle)
        emptyBox.addArrangedSubview(emptySub)

        let eStack = UIStackView()
        eStack.axis = .vertical
        eStack.spacing = 8
        eStack.translatesAutoresizingMaskIntoConstraints = false
        eStack.widthAnchor.constraint(equalToConstant: 248).isActive = true
        eStack.addArrangedSubview(makeActionBtn("Connect Camera (Wi-Fi / FTP)", bg: "#D9462F", height: 42, action: #selector(camPillTapped)))
        eStack.addArrangedSubview(makeActionBtn("Printers & Auto-Print", bg: "#1B7358", height: 42, action: #selector(printerPillTapped)))
        eStack.addArrangedSubview(makeActionBtn("Pick PNG Event Frame", bg: "#2B2B3A", height: 42, action: #selector(pickOverlayTapped)))
        eStack.addArrangedSubview(makeActionBtn("Shoot with iPhone Camera", bg: "#22222E", height: 42, action: #selector(phoneCamTapped)))
        emptyBox.addArrangedSubview(eStack)
        stageContainer.addSubview(emptyBox)

        // Floating Badges
        liveBadge.text = "  ● LIVE  "
        liveBadge.font = .boldSystemFont(ofSize: 11)
        liveBadge.textColor = .white
        liveBadge.backgroundColor = studioColor("#DC2626")
        liveBadge.layer.cornerRadius = 10
        liveBadge.layer.masksToBounds = true
        liveBadge.isHidden = true
        liveBadge.translatesAutoresizingMaskIntoConstraints = false
        stageContainer.addSubview(liveBadge)

        editedBadge.text = "  ● Edited  "
        editedBadge.font = .boldSystemFont(ofSize: 11)
        editedBadge.textColor = .white
        editedBadge.backgroundColor = studioColor("#D9462F").withAlphaComponent(0.92)
        editedBadge.layer.cornerRadius = 10
        editedBadge.layer.masksToBounds = true
        editedBadge.isHidden = true
        editedBadge.translatesAutoresizingMaskIntoConstraints = false
        stageContainer.addSubview(editedBadge)

        // Floating Direct Action Bar: [✎ Edit] [Print] [To Desk]
        stageQuickRow.axis = .horizontal
        stageQuickRow.spacing = 8
        stageQuickRow.isHidden = true
        stageQuickRow.translatesAutoresizingMaskIntoConstraints = false
        let editPill = makePill("✎ Edit", bg: "#D9462F", fg: .white, action: #selector(openEditorTapped))
        editPill.layer.cornerRadius = 18
        editPill.contentEdgeInsets = UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 16)
        let printPill = makePill("Print", bg: "#1B7358", fg: .white, action: #selector(stageTapped))
        printPill.layer.cornerRadius = 18
        printPill.contentEdgeInsets = UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 16)
        let deskPill = makePill("To Desk", bg: "#242432", fg: studioColor("#F4F2F8"), action: #selector(stageSendToDeskTapped))
        deskPill.layer.cornerRadius = 18
        deskPill.contentEdgeInsets = UIEdgeInsets(top: 8, left: 14, bottom: 8, right: 14)
        deskPill.layer.borderWidth = 1
        deskPill.layer.borderColor = studioColor("#38384D").cgColor
        stageQuickRow.addArrangedSubview(editPill)
        stageQuickRow.addArrangedSubview(printPill)
        stageQuickRow.addArrangedSubview(deskPill)
        stageContainer.addSubview(stageQuickRow)

        NSLayoutConstraint.activate([
            stageImageView.topAnchor.constraint(equalTo: stageContainer.topAnchor, constant: 8),
            stageImageView.leadingAnchor.constraint(equalTo: stageContainer.leadingAnchor, constant: 8),
            stageImageView.trailingAnchor.constraint(equalTo: stageContainer.trailingAnchor, constant: -8),
            stageImageView.bottomAnchor.constraint(equalTo: stageContainer.bottomAnchor, constant: -54),

            emptyBox.centerXAnchor.constraint(equalTo: stageContainer.centerXAnchor),
            emptyBox.centerYAnchor.constraint(equalTo: stageContainer.centerYAnchor),
            emptyBox.leadingAnchor.constraint(greaterThanOrEqualTo: stageContainer.leadingAnchor, constant: 24),
            emptyBox.trailingAnchor.constraint(lessThanOrEqualTo: stageContainer.trailingAnchor, constant: -24),

            liveBadge.topAnchor.constraint(equalTo: stageContainer.topAnchor, constant: 12),
            liveBadge.leadingAnchor.constraint(equalTo: stageContainer.leadingAnchor, constant: 12),
            liveBadge.heightAnchor.constraint(equalToConstant: 24),

            editedBadge.topAnchor.constraint(equalTo: stageContainer.topAnchor, constant: 12),
            editedBadge.trailingAnchor.constraint(equalTo: stageContainer.trailingAnchor, constant: -12),
            editedBadge.heightAnchor.constraint(equalToConstant: 24),

            stageQuickRow.centerXAnchor.constraint(equalTo: stageContainer.centerXAnchor),
            stageQuickRow.bottomAnchor.constraint(equalTo: stageContainer.bottomAnchor, constant: -10),
            stageQuickRow.heightAnchor.constraint(equalToConstant: 36)
        ])
        rootStack.addArrangedSubview(stageContainer)

        // 3. Counter + 24-Shot Scrollable Filmstrip Scrubber
        let stripWrap = UIStackView()
        stripWrap.axis = .vertical
        stripWrap.spacing = 4
        stripWrap.backgroundColor = studioColor("#111117")
        stripWrap.layoutMargins = UIEdgeInsets(top: 5, left: 10, bottom: 6, right: 10)
        stripWrap.isLayoutMarginsRelativeArrangement = true

        counterLabel.text = "0 / 0 · Take a shot or press camera shutter"
        counterLabel.font = .systemFont(ofSize: 11, weight: .semibold)
        counterLabel.textColor = studioColor("#9B97A8")
        counterLabel.textAlignment = .center
        stripWrap.addArrangedSubview(counterLabel)

        filmstripScroll.showsHorizontalScrollIndicator = false
        filmstripScroll.isHidden = true
        filmstripScroll.heightAnchor.constraint(equalToConstant: 50).isActive = true
        filmstripStack.axis = .horizontal
        filmstripStack.spacing = 6
        filmstripStack.alignment = .center
        filmstripStack.translatesAutoresizingMaskIntoConstraints = false
        filmstripScroll.addSubview(filmstripStack)
        NSLayoutConstraint.activate([
            filmstripStack.topAnchor.constraint(equalTo: filmstripScroll.topAnchor),
            filmstripStack.bottomAnchor.constraint(equalTo: filmstripScroll.bottomAnchor),
            filmstripStack.leadingAnchor.constraint(equalTo: filmstripScroll.leadingAnchor),
            filmstripStack.trailingAnchor.constraint(equalTo: filmstripScroll.trailingAnchor),
            filmstripStack.heightAnchor.constraint(equalToConstant: 50)
        ])
        stripWrap.addArrangedSubview(filmstripScroll)
        rootStack.addArrangedSubview(stripWrap)

        // 4. Clean Bottom Dock: [LIVE] · (Shutter) · [Modes]
        let bottomBar = UIView()
        bottomBar.backgroundColor = studioColor("#13131A")
        bottomBar.translatesAutoresizingMaskIntoConstraints = false
        bottomBar.heightAnchor.constraint(equalToConstant: 84).isActive = true

        liveToggleBtn.setTitle("LIVE\nOff", for: .normal)
        liveToggleBtn.titleLabel?.numberOfLines = 2
        liveToggleBtn.titleLabel?.textAlignment = .center
        liveToggleBtn.titleLabel?.font = .boldSystemFont(ofSize: 12)
        liveToggleBtn.setTitleColor(studioColor("#D4D1DC"), for: .normal)
        liveToggleBtn.backgroundColor = studioColor("#242432")
        liveToggleBtn.layer.cornerRadius = 14
        liveToggleBtn.translatesAutoresizingMaskIntoConstraints = false
        liveToggleBtn.addTarget(self, action: #selector(liveViewTapped), for: .touchUpInside)

        shutterBtn.setTitle("", for: .normal)
        shutterBtn.backgroundColor = .white
        shutterBtn.layer.cornerRadius = 33
        shutterBtn.layer.borderWidth = 3.5
        shutterBtn.layer.borderColor = studioColor("#D9462F").cgColor
        shutterBtn.translatesAutoresizingMaskIntoConstraints = false
        shutterBtn.addTarget(self, action: #selector(shutterTapped), for: .touchUpInside)

        modesDockBtn.setTitle("Print Hub\nManual", for: .normal)
        modesDockBtn.titleLabel?.numberOfLines = 2
        modesDockBtn.titleLabel?.textAlignment = .center
        modesDockBtn.titleLabel?.font = .boldSystemFont(ofSize: 12)
        modesDockBtn.setTitleColor(.white, for: .normal)
        modesDockBtn.backgroundColor = studioColor("#242432")
        modesDockBtn.layer.cornerRadius = 14
        modesDockBtn.translatesAutoresizingMaskIntoConstraints = false
        modesDockBtn.addTarget(self, action: #selector(modesDockTapped), for: .touchUpInside)

        bottomBar.addSubview(liveToggleBtn)
        bottomBar.addSubview(shutterBtn)
        bottomBar.addSubview(modesDockBtn)

        NSLayoutConstraint.activate([
            shutterBtn.centerXAnchor.constraint(equalTo: bottomBar.centerXAnchor),
            shutterBtn.centerYAnchor.constraint(equalTo: bottomBar.centerYAnchor),
            shutterBtn.widthAnchor.constraint(equalToConstant: 66),
            shutterBtn.heightAnchor.constraint(equalToConstant: 66),

            liveToggleBtn.leadingAnchor.constraint(equalTo: bottomBar.leadingAnchor, constant: 16),
            liveToggleBtn.trailingAnchor.constraint(equalTo: shutterBtn.leadingAnchor, constant: -16),
            liveToggleBtn.centerYAnchor.constraint(equalTo: bottomBar.centerYAnchor),
            liveToggleBtn.heightAnchor.constraint(equalToConstant: 48),

            modesDockBtn.leadingAnchor.constraint(equalTo: shutterBtn.trailingAnchor, constant: 16),
            modesDockBtn.trailingAnchor.constraint(equalTo: bottomBar.trailingAnchor, constant: -16),
            modesDockBtn.centerYAnchor.constraint(equalTo: bottomBar.centerYAnchor),
            modesDockBtn.heightAnchor.constraint(equalToConstant: 48)
        ])
        rootStack.addArrangedSubview(bottomBar)

        buildPrintHubOverlay()
        buildSnapseedEditorOverlay()
        buildCameraModal()
    }

    // MARK: - 4-TAB PRINTING PROCESSES HUB

    private func buildPrintHubOverlay() {
        setupModalBackdrop(printHubBackdrop)
        let card = makeSheetCard(in: printHubBackdrop, maxHeightRatio: 0.86)

        let outer = UIStackView()
        outer.axis = .vertical
        outer.spacing = 10
        outer.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(outer)
        NSLayoutConstraint.activate([
            outer.topAnchor.constraint(equalTo: card.topAnchor, constant: 14),
            outer.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            outer.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            outer.bottomAnchor.constraint(equalTo: card.safeAreaLayoutGuide.bottomAnchor, constant: -14)
        ])

        // Header
        let hdr = UIStackView()
        hdr.axis = .horizontal
        hdr.alignment = .center
        let title = UILabel()
        title.text = "🖨️ Printing Center"
        title.font = .boldSystemFont(ofSize: 18)
        title.textColor = .white
        let closeBtn = makePill("✕", bg: "#2B2B38", fg: .white, action: #selector(closePrintHub))
        hdr.addArrangedSubview(title)
        hdr.addArrangedSubview(closeBtn)
        outer.addArrangedSubview(hdr)

        // 4-Tab Segmented Bar
        let tabBar = UIStackView()
        tabBar.axis = .horizontal
        tabBar.spacing = 4
        tabBar.distribution = .fillEqually
        tabBar.backgroundColor = studioColor("#101017")
        tabBar.layer.cornerRadius = 12
        tabBar.layoutMargins = UIEdgeInsets(top: 4, left: 4, bottom: 4, right: 4)
        tabBar.isLayoutMarginsRelativeArrangement = true

        hubTabBtns.removeAll()
        let tabNames = ["🖨️ Print", "⚡ Auto", "📋 Queue", "📡 Printers"]
        for (i, nm) in tabNames.enumerated() {
            let b = UIButton(type: .system)
            b.tag = i
            b.setTitle(nm, for: .normal)
            b.titleLabel?.font = .boldSystemFont(ofSize: 11.5)
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            b.titleLabel?.minimumScaleFactor = 0.8
            b.layer.cornerRadius = 9
            b.heightAnchor.constraint(equalToConstant: 36).isActive = true
            b.addTarget(self, action: #selector(hubTabTapped(_:)), for: .touchUpInside)
            hubTabBtns.append(b)
            tabBar.addArrangedSubview(b)
        }
        outer.addArrangedSubview(tabBar)

        // Scrollable Tab Panes
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.heightAnchor.constraint(greaterThanOrEqualToConstant: 320).isActive = true
        outer.addArrangedSubview(scroll)

        let bodyWrap = UIStackView()
        bodyWrap.axis = .vertical
        bodyWrap.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(bodyWrap)
        NSLayoutConstraint.activate([
            bodyWrap.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            bodyWrap.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor),
            bodyWrap.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor),
            bodyWrap.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -16)
        ])

        buildTabPrintPane()
        buildTabAutoPane()
        buildTabQueuePane()
        buildTabPrintersPane()

        bodyWrap.addArrangedSubview(tabPrintPane)
        bodyWrap.addArrangedSubview(tabAutoPane)
        bodyWrap.addArrangedSubview(tabQueuePane)
        bodyWrap.addArrangedSubview(tabPrintersPane)
    }

    // Tab 0: Instant Single-Photo Print
    private func buildTabPrintPane() {
        tabPrintPane.axis = .vertical
        tabPrintPane.spacing = 10

        let topRow = UIStackView()
        topRow.axis = .horizontal
        topRow.spacing = 12
        topRow.alignment = .center

        instPreview.contentMode = .scaleAspectFit
        instPreview.backgroundColor = studioColor("#0D0D12")
        instPreview.layer.cornerRadius = 10
        instPreview.clipsToBounds = true
        instPreview.isUserInteractionEnabled = true
        instPreview.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(openEditorTapped)))
        instPreview.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            instPreview.widthAnchor.constraint(equalToConstant: 96),
            instPreview.heightAnchor.constraint(equalToConstant: 124)
        ])

        let infoCol = UIStackView()
        infoCol.axis = .vertical
        infoCol.spacing = 6
        instMetaLabel.text = "No photo selected"
        instMetaLabel.font = .boldSystemFont(ofSize: 13.5)
        instMetaLabel.textColor = .white
        infoCol.addArrangedSubview(instMetaLabel)
        infoCol.addArrangedSubview(makeActionBtn("✂️ Reframe, Crop & Tune", bg: "#4F46E5", height: 38, action: #selector(openEditorTapped)))

        let ovRow = UIStackView()
        ovRow.axis = .horizontal
        ovRow.spacing = 6
        ovRow.addArrangedSubview(makeActionBtn("🖼️ PNG Frame", bg: "#2C2C3C", height: 34, action: #selector(pickOverlayTapped)))
        let clrBtn = makeActionBtn("Clear", bg: "#262632", height: 34, action: #selector(clearOverlayTapped))
        clrBtn.widthAnchor.constraint(equalToConstant: 64).isActive = true
        ovRow.addArrangedSubview(clrBtn)
        infoCol.addArrangedSubview(ovRow)

        instOverlayLabel.text = "Frame: None"
        instOverlayLabel.font = .systemFont(ofSize: 11)
        instOverlayLabel.textColor = studioColor("#9A95A5")
        infoCol.addArrangedSubview(instOverlayLabel)

        topRow.addArrangedSubview(instPreview)
        topRow.addArrangedSubview(infoCol)
        tabPrintPane.addArrangedSubview(topRow)

        instPrinterChip.contentHorizontalAlignment = .left
        instPrinterChip.contentEdgeInsets = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
        instPrinterChip.titleLabel?.font = .boldSystemFont(ofSize: 12.5)
        instPrinterChip.setTitleColor(.white, for: .normal)
        instPrinterChip.backgroundColor = studioColor("#232332")
        instPrinterChip.layer.cornerRadius = 10
        instPrinterChip.addTarget(self, action: #selector(jumpToPrintersTab), for: .touchUpInside)
        tabPrintPane.addArrangedSubview(instPrinterChip)

        // Copies stepper
        let copyCard = UIStackView()
        copyCard.axis = .horizontal
        copyCard.alignment = .center
        copyCard.spacing = 10
        copyCard.backgroundColor = studioColor("#20202C")
        copyCard.layer.cornerRadius = 12
        copyCard.layoutMargins = UIEdgeInsets(top: 8, left: 12, bottom: 8, right: 12)
        copyCard.isLayoutMarginsRelativeArrangement = true
        let copyLbl = UILabel()
        copyLbl.text = "Copies"
        copyLbl.font = .boldSystemFont(ofSize: 14)
        copyLbl.textColor = .white
        let minus = makePill("−", bg: "#2F2F40", fg: .white, action: #selector(copiesMinusTapped))
        instCopiesLabel.text = "1"
        instCopiesLabel.font = .boldSystemFont(ofSize: 17)
        instCopiesLabel.textColor = .white
        instCopiesLabel.textAlignment = .center
        instCopiesLabel.widthAnchor.constraint(equalToConstant: 38).isActive = true
        let plus = makePill("+", bg: "#2F2F40", fg: .white, action: #selector(copiesPlusTapped))
        copyCard.addArrangedSubview(copyLbl)
        copyCard.addArrangedSubview(minus)
        copyCard.addArrangedSubview(instCopiesLabel)
        copyCard.addArrangedSubview(plus)
        tabPrintPane.addArrangedSubview(copyCard)

        // Paper sizes
        let pScroll = UIScrollView()
        pScroll.showsHorizontalScrollIndicator = false
        pScroll.heightAnchor.constraint(equalToConstant: 36).isActive = true
        instPaperStack.axis = .horizontal
        instPaperStack.spacing = 6
        instPaperStack.translatesAutoresizingMaskIntoConstraints = false
        pScroll.addSubview(instPaperStack)
        NSLayoutConstraint.activate([
            instPaperStack.topAnchor.constraint(equalTo: pScroll.topAnchor),
            instPaperStack.bottomAnchor.constraint(equalTo: pScroll.bottomAnchor),
            instPaperStack.leadingAnchor.constraint(equalTo: pScroll.leadingAnchor),
            instPaperStack.trailingAnchor.constraint(equalTo: pScroll.trailingAnchor),
            instPaperStack.heightAnchor.constraint(equalToConstant: 34)
        ])
        tabPrintPane.addArrangedSubview(pScroll)

        // Two crystal-clear primary actions: [🖨️ Print Now] + [➕ Add to Queue]
        let ctaRow = UIStackView()
        ctaRow.axis = .horizontal
        ctaRow.spacing = 8
        let printNowBtn = makeActionBtn("🖨️ Print Now", bg: "#2EA66B", height: 48, action: #selector(printNowTapped))
        let addQueueBtn = makeActionBtn("➕ Add to Queue", bg: "#D97706", height: 48, action: #selector(addToQueueTapped))
        ctaRow.addArrangedSubview(printNowBtn)
        ctaRow.addArrangedSubview(addQueueBtn)
        printNowBtn.widthAnchor.constraint(equalTo: addQueueBtn.widthAnchor, multiplier: 1.25).isActive = true
        tabPrintPane.addArrangedSubview(ctaRow)

        tabPrintPane.addArrangedSubview(makeActionBtn("💻 Send to Laptop Photographer Desk", bg: "#252736", height: 40, action: #selector(sendToDeskTapped)))
    }

    // Tab 1: Auto-Print Mode
    private func buildTabAutoPane() {
        tabAutoPane.axis = .vertical
        tabAutoPane.spacing = 12
        tabAutoPane.isHidden = true

        autoMasterCard.backgroundColor = studioColor("#20202C")
        autoMasterCard.layer.cornerRadius = 14
        autoMasterCard.layer.borderWidth = 1.5
        autoMasterCard.layer.borderColor = UIColor.clear.cgColor

        let mRow = UIStackView()
        mRow.axis = .horizontal
        mRow.alignment = .center
        mRow.spacing = 10
        mRow.translatesAutoresizingMaskIntoConstraints = false
        autoMasterCard.addSubview(mRow)
        NSLayoutConstraint.activate([
            mRow.topAnchor.constraint(equalTo: autoMasterCard.topAnchor, constant: 14),
            mRow.leadingAnchor.constraint(equalTo: autoMasterCard.leadingAnchor, constant: 14),
            mRow.trailingAnchor.constraint(equalTo: autoMasterCard.trailingAnchor, constant: -14),
            mRow.bottomAnchor.constraint(equalTo: autoMasterCard.bottomAnchor, constant: -14)
        ])
        let mCol = UIStackView()
        mCol.axis = .vertical
        mCol.spacing = 4
        let mTitle = UILabel()
        mTitle.text = "⚡ Auto-Print Every New Shot"
        mTitle.font = .boldSystemFont(ofSize: 15.5)
        mTitle.textColor = .white
        autoStatusLabel.text = "OFF — photos wait until you tap Print."
        autoStatusLabel.font = .systemFont(ofSize: 12)
        autoStatusLabel.textColor = studioColor("#B5AFC4")
        autoStatusLabel.numberOfLines = 0
        mCol.addArrangedSubview(mTitle)
        mCol.addArrangedSubview(autoStatusLabel)
        autoMasterSwitch.onTintColor = studioColor("#2EA66B")
        autoMasterSwitch.addTarget(self, action: #selector(autoMasterSwitchChanged), for: .valueChanged)
        mRow.addArrangedSubview(mCol)
        mRow.addArrangedSubview(autoMasterSwitch)
        tabAutoPane.addArrangedSubview(autoMasterCard)

        autoPrinterChip.contentHorizontalAlignment = .left
        autoPrinterChip.contentEdgeInsets = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
        autoPrinterChip.titleLabel?.font = .boldSystemFont(ofSize: 12.5)
        autoPrinterChip.setTitleColor(.white, for: .normal)
        autoPrinterChip.backgroundColor = studioColor("#232332")
        autoPrinterChip.layer.cornerRadius = 10
        autoPrinterChip.addTarget(self, action: #selector(jumpToPrintersTab), for: .touchUpInside)
        tabAutoPane.addArrangedSubview(autoPrinterChip)

        let cpTitle = UILabel()
        cpTitle.text = "Auto-Print Copies per Shot"
        cpTitle.font = .boldSystemFont(ofSize: 12)
        cpTitle.textColor = studioColor("#9A95A5")
        tabAutoPane.addArrangedSubview(cpTitle)

        autoCopiesStack.axis = .horizontal
        autoCopiesStack.spacing = 8
        autoCopiesStack.distribution = .fillEqually
        tabAutoPane.addArrangedSubview(autoCopiesStack)

        let apTitle = UILabel()
        apTitle.text = "Default Paper Size"
        apTitle.font = .boldSystemFont(ofSize: 12)
        apTitle.textColor = studioColor("#9A95A5")
        tabAutoPane.addArrangedSubview(apTitle)

        let apScroll = UIScrollView()
        apScroll.showsHorizontalScrollIndicator = false
        apScroll.heightAnchor.constraint(equalToConstant: 36).isActive = true
        autoPaperStack.axis = .horizontal
        autoPaperStack.spacing = 6
        autoPaperStack.translatesAutoresizingMaskIntoConstraints = false
        apScroll.addSubview(autoPaperStack)
        NSLayoutConstraint.activate([
            autoPaperStack.topAnchor.constraint(equalTo: apScroll.topAnchor),
            autoPaperStack.bottomAnchor.constraint(equalTo: apScroll.bottomAnchor),
            autoPaperStack.leadingAnchor.constraint(equalTo: apScroll.leadingAnchor),
            autoPaperStack.trailingAnchor.constraint(equalTo: apScroll.trailingAnchor),
            autoPaperStack.heightAnchor.constraint(equalToConstant: 34)
        ])
        tabAutoPane.addArrangedSubview(apScroll)

        let ovCard = UIStackView()
        ovCard.axis = .horizontal
        ovCard.alignment = .center
        ovCard.spacing = 8
        ovCard.backgroundColor = studioColor("#20202C")
        ovCard.layer.cornerRadius = 12
        ovCard.layoutMargins = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
        ovCard.isLayoutMarginsRelativeArrangement = true
        autoOverlayLabel.text = "Event PNG Frame: None"
        autoOverlayLabel.font = .boldSystemFont(ofSize: 12.5)
        autoOverlayLabel.textColor = .white
        ovCard.addArrangedSubview(autoOverlayLabel)
        ovCard.addArrangedSubview(makePill("Pick Frame", bg: "#4F46E5", fg: .white, action: #selector(pickOverlayTapped)))
        tabAutoPane.addArrangedSubview(ovCard)
    }

    // Tab 2: Print Queue Manager
    private func buildTabQueuePane() {
        tabQueuePane.axis = .vertical
        tabQueuePane.spacing = 10
        tabQueuePane.isHidden = true

        queueSummaryLabel.text = "Queue is empty"
        queueSummaryLabel.font = .systemFont(ofSize: 12.5)
        queueSummaryLabel.textColor = studioColor("#B5AFC4")
        queueSummaryLabel.numberOfLines = 0
        tabQueuePane.addArrangedSubview(queueSummaryLabel)

        let actRow = UIStackView()
        actRow.axis = .horizontal
        actRow.spacing = 6
        queuePrintAllBtn.setTitle("▶ Print All", for: .normal)
        queuePrintAllBtn.setTitleColor(.white, for: .normal)
        queuePrintAllBtn.titleLabel?.font = .boldSystemFont(ofSize: 12.5)
        queuePrintAllBtn.backgroundColor = studioColor("#2EA66B")
        queuePrintAllBtn.layer.cornerRadius = 10
        queuePrintAllBtn.heightAnchor.constraint(equalToConstant: 40).isActive = true
        queuePrintAllBtn.addTarget(self, action: #selector(printAllQueuedTapped), for: .touchUpInside)

        queueRetryFailedBtn.setTitle("🔄 Retry Failed", for: .normal)
        queueRetryFailedBtn.setTitleColor(.white, for: .normal)
        queueRetryFailedBtn.titleLabel?.font = .boldSystemFont(ofSize: 12)
        queueRetryFailedBtn.backgroundColor = studioColor("#D97706")
        queueRetryFailedBtn.layer.cornerRadius = 10
        queueRetryFailedBtn.heightAnchor.constraint(equalToConstant: 40).isActive = true
        queueRetryFailedBtn.addTarget(self, action: #selector(retryAllFailedTapped), for: .touchUpInside)

        let clearBtn = makeActionBtn("🧹 Clear", bg: "#2B2B38", height: 40, action: #selector(clearDoneJobsTapped))
        clearBtn.widthAnchor.constraint(equalToConstant: 78).isActive = true

        actRow.addArrangedSubview(queuePrintAllBtn)
        actRow.addArrangedSubview(queueRetryFailedBtn)
        actRow.addArrangedSubview(clearBtn)
        tabQueuePane.addArrangedSubview(actRow)

        queueListStack.axis = .vertical
        queueListStack.spacing = 8
        tabQueuePane.addArrangedSubview(queueListStack)
    }

    // Tab 3: Auto-Connect Printers Hub
    private func buildTabPrintersPane() {
        tabPrintersPane.axis = .vertical
        tabPrintersPane.spacing = 10
        tabPrintersPane.isHidden = true

        printersStatusLabel.text = "Searching Wi-Fi Direct (Epson L8050, Canon SELPHY), Wi-Fi LAN, AirPrint, Bluetooth & Laptop…"
        printersStatusLabel.font = .systemFont(ofSize: 12)
        printersStatusLabel.textColor = studioColor("#B5AFC4")
        printersStatusLabel.numberOfLines = 0
        tabPrintersPane.addArrangedSubview(printersStatusLabel)

        let row1 = UIStackView()
        row1.axis = .horizontal
        row1.spacing = 6
        row1.distribution = .fillEqually
        row1.addArrangedSubview(makeActionBtn("🔄 Scan All", bg: "#1D4ED8", height: 38, action: #selector(rescanPrintersTapped)))
        row1.addArrangedSubview(makeActionBtn("📷 Station QR", bg: "#C93D27", height: 38, action: #selector(scanQrFromModal)))
        row1.addArrangedSubview(makeActionBtn("➕ IP", bg: "#2B2B38", height: 38, action: #selector(addPrinterIpTapped)))
        tabPrintersPane.addArrangedSubview(row1)

        let row2 = UIStackView()
        row2.axis = .horizontal
        row2.spacing = 6
        row2.distribution = .fillEqually
        row2.addArrangedSubview(makeActionBtn("📡 Pick AirPrint", bg: "#1E3A5F", height: 38, action: #selector(pickAirPrintTapped)))
        row2.addArrangedSubview(makeActionBtn("🔵 BLE Thermal", bg: "#312E81", height: 38, action: #selector(connectBlePrinterTapped)))
        tabPrintersPane.addArrangedSubview(row2)

        printersListStack.axis = .vertical
        printersListStack.spacing = 8
        tabPrintersPane.addArrangedSubview(printersListStack)
    }

    private func selectHubTab(_ idx: Int) {
        activeHubTab = idx
        tabPrintPane.isHidden = (idx != Self.tabPrint)
        tabAutoPane.isHidden = (idx != Self.tabAuto)
        tabQueuePane.isHidden = (idx != Self.tabQueue)
        tabPrintersPane.isHidden = (idx != Self.tabPrinters)
        refreshHubUi()
    }

    private func refreshHubUi() {
        let qCnt = printerMgr.pendingQueueCount()
        let titles = [
            "🖨️ Print",
            printerMgr.autoPrintEnabled ? "⚡ Auto ●" : "⚡ Auto",
            qCnt > 0 ? "📋 Queue (\(qCnt))" : "📋 Queue",
            "📡 Printers"
        ]
        for (i, b) in hubTabBtns.enumerated() {
            b.setTitle(titles[i], for: .normal)
            let active = (i == activeHubTab)
            b.backgroundColor = studioColor(active ? "#C93D27" : "#101017")
            b.setTitleColor(active ? .white : studioColor("#A5A1AD"), for: .normal)
        }
        switch activeHubTab {
        case Self.tabPrint: refreshTabPrint()
        case Self.tabAuto: refreshTabAuto()
        case Self.tabQueue: refreshTabQueue()
        default: refreshTabPrinters()
        }
    }

    private func refreshTabPrint() {
        let shot: StudioShot?
        if let existing = instShot {
            stateLock.lock()
            shot = shots.first(where: { $0.url == existing.url }) ?? currentShot()
            stateLock.unlock()
        } else {
            shot = currentShot()
        }
        instShot = shot
        if let s = shot {
            instMetaLabel.text = "Shot \(s.timeStr)" + (s.edit.hasVisualEdits ? " · Edited" : "")
            stateLock.lock(); sheetRenderGen += 1; let gen = sheetRenderGen; stateLock.unlock()
            let ovPath = printerMgr.activeOverlayPath
            let ed = s.edit
            renderQueue.async { [weak self] in
                guard let self = self else { return }
                self.stateLock.lock(); let stale = (gen != self.sheetRenderGen); self.stateLock.unlock()
                if stale { return }
                let img = self.printerMgr.renderPreviewImage(sourceUrl: s.url, edit: ed, overlayPath: ovPath, maxDim: 420)
                DispatchQueue.main.async {
                    self.stateLock.lock(); let ok = (gen == self.sheetRenderGen); self.stateLock.unlock()
                    if ok { self.instPreview.image = img }
                }
            }
        } else {
            instMetaLabel.text = "No photo captured yet"
            instPreview.image = nil
        }

        instCopiesLabel.text = "\(instCopies)"
        instOverlayLabel.text = printerMgr.activeOverlayPath.isEmpty ? "Frame: None" : "Frame: Active ✓"
        if let pr = printerMgr.activeTarget {
            instPrinterChip.setTitle("🖨️ \(pr.name) (\(pr.badge()))  ▸ Change", for: .normal)
        } else {
            instPrinterChip.setTitle("🖨️ No printer connected — Tap to Auto-Connect ▸", for: .normal)
        }

        for v in instPaperStack.arrangedSubviews { v.removeFromSuperview() }
        for (idx, p) in printerMgr.paperSizes.enumerated() {
            let active = p.key == instPaperKey
            let b = makePill(p.label, bg: active ? "#C93D27" : "#262634", fg: .white, action: #selector(instPaperTapped(_:)))
            b.tag = idx
            instPaperStack.addArrangedSubview(b)
        }
    }

    private func refreshTabAuto() {
        let on = printerMgr.autoPrintEnabled
        autoMasterSwitch.isOn = on
        autoMasterCard.backgroundColor = studioColor(on ? "#173D2D" : "#20202C")
        autoMasterCard.layer.borderColor = (on ? studioColor("#2EA66B") : UIColor.clear).cgColor
        let paper = printerMgr.paperFor(printerMgr.activePaperKey)
        if on {
            if let pr = printerMgr.activeTarget, !pr.needsPin {
                autoStatusLabel.text = "ON — Every shutter click prints \(printerMgr.defaultCopies)× \(paper.label) to \(pr.name)"
            } else {
                autoStatusLabel.text = "ON — Connect a printer in the Printers tab to start printing automatically!"
            }
        } else {
            autoStatusLabel.text = "OFF — New shots appear on screen so you can Crop, Edit, or Print manually."
        }
        if let pr = printerMgr.activeTarget {
            autoPrinterChip.setTitle("🖨️ \(pr.name) (\(pr.badge()))  ▸ Change", for: .normal)
        } else {
            autoPrinterChip.setTitle("🖨️ Tap to Auto-Connect Printer ▸", for: .normal)
        }
        autoOverlayLabel.text = printerMgr.activeOverlayPath.isEmpty ? "Event PNG Frame: None" : "Event PNG Frame: Active ✓"

        for v in autoCopiesStack.arrangedSubviews { v.removeFromSuperview() }
        for c in [1, 2, 3, 4] {
            let active = printerMgr.defaultCopies == c
            let b = makeActionBtn("\(c)×", bg: active ? "#2EA66B" : "#262634", height: 36, action: #selector(autoCopiesChipTapped(_:)))
            b.tag = c
            autoCopiesStack.addArrangedSubview(b)
        }

        for v in autoPaperStack.arrangedSubviews { v.removeFromSuperview() }
        for (idx, p) in printerMgr.paperSizes.enumerated() {
            let active = p.key == printerMgr.activePaperKey
            let b = makePill(p.label, bg: active ? "#2EA66B" : "#262634", fg: .white, action: #selector(autoPaperTapped(_:)))
            b.tag = idx
            autoPaperStack.addArrangedSubview(b)
        }
    }

    private func refreshTabQueue() {
        let jobs = printerMgr.getPrintJobs()
        let pending = printerMgr.pendingQueueCount()
        let failed = printerMgr.failedQueueCount()
        if jobs.isEmpty {
            queueSummaryLabel.text = "Queue is empty. Tap ➕ Add to Queue on any photo to batch-print here!"
        } else if pending > 0 {
            queueSummaryLabel.text = "\(pending) waiting/printing · \(failed) failed · \(jobs.count) total"
        } else if failed > 0 {
            queueSummaryLabel.text = "\(failed) failed job(s) — tap Retry Failed"
        } else {
            queueSummaryLabel.text = "All \(jobs.count) print job(s) finished!"
        }
        queuePrintAllBtn.isEnabled = pending > 0
        queuePrintAllBtn.alpha = pending > 0 ? 1.0 : 0.45
        queueRetryFailedBtn.isHidden = (failed == 0)

        for v in queueListStack.arrangedSubviews { v.removeFromSuperview() }
        for (idx, j) in jobs.prefix(40).enumerated() {
            let row = UIStackView()
            row.axis = .horizontal
            row.alignment = .center
            row.spacing = 8
            row.layoutMargins = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 10)
            row.isLayoutMarginsRelativeArrangement = true
            row.backgroundColor = studioColor("#222230")
            row.layer.cornerRadius = 10

            let st: String
            switch j.status {
            case .queued: st = "⏳ Queued"
            case .printing: st = "🖨️ Printing…"
            case .done: st = "✅ Printed"
            case .failed: st = "❌ \(j.error.isEmpty ? "Failed" : j.error)"
            }
            let lbl = UILabel()
            lbl.text = "\(j.label) (\(j.copies)× \(j.paperKey)) → \(j.target.name)\n\(st)"
            lbl.font = .systemFont(ofSize: 12, weight: .semibold)
            lbl.textColor = .white
            lbl.numberOfLines = 3
            row.addArrangedSubview(lbl)

            if j.status == .failed || j.status == .queued {
                let b = makePill(j.status == .failed ? "Retry" : "Print", bg: "#2EA66B", fg: .white, action: #selector(retryQueueJobTapped(_:)))
                b.tag = idx
                row.addArrangedSubview(b)
            }
            if j.status != .printing {
                let d = makePill("✕", bg: "#3A2830", fg: .white, action: #selector(removeQueueJobTapped(_:)))
                d.tag = idx
                row.addArrangedSubview(d)
            }
            queueListStack.addArrangedSubview(row)
        }
    }

    private func refreshTabPrinters() {
        let targets = printerMgr.getDiscoveredTargets()
        let activeId = printerMgr.activeTarget?.id ?? ""
        if printerMgr.isScanning() {
            printersStatusLabel.text = "🔍 Auto-discovering Wi-Fi Direct (Epson L8050, Canon SELPHY, Brother), Bonjour, AirPrint, Bluetooth & Laptop Stations…"
        } else if targets.isEmpty {
            printersStatusLabel.text = "No printers found yet. Join Epson/SELPHY Wi-Fi Direct or booth Wi-Fi, or tap Pick AirPrint / BLE Thermal / Scan Station QR."
        } else {
            printersStatusLabel.text = "Found \(targets.count) printer(s). Tap one to connect — auto-reconnects automatically!"
        }

        for v in printersListStack.arrangedSubviews { v.removeFromSuperview() }
        for (idx, t) in targets.enumerated() {
            let selected = t.id == activeId
            let row = UIButton(type: .system)
            row.tag = idx
            row.contentHorizontalAlignment = .left
            row.contentEdgeInsets = UIEdgeInsets(top: 11, left: 14, bottom: 11, right: 14)
            row.titleLabel?.numberOfLines = 2
            row.titleLabel?.font = .boldSystemFont(ofSize: 13)
            row.setTitle((selected ? "✓ " : "") + "\(t.name)\n\(t.badge()) · \(t.address)", for: .normal)
            row.setTitleColor(.white, for: .normal)
            row.backgroundColor = studioColor(selected ? "#1B7358" : "#232332")
            row.layer.cornerRadius = 11
            row.addTarget(self, action: #selector(selectDiscoveredPrinter(_:)), for: .touchUpInside)
            printersListStack.addArrangedSubview(row)
        }
    }

    // MARK: - LIGHTROOM-STYLE FULL-SCREEN MOBILE EDITOR

    private static func makeSmallThumb(_ img: UIImage, maxSide: CGFloat) -> UIImage {
        let w = max(1, img.size.width), h = max(1, img.size.height)
        let k = min(1.0, maxSide / max(w, h))
        let sz = CGSize(width: max(2, (w * k).rounded()), height: max(2, (h * k).rounded()))
        let fmt = UIGraphicsImageRendererFormat.default(); fmt.scale = 1; fmt.opaque = true
        return UIGraphicsImageRenderer(size: sz, format: fmt).image(actions: { _ in
            img.draw(in: CGRect(origin: .zero, size: sz))
        })
    }

    private func makeEditorScrollContainer(in host: UIView) -> UIStackView {
        let sc = UIScrollView()
        sc.showsVerticalScrollIndicator = true
        sc.translatesAutoresizingMaskIntoConstraints = false
        host.addSubview(sc)
        NSLayoutConstraint.activate([
            sc.topAnchor.constraint(equalTo: host.topAnchor),
            sc.leadingAnchor.constraint(equalTo: host.leadingAnchor),
            sc.trailingAnchor.constraint(equalTo: host.trailingAnchor),
            sc.bottomAnchor.constraint(equalTo: host.bottomAnchor)
        ])
        let col = UIStackView()
        col.axis = .vertical
        col.spacing = 6
        col.translatesAutoresizingMaskIntoConstraints = false
        sc.addSubview(col)
        NSLayoutConstraint.activate([
            col.topAnchor.constraint(equalTo: sc.contentLayoutGuide.topAnchor, constant: 8),
            col.leadingAnchor.constraint(equalTo: sc.frameLayoutGuide.leadingAnchor, constant: 14),
            col.trailingAnchor.constraint(equalTo: sc.frameLayoutGuide.trailingAnchor, constant: -14),
            col.bottomAnchor.constraint(equalTo: sc.contentLayoutGuide.bottomAnchor, constant: -10)
        ])
        return col
    }

    private func buildSnapseedEditorOverlay() {
        editorOverlay.backgroundColor = studioColor("#0B0B0F")
        editorOverlay.isHidden = true
        editorOverlay.translatesAutoresizingMaskIntoConstraints = false
        addSubview(editorOverlay)
        NSLayoutConstraint.activate([
            editorOverlay.topAnchor.constraint(equalTo: topAnchor),
            editorOverlay.leadingAnchor.constraint(equalTo: leadingAnchor),
            editorOverlay.trailingAnchor.constraint(equalTo: trailingAnchor),
            editorOverlay.bottomAnchor.constraint(equalTo: bottomAnchor)
        ])

        let col = UIStackView()
        col.axis = .vertical
        col.spacing = 0
        col.translatesAutoresizingMaskIntoConstraints = false
        editorOverlay.addSubview(col)
        NSLayoutConstraint.activate([
            col.topAnchor.constraint(equalTo: editorOverlay.safeAreaLayoutGuide.topAnchor),
            col.leadingAnchor.constraint(equalTo: editorOverlay.safeAreaLayoutGuide.leadingAnchor),
            col.trailingAnchor.constraint(equalTo: editorOverlay.safeAreaLayoutGuide.trailingAnchor),
            col.bottomAnchor.constraint(equalTo: editorOverlay.safeAreaLayoutGuide.bottomAnchor)
        ])

        // 1. Clean Lightroom Top Bar: [✕] [↶] [↷]  spacer  [✦ Auto] [◫] [⋯] [✓ Save]
        let topBar = UIStackView()
        topBar.axis = .horizontal
        topBar.alignment = .center
        topBar.spacing = 5
        topBar.backgroundColor = studioColor("#13131A")
        topBar.layoutMargins = UIEdgeInsets(top: 7, left: 8, bottom: 7, right: 8)
        topBar.isLayoutMarginsRelativeArrangement = true

        let iconInsets = UIEdgeInsets(top: 7, left: 2, bottom: 7, right: 2)
        let compactTextInsets = UIEdgeInsets(top: 7, left: 8, bottom: 7, right: 8)

        let cancelBtn = makePill("✕", bg: "#242432", fg: .white, action: #selector(cancelEditorTapped))
        cancelBtn.contentEdgeInsets = iconInsets
        cancelBtn.widthAnchor.constraint(equalToConstant: 34).isActive = true

        configurePill(undoBtn, title: "↶", bg: "#242432", fg: .white, action: #selector(undoEditorTapped))
        undoBtn.contentEdgeInsets = iconInsets
        undoBtn.widthAnchor.constraint(equalToConstant: 34).isActive = true
        configurePill(redoBtn, title: "↷", bg: "#242432", fg: .white, action: #selector(redoEditorTapped))
        redoBtn.contentEdgeInsets = iconInsets
        redoBtn.widthAnchor.constraint(equalToConstant: 34).isActive = true

        let spacer = UIView()
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)

        configurePill(autoFixBtn, title: "✦ Auto", bg: "#242432", fg: studioColor("#F59E0B"), action: #selector(autoFixEditorTapped))
        autoFixBtn.contentEdgeInsets = compactTextInsets
        configurePill(splitBtn, title: "◫", bg: "#242432", fg: .white, action: #selector(toggleSplitCompareTapped))
        splitBtn.contentEdgeInsets = iconInsets
        splitBtn.widthAnchor.constraint(equalToConstant: 34).isActive = true
        configurePill(moreBtn, title: "⋯", bg: "#242432", fg: .white, action: #selector(showEditorMoreSheet))
        moreBtn.contentEdgeInsets = iconInsets
        moreBtn.widthAnchor.constraint(equalToConstant: 34).isActive = true

        let saveBtn = makePill("✓ Save", bg: "#1B7358", fg: .white, action: #selector(saveEditorTapped))
        saveBtn.contentEdgeInsets = compactTextInsets

        topBar.addArrangedSubview(cancelBtn)
        topBar.addArrangedSubview(undoBtn)
        topBar.addArrangedSubview(redoBtn)
        topBar.addArrangedSubview(spacer)
        topBar.addArrangedSubview(autoFixBtn)
        topBar.addArrangedSubview(splitBtn)
        topBar.addArrangedSubview(moreBtn)
        topBar.addArrangedSubview(saveBtn)
        col.addArrangedSubview(topBar)

        // 2. Pinned Photo Stage + Floating RGB Histogram HUD
        let canvasStage = UIView()
        canvasStage.backgroundColor = studioColor("#09090D")
        canvasStage.translatesAutoresizingMaskIntoConstraints = false
        canvasStage.setContentHuggingPriority(.defaultLow, for: .vertical)

        cropCanvas.translatesAutoresizingMaskIntoConstraints = false
        cropCanvas.onEditChanged = { [weak self] updated in
            self?.editorDraft = updated
        }
        cropCanvas.onEditCommit = { [weak self] updated in
            guard let self = self else { return }
            self.editorDraft = updated
            self.pushHistory()
            self.refreshToolRailIndicators()
        }
        cropCanvas.onPreviewRendered = { [weak self] img in
            self?.scheduleHistogram(for: img)
        }
        canvasStage.addSubview(cropCanvas)

        histogramView.translatesAutoresizingMaskIntoConstraints = false
        histogramView.isUserInteractionEnabled = true
        histogramView.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(toggleHistogramTapped)))
        canvasStage.addSubview(histogramView)

        histPillBtn.setTitle("RGB", for: .normal)
        histPillBtn.setTitleColor(studioColor("#D4D1DC"), for: .normal)
        histPillBtn.titleLabel?.font = .boldSystemFont(ofSize: 10.5)
        histPillBtn.backgroundColor = UIColor(red: 0.055, green: 0.055, blue: 0.078, alpha: 0.8)
        histPillBtn.layer.cornerRadius = 11
        histPillBtn.layer.borderWidth = 1
        histPillBtn.layer.borderColor = UIColor.white.withAlphaComponent(0.24).cgColor
        histPillBtn.contentEdgeInsets = UIEdgeInsets(top: 4, left: 10, bottom: 4, right: 10)
        histPillBtn.isHidden = true
        histPillBtn.translatesAutoresizingMaskIntoConstraints = false
        histPillBtn.addTarget(self, action: #selector(toggleHistogramTapped), for: .touchUpInside)
        canvasStage.addSubview(histPillBtn)

        NSLayoutConstraint.activate([
            cropCanvas.topAnchor.constraint(equalTo: canvasStage.topAnchor),
            cropCanvas.leadingAnchor.constraint(equalTo: canvasStage.leadingAnchor),
            cropCanvas.trailingAnchor.constraint(equalTo: canvasStage.trailingAnchor),
            cropCanvas.bottomAnchor.constraint(equalTo: canvasStage.bottomAnchor),

            histogramView.topAnchor.constraint(equalTo: canvasStage.topAnchor, constant: 8),
            histogramView.trailingAnchor.constraint(equalTo: canvasStage.trailingAnchor, constant: -8),
            histogramView.widthAnchor.constraint(equalToConstant: 116),
            histogramView.heightAnchor.constraint(equalToConstant: 50),

            histPillBtn.topAnchor.constraint(equalTo: canvasStage.topAnchor, constant: 8),
            histPillBtn.trailingAnchor.constraint(equalTo: canvasStage.trailingAnchor, constant: -8)
        ])
        col.addArrangedSubview(canvasStage)

        // 3. Fixed-Height Active Tool Panel (one tool at a time)
        let panelHost = UIView()
        panelHost.backgroundColor = studioColor("#13131A")
        panelHost.translatesAutoresizingMaskIntoConstraints = false
        panelHost.heightAnchor.constraint(equalToConstant: 218).isActive = true

        let topHairline = UIView()
        topHairline.backgroundColor = studioColor("#242432")
        topHairline.translatesAutoresizingMaskIntoConstraints = false
        panelHost.addSubview(topHairline)
        NSLayoutConstraint.activate([
            topHairline.topAnchor.constraint(equalTo: panelHost.topAnchor),
            topHairline.leadingAnchor.constraint(equalTo: panelHost.leadingAnchor),
            topHairline.trailingAnchor.constraint(equalTo: panelHost.trailingAnchor),
            topHairline.heightAnchor.constraint(equalToConstant: 1)
        ])

        buildLooksPane()
        buildSliderPane(paneLight, specs: RovingDevelopEngine.lightSliders)
        buildSliderPane(paneColor, specs: RovingDevelopEngine.colorSliders)
        buildHslPane()
        buildSliderPane(paneEffects, specs: RovingDevelopEngine.effectsSliders)
        buildSkinPane()
        buildMasksPane()
        buildCropPane()

        toolPanes = [paneLooks, paneLight, paneColor, paneHsl, paneEffects, paneSkin, paneMasks, paneCrop]
        for pane in toolPanes {
            pane.translatesAutoresizingMaskIntoConstraints = false
            panelHost.addSubview(pane)
            NSLayoutConstraint.activate([
                pane.topAnchor.constraint(equalTo: panelHost.topAnchor, constant: 1),
                pane.leadingAnchor.constraint(equalTo: panelHost.leadingAnchor),
                pane.trailingAnchor.constraint(equalTo: panelHost.trailingAnchor),
                pane.bottomAnchor.constraint(equalTo: panelHost.bottomAnchor)
            ])
        }
        col.addArrangedSubview(panelHost)

        // 4. 8-Tool Bottom Icon Rail
        let railWrap = UIView()
        railWrap.backgroundColor = studioColor("#0E0E14")
        railWrap.translatesAutoresizingMaskIntoConstraints = false
        railWrap.heightAnchor.constraint(equalToConstant: 56).isActive = true

        let railLine = UIView()
        railLine.backgroundColor = studioColor("#22222E")
        railLine.translatesAutoresizingMaskIntoConstraints = false
        railWrap.addSubview(railLine)

        let railScroll = UIScrollView()
        railScroll.showsHorizontalScrollIndicator = false
        railScroll.translatesAutoresizingMaskIntoConstraints = false
        railWrap.addSubview(railScroll)

        let railStack = UIStackView()
        railStack.axis = .horizontal
        railStack.spacing = 4
        railStack.alignment = .center
        railStack.translatesAutoresizingMaskIntoConstraints = false
        railScroll.addSubview(railStack)

        toolRailButtons.removeAll()
        let railItems: [(String, String)] = [
            ("◐", "Looks"), ("☀", "Light"), ("◈", "Colour"), ("◎", "HSL"),
            ("✦", "Effects"), ("☺", "Skin"), ("◩", "Masks"), ("⊞", "Crop")
        ]
        for (idx, item) in railItems.enumerated() {
            let b = UIButton(type: .system)
            b.tag = idx
            b.setTitle("\(item.0)\n\(item.1)", for: .normal)
            b.titleLabel?.numberOfLines = 2
            b.titleLabel?.textAlignment = .center
            b.titleLabel?.font = .boldSystemFont(ofSize: 10.5)
            b.layer.cornerRadius = 10
            b.translatesAutoresizingMaskIntoConstraints = false
            b.widthAnchor.constraint(equalToConstant: 62).isActive = true
            b.heightAnchor.constraint(equalToConstant: 44).isActive = true
            b.addTarget(self, action: #selector(toolRailTapped(_:)), for: .touchUpInside)
            toolRailButtons.append(b)
            railStack.addArrangedSubview(b)
        }

        NSLayoutConstraint.activate([
            railLine.topAnchor.constraint(equalTo: railWrap.topAnchor),
            railLine.leadingAnchor.constraint(equalTo: railWrap.leadingAnchor),
            railLine.trailingAnchor.constraint(equalTo: railWrap.trailingAnchor),
            railLine.heightAnchor.constraint(equalToConstant: 1),

            railScroll.topAnchor.constraint(equalTo: railWrap.topAnchor, constant: 1),
            railScroll.leadingAnchor.constraint(equalTo: railWrap.leadingAnchor),
            railScroll.trailingAnchor.constraint(equalTo: railWrap.trailingAnchor),
            railScroll.bottomAnchor.constraint(equalTo: railWrap.bottomAnchor),

            railStack.topAnchor.constraint(equalTo: railScroll.topAnchor, constant: 5),
            railStack.bottomAnchor.constraint(equalTo: railScroll.bottomAnchor, constant: -5),
            railStack.leadingAnchor.constraint(equalTo: railScroll.leadingAnchor, constant: 8),
            railStack.trailingAnchor.constraint(equalTo: railScroll.trailingAnchor, constant: -8),
            railStack.heightAnchor.constraint(equalToConstant: 44)
        ])
        col.addArrangedSubview(railWrap)
    }

    private func buildLooksPane() {
        let col = makeEditorScrollContainer(in: paneLooks)
        let cardScroll = UIScrollView()
        cardScroll.showsHorizontalScrollIndicator = false
        cardScroll.heightAnchor.constraint(equalToConstant: 96).isActive = true

        looksCardsStack.axis = .horizontal
        looksCardsStack.spacing = 8
        looksCardsStack.alignment = .center
        looksCardsStack.translatesAutoresizingMaskIntoConstraints = false
        cardScroll.addSubview(looksCardsStack)
        NSLayoutConstraint.activate([
            looksCardsStack.topAnchor.constraint(equalTo: cardScroll.topAnchor),
            looksCardsStack.bottomAnchor.constraint(equalTo: cardScroll.bottomAnchor),
            looksCardsStack.leadingAnchor.constraint(equalTo: cardScroll.leadingAnchor),
            looksCardsStack.trailingAnchor.constraint(equalTo: cardScroll.trailingAnchor),
            looksCardsStack.heightAnchor.constraint(equalToConstant: 96)
        ])
        col.addArrangedSubview(cardScroll)

        presetAmountSlider = StudioSliderRow(
            title: "Preset Strength",
            minVal: 0,
            maxVal: 150,
            defaultVal: 100,
            unitSuffix: "%",
            accentColor: studioColor("#D9462F"),
            onChange: { [weak self] val, fromUser in
                guard let self = self, fromUser, !self.editorSyncing else { return }
                self.cropCanvas.isSliderDragging = true
                self.editorDraft = self.editorDraft.withPresetAmount(val)
                self.cropCanvas.edit = self.editorDraft
                self.syncDevelopSlidersOnly()
            },
            onRelease: { [weak self] in
                guard let self = self else { return }
                self.cropCanvas.requestFullQualityRender()
                self.pushHistory()
                self.refreshToolRailIndicators()
            }
        )
        col.addArrangedSubview(presetAmountSlider)

        let hint = UILabel()
        hint.text = "Hold photo to compare original · Double-tap any slider to reset"
        hint.font = .systemFont(ofSize: 10.5)
        hint.textColor = studioColor("#7E798E")
        hint.textAlignment = .center
        col.addArrangedSubview(hint)
    }

    private func buildSliderPane(_ host: UIView, specs: [RovingDevelopEngine.SliderSpec]) {
        let col = makeEditorScrollContainer(in: host)
        for spec in specs {
            let key = spec.key
            let leftCol = spec.leftHex.map { studioColor($0) }
            let rightCol = spec.rightHex.map { studioColor($0) }
            let row = StudioSliderRow(
                title: spec.label,
                minVal: spec.minVal,
                maxVal: spec.maxVal,
                defaultVal: 0,
                leftColor: leftCol,
                rightColor: rightCol,
                accentColor: studioColor("#D9462F"),
                onChange: { [weak self] val, fromUser in
                    guard let self = self, fromUser, !self.editorSyncing else { return }
                    self.cropCanvas.isSliderDragging = true
                    self.editorDraft = self.editorDraft.withValue(key, val)
                    self.cropCanvas.edit = self.editorDraft
                },
                onRelease: { [weak self] in
                    guard let self = self else { return }
                    self.cropCanvas.requestFullQualityRender()
                    self.pushHistory()
                    self.refreshToolRailIndicators()
                }
            )
            developSliders[key] = row
            col.addArrangedSubview(row)
        }
    }

    private func buildHslPane() {
        let col = makeEditorScrollContainer(in: paneHsl)

        let dotRow = UIStackView()
        dotRow.axis = .horizontal
        dotRow.spacing = 6
        dotRow.distribution = .equalSpacing
        dotRow.alignment = .center
        hslDotButtons.removeAll()
        for i in 0..<RovingDevelopEngine.mixCodes.count {
            let b = UIButton(type: .system)
            b.tag = i
            b.backgroundColor = studioColor(RovingDevelopEngine.mixHex[i])
            b.layer.cornerRadius = 14
            b.layer.borderWidth = 2
            b.layer.borderColor = UIColor.clear.cgColor
            b.setTitle("", for: .normal)
            b.setTitleColor(.white, for: .normal)
            b.titleLabel?.font = .boldSystemFont(ofSize: 10)
            b.translatesAutoresizingMaskIntoConstraints = false
            b.widthAnchor.constraint(equalToConstant: 28).isActive = true
            b.heightAnchor.constraint(equalToConstant: 28).isActive = true
            b.addTarget(self, action: #selector(hslBandTapped(_:)), for: .touchUpInside)
            hslDotButtons.append(b)
            dotRow.addArrangedSubview(b)
        }
        col.addArrangedSubview(dotRow)

        let hdr = UIStackView()
        hdr.axis = .horizontal
        hdr.alignment = .center
        hslBandLabel.text = "Red"
        hslBandLabel.font = .boldSystemFont(ofSize: 12.5)
        hslBandLabel.textColor = .white
        let resetBandBtn = makePill("Reset band", bg: "#242432", fg: studioColor("#D4D1DC"), action: #selector(resetHslBandTapped))
        resetBandBtn.contentEdgeInsets = UIEdgeInsets(top: 4, left: 10, bottom: 4, right: 10)
        hdr.addArrangedSubview(hslBandLabel)
        hdr.addArrangedSubview(resetBandBtn)
        col.addArrangedSubview(hdr)

        hslHueSlider = StudioSliderRow(
            title: "Hue", minVal: -100, maxVal: 100, defaultVal: 0,
            accentColor: studioColor("#D9462F"),
            onChange: { [weak self] v, u in self?.onHslSliderChanged("h", v, u) },
            onRelease: { [weak self] in self?.onHslSliderReleased() }
        )
        hslSatSlider = StudioSliderRow(
            title: "Saturation", minVal: -100, maxVal: 100, defaultVal: 0,
            accentColor: studioColor("#D9462F"),
            onChange: { [weak self] v, u in self?.onHslSliderChanged("s", v, u) },
            onRelease: { [weak self] in self?.onHslSliderReleased() }
        )
        hslLumSlider = StudioSliderRow(
            title: "Luminance", minVal: -100, maxVal: 100, defaultVal: 0,
            accentColor: studioColor("#D9462F"),
            onChange: { [weak self] v, u in self?.onHslSliderChanged("l", v, u) },
            onRelease: { [weak self] in self?.onHslSliderReleased() }
        )
        col.addArrangedSubview(hslHueSlider)
        col.addArrangedSubview(hslSatSlider)
        col.addArrangedSubview(hslLumSlider)
    }

    private func buildCropPane() {
        let col = makeEditorScrollContainer(in: paneCrop)
        let hint = UILabel()
        hint.text = "Pinch to zoom · Drag with 1 finger to reframe · Double-tap to zoom"
        hint.font = .systemFont(ofSize: 10.5)
        hint.textColor = studioColor("#9B97A8")
        hint.textAlignment = .center
        col.addArrangedSubview(hint)

        let xRow = UIStackView()
        xRow.axis = .horizontal
        xRow.spacing = 6
        xRow.distribution = .fillEqually
        xRow.addArrangedSubview(makeActionBtn("↻ 90°", bg: "#242432", height: 34, action: #selector(rotate90Tapped)))
        xRow.addArrangedSubview(makeActionBtn("⇄ Flip", bg: "#242432", height: 34, action: #selector(flipHTapped)))
        xRow.addArrangedSubview(makeActionBtn("Reset Crop", bg: "#242432", height: 34, action: #selector(resetCropTapped)))
        col.addArrangedSubview(xRow)

        straightenRow = StudioSliderRow(
            title: "Straighten",
            minVal: -15,
            maxVal: 15,
            defaultVal: 0,
            unitSuffix: "°",
            accentColor: studioColor("#4F46E5"),
            onChange: { [weak self] v, u in
                guard let self = self, u, !self.editorSyncing else { return }
                self.editorDraft.straightenDeg = CGFloat(v)
                self.cropCanvas.edit = self.editorDraft
            },
            onRelease: { [weak self] in
                self?.pushHistory()
                self?.refreshToolRailIndicators()
            }
        )
        col.addArrangedSubview(straightenRow)

        let aScroll = UIScrollView()
        aScroll.showsHorizontalScrollIndicator = false
        aScroll.heightAnchor.constraint(equalToConstant: 34).isActive = true
        aspectChipsStack.axis = .horizontal
        aspectChipsStack.spacing = 6
        aspectChipsStack.translatesAutoresizingMaskIntoConstraints = false
        aScroll.addSubview(aspectChipsStack)
        NSLayoutConstraint.activate([
            aspectChipsStack.topAnchor.constraint(equalTo: aScroll.topAnchor),
            aspectChipsStack.bottomAnchor.constraint(equalTo: aScroll.bottomAnchor),
            aspectChipsStack.leadingAnchor.constraint(equalTo: aScroll.leadingAnchor),
            aspectChipsStack.trailingAnchor.constraint(equalTo: aScroll.trailingAnchor),
            aspectChipsStack.heightAnchor.constraint(equalToConstant: 32)
        ])
        col.addArrangedSubview(aScroll)
    }

    private func selectEditorTool(_ idx: Int) {
        activeTool = max(0, min(toolPanes.count - 1, idx))
        for (i, pane) in toolPanes.enumerated() {
            pane.isHidden = (i != activeTool)
        }
        cropCanvas.cropMode = (activeTool == Self.toolCrop)
        lookMasksTabActive = (activeTool == Self.toolMasks)
        if activeTool == Self.toolLooks {
            rebuildLookCards()
        } else if activeTool == Self.toolHsl {
            syncHslControls()
        } else if activeTool == Self.toolSkin {
            refreshSkinPane()
        } else if activeTool == Self.toolMasks {
            refreshMasksPane()
        }
        updateLookTouch()
        refreshToolRailIndicators()
    }

    private func refreshToolRailIndicators() {
        let railItems: [(String, String)] = [
            ("◐", "Looks"), ("☀", "Light"), ("◈", "Colour"), ("◎", "HSL"),
            ("✦", "Effects"), ("☺", "Skin"), ("◩", "Masks"), ("⊞", "Crop")
        ]
        let o = DeskLook.parse(editorDraft.deskLook)
        let hasLight = editorDraft.exposure != 0 || editorDraft.contrast != 0 || editorDraft.highlights != 0 || editorDraft.shadows != 0 || editorDraft.whites != 0 || editorDraft.blacks != 0
        let hasColor = editorDraft.temp != 0 || editorDraft.tint != 0 || editorDraft.warmth != 0 || editorDraft.vibrance != 0 || editorDraft.saturation != 0
        let hasHsl = editorDraft.hsl.values.contains { $0 != 0 }
        let hasFx = editorDraft.clarity != 0 || editorDraft.dehaze != 0 || editorDraft.vignette != 0 || editorDraft.grain > 0
        let hasSkin = DeskLook.skinActive(o)
        let hasMasks = DeskLook.masks(o).contains(where: DeskLook.maskEffective)
        let hasCrop = editorDraft.hasCropEdits
        let hasLook = editorDraft.presetKey != "none" && editorDraft.presetKey != "custom"
        let dots = [hasLook, hasLight, hasColor, hasHsl, hasFx, hasSkin, hasMasks, hasCrop]

        for (i, b) in toolRailButtons.enumerated() {
            let active = (i == activeTool)
            let suffix = dots[i] ? " •" : ""
            b.setTitle("\(railItems[i].0)\n\(railItems[i].1)\(suffix)", for: .normal)
            b.backgroundColor = studioColor(active ? "#25181B" : "#0E0E14")
            b.setTitleColor(studioColor(active ? "#F9705A" : (dots[i] ? "#F4F2F8" : "#8E8A9E")), for: .normal)
            b.layer.borderWidth = active ? 1 : 0
            b.layer.borderColor = studioColor("#D9462F").withAlphaComponent(0.55).cgColor
        }
    }

    private func syncDevelopSlidersOnly() {
        editorSyncing = true
        defer { editorSyncing = false }
        for (key, row) in developSliders {
            row.setValue(editorDraft.valueOf(key), notify: false)
        }
        syncHslControls()
    }

    private func syncHslControls() {
        let code = RovingDevelopEngine.mixCodes[selectedHslBand]
        let name = RovingDevelopEngine.mixNames[selectedHslBand]
        hslBandLabel.text = name
        let wasSyncing = editorSyncing
        editorSyncing = true
        hslHueSlider.setValue(editorDraft.valueOf("m\(code)h"), notify: false)
        hslSatSlider.setValue(editorDraft.valueOf("m\(code)s"), notify: false)
        hslLumSlider.setValue(editorDraft.valueOf("m\(code)l"), notify: false)
        editorSyncing = wasSyncing

        for (i, b) in hslDotButtons.enumerated() {
            let c = RovingDevelopEngine.mixCodes[i]
            let edited = editorDraft.valueOf("m\(c)h") != 0 || editorDraft.valueOf("m\(c)s") != 0 || editorDraft.valueOf("m\(c)l") != 0
            b.setTitle(edited ? "•" : "", for: .normal)
            b.layer.borderColor = (i == selectedHslBand ? UIColor.white : UIColor.clear).cgColor
            b.transform = (i == selectedHslBand) ? CGAffineTransform(scaleX: 1.12, y: 1.12) : .identity
        }
    }

    private func rebuildLookCards() {
        for v in looksCardsStack.arrangedSubviews { v.removeFromSuperview() }
        shownDeskPresets = delegate?.studioDeskEditPresets() ?? []

        // Show Preset Strength slider only when a preset is active
        let hasBase = !editorDraft.presetBase.isEmpty
        presetAmountSlider.isHidden = !hasBase
        editorSyncing = true
        presetAmountSlider.setValue(editorDraft.presetAmount, notify: false)
        editorSyncing = false

        lookThumbGen += 1
        let myGen = lookThumbGen
        let baseThumb = looksThumbBase

        func addLookCard(
            idKey: String,
            title: String,
            adj: [String: Int],
            selected: Bool,
            isDesk: Bool,
            action: @escaping () -> Void
        ) {
            let card = UIView()
            card.backgroundColor = studioColor("#1A1A24")
            card.layer.cornerRadius = 10
            card.layer.borderWidth = selected ? 2 : 1
            card.layer.borderColor = studioColor(selected ? "#D9462F" : "#292938").cgColor
            card.clipsToBounds = true
            card.translatesAutoresizingMaskIntoConstraints = false
            card.widthAnchor.constraint(equalToConstant: 72).isActive = true
            card.heightAnchor.constraint(equalToConstant: 90).isActive = true

            let iv = UIImageView()
            iv.contentMode = .scaleAspectFill
            iv.clipsToBounds = true
            iv.backgroundColor = studioColor("#101016")
            iv.translatesAutoresizingMaskIntoConstraints = false
            card.addSubview(iv)

            let lbl = UILabel()
            lbl.text = title
            lbl.font = .boldSystemFont(ofSize: 9.5)
            lbl.textColor = selected ? .white : studioColor("#D4D1DC")
            lbl.textAlignment = .center
            lbl.lineBreakMode = .byTruncatingTail
            lbl.backgroundColor = studioColor(selected ? "#D9462F" : "#181822")
            lbl.translatesAutoresizingMaskIntoConstraints = false
            card.addSubview(lbl)

            if isDesk {
                let badge = UILabel()
                badge.text = " DESK "
                badge.font = .boldSystemFont(ofSize: 8)
                badge.textColor = .white
                badge.backgroundColor = studioColor("#4F46E5").withAlphaComponent(0.92)
                badge.layer.cornerRadius = 4
                badge.layer.masksToBounds = true
                badge.translatesAutoresizingMaskIntoConstraints = false
                card.addSubview(badge)
                NSLayoutConstraint.activate([
                    badge.topAnchor.constraint(equalTo: card.topAnchor, constant: 4),
                    badge.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 4)
                ])
            }

            let tapBtn = UIButton(type: .custom, primaryAction: UIAction { _ in action() })
            tapBtn.backgroundColor = .clear
            tapBtn.translatesAutoresizingMaskIntoConstraints = false
            card.addSubview(tapBtn)

            NSLayoutConstraint.activate([
                iv.topAnchor.constraint(equalTo: card.topAnchor),
                iv.leadingAnchor.constraint(equalTo: card.leadingAnchor),
                iv.trailingAnchor.constraint(equalTo: card.trailingAnchor),
                iv.bottomAnchor.constraint(equalTo: lbl.topAnchor),

                lbl.leadingAnchor.constraint(equalTo: card.leadingAnchor),
                lbl.trailingAnchor.constraint(equalTo: card.trailingAnchor),
                lbl.bottomAnchor.constraint(equalTo: card.bottomAnchor),
                lbl.heightAnchor.constraint(equalToConstant: 21),

                tapBtn.topAnchor.constraint(equalTo: card.topAnchor),
                tapBtn.leadingAnchor.constraint(equalTo: card.leadingAnchor),
                tapBtn.trailingAnchor.constraint(equalTo: card.trailingAnchor),
                tapBtn.bottomAnchor.constraint(equalTo: card.bottomAnchor)
            ])

            if let cached = lookThumbCache[idKey] {
                iv.image = cached
            } else if let src = baseThumb {
                iv.image = src
                if adj.isEmpty {
                    lookThumbCache[idKey] = src
                } else {
                    renderQueue.async { [weak self, weak iv] in
                        let graded = RovingDevelopEngine.apply(to: src, adj: adj)
                        DispatchQueue.main.async {
                            guard let self = self, myGen == self.lookThumbGen else { return }
                            self.lookThumbCache[idKey] = graded
                            iv?.image = graded
                        }
                    }
                }
            }
            looksCardsStack.addArrangedSubview(card)
        }

        // Synced Laptop "My presets" first
        for p in shownDeskPresets {
            let active = (editorDraft.presetKey == "desk" && editorDraft.deskPresetId == p.id)
            addLookCard(idKey: "desk:\(p.id)", title: p.name, adj: p.adj, selected: active, isDesk: true) { [weak self] in
                self?.applyDeskPreset(p)
            }
        }
        // Built-in Lightroom looks
        for look in RovingDevelopEngine.builtinLooks {
            let active = (editorDraft.presetKey == look.key)
            addLookCard(idKey: "bi:\(look.key)", title: look.name, adj: look.adj, selected: active, isDesk: false) { [weak self] in
                self?.applyBuiltinLook(look.key)
            }
        }
    }

    private func syncEditorControls() {
        editorSyncing = true
        straightenRow.setValue(Int(editorDraft.straightenDeg.rounded()), notify: false)
        for (key, row) in developSliders {
            row.setValue(editorDraft.valueOf(key), notify: false)
        }
        presetAmountSlider.setValue(editorDraft.presetAmount, notify: false)
        presetAmountSlider.isHidden = editorDraft.presetBase.isEmpty
        editorSyncing = false

        syncHslControls()
        rebuildLookCards()

        let aspects: [(String, String)] = [("frame", "Frame"), ("4x6", "4×6"), ("2x6", "2×6"), ("5x7", "5×7"), ("1x1", "1:1"), ("3x4", "3:4"), ("16x9", "16:9")]
        for v in aspectChipsStack.arrangedSubviews { v.removeFromSuperview() }
        for (i, pair) in aspects.enumerated() {
            let active = editorDraft.aspectKey == pair.0
            let b = makePill(pair.1, bg: active ? "#4F46E5" : "#242432", fg: .white, action: #selector(aspectChipTapped(_:)))
            b.tag = i
            aspectChipsStack.addArrangedSubview(b)
        }

        refreshSkinPane()
        refreshMasksPane()
        updateHistoryButtons()
        refreshToolRailIndicators()
    }

    // MARK: - 60-Step Undo / Redo & Live RGB Histogram

    private func resetHistory(with edit: PhotoEdit) {
        historyStack = [edit]
        historyIndex = 0
        updateHistoryButtons()
    }

    func pushHistory() {
        if historyIndex >= 0 && historyIndex < historyStack.count && historyStack[historyIndex] == editorDraft {
            updateHistoryButtons()
            return
        }
        if historyIndex + 1 < historyStack.count {
            historyStack.removeSubrange((historyIndex + 1)..<historyStack.count)
        }
        historyStack.append(editorDraft)
        if historyStack.count > Self.maxHistory {
            historyStack.removeFirst(historyStack.count - Self.maxHistory)
        }
        historyIndex = historyStack.count - 1
        updateHistoryButtons()
    }

    private func updateHistoryButtons() {
        let canUndo = historyIndex > 0
        let canRedo = historyIndex >= 0 && historyIndex + 1 < historyStack.count
        undoBtn.isEnabled = canUndo
        undoBtn.alpha = canUndo ? 1.0 : 0.35
        redoBtn.isEnabled = canRedo
        redoBtn.alpha = canRedo ? 1.0 : 0.35
    }

    private func updateSplitButtonUi() {
        splitBtn.backgroundColor = studioColor(cropCanvas.splitCompare ? "#4F46E5" : "#242432")
    }

    private func updateHistogramVisibility() {
        histogramView.isHidden = !histogramVisible
        histPillBtn.isHidden = histogramVisible
    }

    private func scheduleHistogram(for img: UIImage) {
        histGen += 1
        let gen = histGen
        renderQueue.async { [weak self] in
            guard let self = self else { return }
            let h = RovingDevelopEngine.computeHistogram(for: img)
            DispatchQueue.main.async {
                if gen == self.histGen && !self.editorOverlay.isHidden {
                    self.histogramView.histogram = h
                }
            }
        }
    }

    private func commitEditor(openPrintAfter: Bool) {
        if let targetUrl = editorShotUrl {
            stateLock.lock()
            if let idx = shots.firstIndex(where: { $0.url == targetUrl }) {
                shots[idx].edit = editorDraft
            }
            if applyToneToNewShots { var tpl = editorDraft; tpl.deskLook = DeskLook.forNewShots(tpl.deskLook); defaultToneTemplate = tpl }
            stateLock.unlock()
        }
        editorOverlay.isHidden = true
        refreshStage()
        if openPrintAfter {
            showPrintHub(tab: Self.tabPrint)
        } else {
            delegate?.studioShowToast("Edit saved")
        }
    }

    // MARK: - Wireless Camera Modal

    private func buildCameraModal() {
        setupModalBackdrop(cameraModalBackdrop)
        let card = makeSheetCard(in: cameraModalBackdrop, maxHeightRatio: 0.84)
        let scroll = makeSheetScroll(in: card)
        let stack = makeSheetStack(in: scroll)

        let hdr = UIStackView()
        hdr.axis = .horizontal
        hdr.alignment = .center
        hdr.spacing = 8
        let title = UILabel()
        title.text = "📡 Wireless Camera"
        title.font = .boldSystemFont(ofSize: 18)
        title.textColor = .white
        let scanBtn = makePill("🔄 Scan", bg: "#1D4ED8", fg: .white, action: #selector(rescanCamerasTapped))
        let closeBtn = makePill("✕", bg: "#2B2B38", fg: .white, action: #selector(closeCameraModal))
        hdr.addArrangedSubview(title)
        hdr.addArrangedSubview(scanBtn)
        hdr.addArrangedSubview(closeBtn)
        stack.addArrangedSubview(hdr)

        cameraModalStatus.text = "Canon EOS (PTP/IP & CCAPI), Nikon Z/DSLR, Sony Alpha, Fujifilm X/GFX, GoPro & FTP."
        cameraModalStatus.font = .systemFont(ofSize: 12)
        cameraModalStatus.textColor = studioColor("#B5AFC4")
        cameraModalStatus.numberOfLines = 0
        stack.addArrangedSubview(cameraModalStatus)

        let btnRow = UIStackView()
        btnRow.axis = .horizontal
        btnRow.spacing = 8
        btnRow.distribution = .fillEqually
        btnRow.addArrangedSubview(makeActionBtn("➕ Camera IP", bg: "#2B2B38", height: 40, action: #selector(connectCameraIpTapped)))
        btnRow.addArrangedSubview(makeActionBtn("📱 iPhone Camera", bg: "#1B7358", height: 40, action: #selector(phoneCamTapped)))
        stack.addArrangedSubview(btnRow)

        cameraModalList.axis = .vertical
        cameraModalList.spacing = 8
        stack.addArrangedSubview(cameraModalList)

        let ftpBox = UIStackView()
        ftpBox.axis = .vertical
        ftpBox.spacing = 6
        ftpBox.layoutMargins = UIEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
        ftpBox.isLayoutMarginsRelativeArrangement = true
        ftpBox.backgroundColor = studioColor("#1E2233")
        ftpBox.layer.cornerRadius = 12
        ftpBox.addArrangedSubview(makeSwitchRow("⚡ Embedded FTP Auto-Receive (:2121)", sw: cameraFtpSwitch, action: #selector(ftpSwitchChanged)))
        cameraFtpInfo.font = .monospacedSystemFont(ofSize: 11.5, weight: .regular)
        cameraFtpInfo.textColor = studioColor("#93C5FD")
        cameraFtpInfo.numberOfLines = 0
        ftpBox.addArrangedSubview(cameraFtpInfo)
        stack.addArrangedSubview(ftpBox)
    }

    private func refreshCameraModal() {
        let cams = wirelessCam.getDiscoveredCameras()
        let active = wirelessCam.activeCamera()
        if let a = active {
            cameraModalStatus.text = "✅ Connected: \(a.label())"
        } else if wirelessCam.isScanning() {
            cameraModalStatus.text = "🔍 Scanning Wi-Fi for Canon, Nikon, Sony, Fujifilm & GoPro cameras…"
        } else {
            cameraModalStatus.text = cams.isEmpty
                ? "Join camera Wi-Fi or same router, then tap 🔄 Scan or enable FTP Auto-Receive."
                : "Found \(cams.count) Wi-Fi camera(s). Tap one to connect cable-free!"
        }
        for v in cameraModalList.arrangedSubviews { v.removeFromSuperview() }
        if let a = active {
            cameraModalList.addArrangedSubview(makeActionBtn("Disconnect \(a.name)", bg: "#7F1D1D", height: 38, action: #selector(disconnectWirelessCamTapped)))
        }
        for (idx, c) in cams.enumerated() {
            let isCur = active?.id == c.id
            let b = UIButton(type: .system)
            b.tag = idx
            b.contentHorizontalAlignment = .left
            b.contentEdgeInsets = UIEdgeInsets(top: 11, left: 14, bottom: 11, right: 14)
            b.titleLabel?.font = .boldSystemFont(ofSize: 13)
            b.titleLabel?.numberOfLines = 2
            b.setTitle((isCur ? "✓ " : "📡 ") + c.label(), for: .normal)
            b.setTitleColor(.white, for: .normal)
            b.backgroundColor = studioColor(isCur ? "#1B7358" : "#242430")
            b.layer.cornerRadius = 10
            b.addTarget(self, action: #selector(selectDiscoveredCamera(_:)), for: .touchUpInside)
            cameraModalList.addArrangedSubview(b)
        }
        cameraFtpSwitch.isOn = wirelessCam.ftpEnabled
        let ip = wirelessCam.localWifiIp()
        cameraFtpInfo.text = wirelessCam.ftpEnabled
            ? "FTP ON · Host: \(ip.isEmpty ? "connect Wi-Fi" : ip)  Port: \(wirelessCam.ftpPort)\nUser: \(wirelessCam.ftpUser)  Pass: \(wirelessCam.ftpPass)  (Received: \(wirelessCam.ftpReceivedCount))"
            : "Instant physical-shutter wireless push from Canon R, Sony Alpha, Nikon Z & Fujifilm."
    }

    // MARK: - Live View & Stage Rendering

    private func startLiveView() {
        liveLock.lock()
        if liveViewOn { liveLock.unlock(); return }
        liveViewOn = true
        liveLock.unlock()

        DispatchQueue.main.async {
            self.liveToggleBtn.setTitle("LIVE\nON", for: .normal)
            self.liveToggleBtn.backgroundColor = studioColor("#1B7358")
            self.liveToggleBtn.setTitleColor(.white, for: .normal)
            self.liveBadge.isHidden = false
            self.emptyBox.isHidden = true
            self.stageQuickRow.isHidden = true
        }

        let t = Thread { [weak self] in
            guard let self = self else { return }
            if self.wirelessCam.isConnected() { self.wirelessCam.setLiveView(true) }
            else if self.delegate?.studioIsUsbCameraConnected() == true { self.delegate?.studioSetUsbLiveView(true) }

            while !Thread.current.isCancelled && self.isLiveViewActive() {
                autoreleasepool {
                    let frame: Data?
                    if self.wirelessCam.isConnected() { frame = self.wirelessCam.fetchLiveFrame() }
                    else if self.delegate?.studioIsUsbCameraConnected() == true { frame = self.delegate?.studioFetchUsbLiveFrame() }
                    else { frame = nil }

                    if let f = frame, !f.isEmpty, let img = UIImage(data: f) {
                        DispatchQueue.main.async { [weak self] in
                            if self?.isLiveViewActive() == true { self?.stageImageView.image = img }
                        }
                    } else {
                        Thread.sleep(forTimeInterval: 0.09)
                    }
                }
                Thread.sleep(forTimeInterval: 0.045)
            }

            if self.wirelessCam.isConnected() { self.wirelessCam.setLiveView(false) }
            if self.delegate?.studioIsUsbCameraConnected() == true { self.delegate?.studioSetUsbLiveView(false) }
        }
        t.name = "pb-studio-live-ios"
        liveLock.lock(); liveThread = t; liveLock.unlock()
        t.start()
    }

    func refreshTopPills() {
        if let wc = wirelessCam.activeCamera() {
            camPillBtn.setTitle("● \(wc.name)", for: .normal)
            camPillBtn.backgroundColor = studioColor("#163529")
        } else if delegate?.studioIsUsbCameraConnected() == true {
            camPillBtn.setTitle("● \(delegate?.studioUsbCameraName() ?? "USB")", for: .normal)
            camPillBtn.backgroundColor = studioColor("#163529")
        } else if wirelessCam.ftpEnabled {
            camPillBtn.setTitle("● FTP :\(wirelessCam.ftpPort)", for: .normal)
            camPillBtn.backgroundColor = studioColor("#1A2D4F")
        } else {
            camPillBtn.setTitle("Camera", for: .normal)
            camPillBtn.backgroundColor = studioColor("#3B1E1C")
        }

        if printerMgr.activeMissing() {
            printerPillBtn.setTitle("Printer not answering", for: .normal)
            printerPillBtn.backgroundColor = studioColor("#3B1E1C")
        } else if let pr = printerMgr.activeTarget, !pr.needsPin {
            printerPillBtn.setTitle("● \(pr.name)", for: .normal)
            printerPillBtn.backgroundColor = studioColor("#163529")
        } else if printerMgr.isScanning() {
            printerPillBtn.setTitle("Finding…", for: .normal)
            printerPillBtn.backgroundColor = studioColor("#3B2E14")
        } else {
            printerPillBtn.setTitle("Printer", for: .normal)
            printerPillBtn.backgroundColor = studioColor("#3B1E1C")
        }

        let q = printerMgr.pendingQueueCount()
        if q > 0 {
            modesDockBtn.setTitle("Queue\n\(q) waiting", for: .normal)
            modesDockBtn.backgroundColor = studioColor("#B45309")
        } else if printerMgr.autoPrintEnabled {
            modesDockBtn.setTitle("Auto Print\nON", for: .normal)
            modesDockBtn.backgroundColor = studioColor("#1B7358")
        } else {
            modesDockBtn.setTitle("Print Hub\nManual", for: .normal)
            modesDockBtn.backgroundColor = studioColor("#242432")
        }
    }

    private func refreshCounter() {
        stateLock.lock()
        let count = shots.count
        let idx = currentIndex
        let shotTime = (count > 0) ? shots[max(0, min(count - 1, idx))].timeStr : ""
        stateLock.unlock()
        counterLabel.text = count == 0
            ? "0 / 0 · Take a shot or press camera shutter"
            : "\(max(0, min(count - 1, idx)) + 1) / \(count) · \(shotTime) · Tap photo to print"
    }

    private func refreshFilmstrip() {
        stateLock.lock()
        let visible = Array(shots.prefix(24))
        let selIdx = currentIndex
        stateLock.unlock()

        for v in filmstripStack.arrangedSubviews { v.removeFromSuperview() }
        filmstripScroll.isHidden = visible.isEmpty
        if visible.isEmpty { return }

        for (i, shot) in visible.enumerated() {
            let selected = (i == selIdx)
            let tile = UIView()
            tile.backgroundColor = studioColor("#1A1A24")
            tile.layer.cornerRadius = 7
            tile.layer.borderWidth = selected ? 2 : 1
            tile.layer.borderColor = studioColor(selected ? "#D9462F" : "#292938").cgColor
            tile.clipsToBounds = true
            tile.translatesAutoresizingMaskIntoConstraints = false
            tile.widthAnchor.constraint(equalToConstant: 44).isActive = true
            tile.heightAnchor.constraint(equalToConstant: 44).isActive = true

            let iv = UIImageView()
            iv.contentMode = .scaleAspectFill
            iv.clipsToBounds = true
            iv.translatesAutoresizingMaskIntoConstraints = false
            tile.addSubview(iv)

            let btn = UIButton(type: .custom)
            btn.tag = i
            btn.backgroundColor = .clear
            btn.translatesAutoresizingMaskIntoConstraints = false
            btn.addTarget(self, action: #selector(filmstripThumbTapped(_:)), for: .touchUpInside)
            tile.addSubview(btn)

            NSLayoutConstraint.activate([
                iv.topAnchor.constraint(equalTo: tile.topAnchor),
                iv.leadingAnchor.constraint(equalTo: tile.leadingAnchor),
                iv.trailingAnchor.constraint(equalTo: tile.trailingAnchor),
                iv.bottomAnchor.constraint(equalTo: tile.bottomAnchor),
                btn.topAnchor.constraint(equalTo: tile.topAnchor),
                btn.leadingAnchor.constraint(equalTo: tile.leadingAnchor),
                btn.trailingAnchor.constraint(equalTo: tile.trailingAnchor),
                btn.bottomAnchor.constraint(equalTo: tile.bottomAnchor)
            ])

            if shot.edit.hasVisualEdits {
                let dot = UIView()
                dot.backgroundColor = studioColor("#D9462F")
                dot.layer.cornerRadius = 3.5
                dot.layer.borderWidth = 1
                dot.layer.borderColor = UIColor.white.cgColor
                dot.translatesAutoresizingMaskIntoConstraints = false
                tile.addSubview(dot)
                NSLayoutConstraint.activate([
                    dot.topAnchor.constraint(equalTo: tile.topAnchor, constant: 3),
                    dot.trailingAnchor.constraint(equalTo: tile.trailingAnchor, constant: -3),
                    dot.widthAnchor.constraint(equalToConstant: 7),
                    dot.heightAnchor.constraint(equalToConstant: 7)
                ])
            }

            let key = shot.url.path
            if let cached = filmstripThumbCache[key] {
                iv.image = cached
            } else {
                let targetUrl = shot.url
                renderQueue.async { [weak self, weak iv] in
                    guard let self = self,
                          let img = self.printerMgr.loadBasePreviewImage(sourceUrl: targetUrl, maxPixelSize: 120) else { return }
                    DispatchQueue.main.async {
                        if self.filmstripThumbCache.count > 60 { self.filmstripThumbCache.removeAll() }
                        self.filmstripThumbCache[key] = img
                        iv?.image = img
                    }
                }
            }
            filmstripStack.addArrangedSubview(tile)
        }
    }

    private func refreshStage() {
        guard !isLiveViewActive() else { return }
        refreshCounter()
        refreshFilmstrip()
        guard let shot = currentShot() else {
            emptyBox.isHidden = false
            stageQuickRow.isHidden = true
            editedBadge.isHidden = true
            stageImageView.image = nil
            return
        }
        emptyBox.isHidden = true
        stageQuickRow.isHidden = false
        editedBadge.isHidden = !shot.edit.hasVisualEdits

        stateLock.lock(); stageRenderGen += 1; let gen = stageRenderGen; stateLock.unlock()
        let ovPath = printerMgr.activeOverlayPath
        let ed = shot.edit
        renderQueue.async { [weak self] in
            guard let self = self else { return }
            self.stateLock.lock(); let stale = (gen != self.stageRenderGen); self.stateLock.unlock()
            if stale { return }
            let img = self.printerMgr.renderPreviewImage(sourceUrl: shot.url, edit: ed, overlayPath: ovPath, maxDim: 1280)
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.stateLock.lock(); let ok = (gen == self.stageRenderGen); self.stateLock.unlock()
                if ok && !self.isLiveViewActive() { self.stageImageView.image = img }
            }
        }
    }

    // MARK: - Actions

    @objc private func backTapped() { hideStudio() }
    @objc private func gridTapped() { delegate?.studioOpenSessionGallery() }
    @objc private func camPillTapped() { showCameraSheet() }
    @objc private func printerPillTapped() { showPrintHub(tab: Self.tabPrinters) }
    @objc private func stageTapped() { if currentShot() != nil { showPrintHub(tab: Self.tabPrint) } }
    @objc private func stageSendToDeskTapped() {
        guard let shot = currentShot() else { return }
        delegate?.studioSendPhotoToLaptopDesk(url: shot.url, edit: shot.edit)
    }
    @objc private func filmstripThumbTapped(_ sender: UIButton) {
        stateLock.lock()
        let ok = sender.tag >= 0 && sender.tag < shots.count
        if ok { currentIndex = sender.tag }
        stateLock.unlock()
        if ok {
            if isLiveViewActive() { stopLiveView() } else { refreshStage() }
        }
    }
    @objc private func openEditorTapped() { openSnapseedEditor() }
    @objc private func closePrintHub() { printHubBackdrop.isHidden = true }
    @objc private func closeCameraModal() { cameraModalBackdrop.isHidden = true }
    @objc private func jumpToPrintersTab() { selectHubTab(Self.tabPrinters) }

    @objc private func modesDockTapped() {
        let tab: Int
        if printerMgr.pendingQueueCount() > 0 { tab = Self.tabQueue }
        else if printerMgr.autoPrintEnabled { tab = Self.tabAuto }
        else if currentShot() != nil { tab = Self.tabPrint }
        else { tab = Self.tabPrinters }
        showPrintHub(tab: tab)
    }

    @objc private func hubTabTapped(_ sender: UIButton) { selectHubTab(sender.tag) }

    @objc private func swipedLeft() {
        stateLock.lock()
        if currentIndex + 1 < shots.count { currentIndex += 1 }
        stateLock.unlock()
        if isLiveViewActive() { stopLiveView() } else { refreshStage() }
    }

    @objc private func swipedRight() {
        stateLock.lock()
        if currentIndex > 0 { currentIndex -= 1 }
        stateLock.unlock()
        if isLiveViewActive() { stopLiveView() } else { refreshStage() }
    }

    @objc private func liveViewTapped() {
        if isLiveViewActive() {
            stopLiveView()
        } else {
            let hasCam = wirelessCam.isConnected() || (delegate?.studioIsUsbCameraConnected() == true)
            if !hasCam {
                delegate?.studioShowToast("Connect a wireless or USB camera first")
                showCameraSheet()
                return
            }
            startLiveView()
        }
    }

    @objc private func shutterTapped() {
        let hasCam = wirelessCam.isConnected() || (delegate?.studioIsUsbCameraConnected() == true)
        if !hasCam {
            delegate?.studioLaunchPhoneCamera()
            return
        }
        shutterBtn.isEnabled = false
        shutterBtn.alpha = 0.55
        if isLiveViewActive() { stopLiveView() }
        delegate?.studioTriggerAnyCapture { [weak self] data, err in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.shutterBtn.isEnabled = true
                self.shutterBtn.alpha = 1.0
                if data == nil || data?.isEmpty == true {
                    self.delegate?.studioShowToast(err ?? "Camera did not return a photo")
                }
            }
        }
    }

    // Tab 0 actions
    @objc private func copiesMinusTapped() {
        instCopies = max(1, instCopies - 1)
        printerMgr.defaultCopies = instCopies
        printerMgr.savePrefs()
        refreshTabPrint()
    }

    @objc private func copiesPlusTapped() {
        instCopies = min(10, instCopies + 1)
        printerMgr.defaultCopies = instCopies
        printerMgr.savePrefs()
        refreshTabPrint()
    }

    @objc private func instPaperTapped(_ sender: UIButton) {
        let idx = sender.tag
        guard idx >= 0 && idx < printerMgr.paperSizes.count else { return }
        instPaperKey = printerMgr.paperSizes[idx].key
        printerMgr.activePaperKey = instPaperKey
        printerMgr.savePrefs()
        refreshTabPrint()
    }

    @objc private func printNowTapped() { dispatchShot(forcePrintNow: true) }
    @objc private func addToQueueTapped() { dispatchShot(forcePrintNow: false) }

    private func dispatchShot(forcePrintNow: Bool) {
        guard let shot = instShot ?? currentShot() else {
            delegate?.studioShowToast("Take a photo first!")
            return
        }
        guard let target = printerMgr.activeTarget, !target.needsPin else {
            delegate?.studioShowToast(printerMgr.activeTarget?.needsPin == true ? "Enter the 6-digit Print Station PIN first" : "Connect a printer first")
            selectHubTab(Self.tabPrinters)
            return
        }
        let prevHold = printerMgr.holdQueueManual
        printerMgr.holdQueueManual = !forcePrintNow
        printerMgr.enqueuePrint(
            sourceUrl: shot.url,
            label: "Shot \(shot.timeStr)",
            copies: instCopies,
            paperKey: instPaperKey,
            brightness: shot.edit.exposure,
            overlayPath: printerMgr.activeOverlayPath,
            forcePrintNow: forcePrintNow,
            edit: shot.edit
        )
        printerMgr.holdQueueManual = prevHold
        if forcePrintNow {
            printHubBackdrop.isHidden = true
        } else {
            delegate?.studioShowToast("➕ Added to Print Queue (\(printerMgr.pendingQueueCount()) queued)")
            selectHubTab(Self.tabQueue)
        }
        refreshTopPills()
    }

    @objc private func sendToDeskTapped() {
        guard let shot = instShot ?? currentShot() else { return }
        delegate?.studioSendPhotoToLaptopDesk(url: shot.url, edit: shot.edit)
        printHubBackdrop.isHidden = true
    }

    // Tab 1 (Auto) actions
    @objc private func autoMasterSwitchChanged() {
        printerMgr.autoPrintEnabled = autoMasterSwitch.isOn
        printerMgr.savePrefs()
        refreshTopPills()
        refreshTabAuto()
        if autoMasterSwitch.isOn && printerMgr.activeTarget == nil {
            delegate?.studioShowToast("Connect a printer in the Printers tab")
            selectHubTab(Self.tabPrinters)
        }
    }

    @objc private func autoCopiesChipTapped(_ sender: UIButton) {
        printerMgr.defaultCopies = max(1, min(10, sender.tag))
        instCopies = printerMgr.defaultCopies
        printerMgr.savePrefs()
        refreshTabAuto()
    }

    @objc private func autoPaperTapped(_ sender: UIButton) {
        let idx = sender.tag
        guard idx >= 0 && idx < printerMgr.paperSizes.count else { return }
        printerMgr.activePaperKey = printerMgr.paperSizes[idx].key
        instPaperKey = printerMgr.activePaperKey
        printerMgr.savePrefs()
        refreshTabAuto()
    }

    // Tab 2 (Queue) actions
    @objc private func printAllQueuedTapped() {
        printerMgr.printAllQueued()
        refreshTabQueue()
        refreshTopPills()
    }

    @objc private func retryAllFailedTapped() {
        printerMgr.retryAllFailed()
        refreshTabQueue()
    }

    @objc private func clearDoneJobsTapped() {
        printerMgr.clearCompletedJobs()
        refreshTabQueue()
        refreshTopPills()
    }

    @objc private func retryQueueJobTapped(_ sender: UIButton) {
        let jobs = printerMgr.getPrintJobs()
        guard sender.tag >= 0 && sender.tag < jobs.count else { return }
        printerMgr.retryJob(jobs[sender.tag].id)
        refreshTabQueue()
    }

    @objc private func removeQueueJobTapped(_ sender: UIButton) {
        let jobs = printerMgr.getPrintJobs()
        guard sender.tag >= 0 && sender.tag < jobs.count else { return }
        printerMgr.removeJob(jobs[sender.tag].id)
        refreshTabQueue()
        refreshTopPills()
    }

    // Tab 3 (Printers) actions
    @objc private func rescanPrintersTapped() {
        printerMgr.startAutoDiscovery { [weak self] in
            DispatchQueue.main.async {
                self?.refreshTabPrinters()
                self?.refreshTopPills()
            }
        }
        refreshTabPrinters()
    }

    @objc private func scanQrFromModal() {
        printHubBackdrop.isHidden = true
        delegate?.studioLaunchQrScanner()
    }

    @objc private func addPrinterIpTapped() {
        guard let vc = delegate?.studioPresenterViewController() else { return }
        let alert = UIAlertController(
            title: "Add Wi-Fi / Wi-Fi Direct Printer IP",
            message: "Epson L8050 Direct: 192.168.223.1\nCanon SELPHY Direct: 192.168.18.1\nBrother Direct: 192.168.118.1",
            preferredStyle: .alert
        )
        alert.addTextField { tf in
            tf.placeholder = "192.168.223.1"
            tf.keyboardType = .decimalPad
        }
        alert.addAction(UIAlertAction(title: "Connect", style: .default) { [weak self] _ in
            let ip = alert.textFields?.first?.text ?? ""
            self?.delegate?.studioShowToast("Probing \(ip)…")
            self?.printerMgr.addManualIpPrinter(ip) { ok, msg in
                DispatchQueue.main.async {
                    self?.delegate?.studioShowToast(msg)
                    if ok { self?.refreshTabPrinters(); self?.refreshTopPills() }
                }
            }
        })
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        vc.present(alert, animated: true)
    }

    @objc private func pickAirPrintTapped() {
        guard let vc = delegate?.studioPresenterViewController() else { return }
        let saved: UIPrinter? = !printerMgr.airprintUrlString.isEmpty ? URL(string: printerMgr.airprintUrlString).map { UIPrinter(url: $0) } : nil
        let picker = UIPrinterPickerController(initiallySelectedPrinter: saved)
        let completion: UIPrinterPickerController.CompletionHandler = { [weak self] ctrl, userSelected, error in
            if userSelected, let chosen = ctrl.selectedPrinter {
                self?.printerMgr.setAirPrintPrinter(chosen)
                self?.delegate?.studioShowToast("✅ AirPrint connected: \(chosen.displayName)")
                self?.refreshTabPrinters()
                self?.refreshTopPills()
            } else if let err = error {
                self?.delegate?.studioShowToast("AirPrint: \(err.localizedDescription)")
            }
        }
        if UIDevice.current.userInterfaceIdiom == .pad {
            picker.present(from: CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.midY, width: 1, height: 1), in: vc.view, animated: true, completionHandler: completion)
        } else {
            picker.present(animated: true, completionHandler: completion)
        }
    }

    @objc private func connectBlePrinterTapped() {
        BtPrinterBridge.shared.presenter = { [weak self] in self?.delegate?.studioPresenterViewController() }
        delegate?.studioShowToast("Scanning Bluetooth LE thermal printers…")
        BtPrinterBridge.shared.nativeConnect(saved: false) { [weak self] ok, msg, proto, addr in
            guard let self = self else { return }
            if ok {
                let t = RovingPrinterManager.PrinterTarget(
                    id: "bt:\(addr)", name: msg.isEmpty ? "Bluetooth Thermal" : msg, kind: .bluetooth, address: addr,
                    subPrinterName: "", hostName: "", isThermal: true, isWifiDirect: false, needsPin: false,
                    hasIpp: false, hasLpd: false, hasRaw: false, isEpsonL: false, isL8050: false, isSelphy: false, btProto: proto
                )
                self.printerMgr.selectTarget(t)
                self.delegate?.studioShowToast("✅ Bluetooth connected: \(t.name)")
                self.refreshTabPrinters()
                self.refreshTopPills()
            } else {
                self.delegate?.studioShowToast(msg.isEmpty ? "No Bluetooth LE printer found" : msg)
            }
        }
    }

    @objc private func selectDiscoveredPrinter(_ sender: UIButton) {
        let targets = printerMgr.getDiscoveredTargets()
        guard sender.tag >= 0 && sender.tag < targets.count else { return }
        let t = targets[sender.tag]
        if t.kind == .laptopStation && t.needsPin {
            promptStationPin(for: t)
            return
        }
        printerMgr.selectTarget(t)
        delegate?.studioShowToast("✅ Connected: \(t.name)")
        refreshTabPrinters()
        refreshTopPills()
    }

    private func promptStationPin(for target: RovingPrinterManager.PrinterTarget) {
        guard let vc = delegate?.studioPresenterViewController() else { return }
        let url = URL(string: target.address)
        let host = url?.host ?? ""
        let port = url?.port ?? 47777
        let alert = UIAlertController(
            title: "Enter 6-Digit Print Station PIN",
            message: "Shown on \(target.hostName) in Offline Print Station (or tap Scan Station QR).",
            preferredStyle: .alert
        )
        alert.addTextField { tf in
            tf.placeholder = "6-digit PIN"
            tf.keyboardType = .numberPad
        }
        alert.addAction(UIAlertAction(title: "Pair", style: .default) { [weak self] _ in
            let pin = alert.textFields?.first?.text ?? ""
            self?.printerMgr.pairLaptopStation(host: host, port: port, pin: pin) { ok, msg, _ in
                DispatchQueue.main.async {
                    self?.delegate?.studioShowToast(msg)
                    if ok { self?.refreshTabPrinters(); self?.refreshTopPills() }
                }
            }
        })
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        vc.present(alert, animated: true)
    }

    // Lightroom Editor Actions
    @objc private func cancelEditorTapped() { editorOverlay.isHidden = true }
    @objc private func saveEditorTapped() { commitEditor(openPrintAfter: false) }

    @objc private func toolRailTapped(_ sender: UIButton) {
        selectEditorTool(sender.tag)
    }

    @objc private func toggleHistogramTapped() {
        histogramVisible.toggle()
        updateHistogramVisibility()
    }

    @objc private func toggleSplitCompareTapped() {
        cropCanvas.splitCompare.toggle()
        updateSplitButtonUi()
    }

    @objc private func undoEditorTapped() {
        guard historyIndex > 0 else { return }
        historyIndex -= 1
        editorDraft = historyStack[historyIndex]
        cropCanvas.edit = editorDraft
        syncEditorControls()
    }

    @objc private func redoEditorTapped() {
        guard historyIndex >= 0 && historyIndex + 1 < historyStack.count else { return }
        historyIndex += 1
        editorDraft = historyStack[historyIndex]
        cropCanvas.edit = editorDraft
        syncEditorControls()
    }

    @objc private func autoFixEditorTapped() {
        guard let img = cropCanvas.baseImage else {
            delegate?.studioShowToast("Photo is still loading…")
            return
        }
        autoFixBtn.isEnabled = false
        renderQueue.async { [weak self] in
            let adj = RovingDevelopEngine.autoFix(for: img)
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.autoFixBtn.isEnabled = true
                if self.editorOverlay.isHidden { return }
                self.editorDraft = self.editorDraft.withAdjMap(
                    adj, nextPresetKey: "auto", nextDeskPresetId: "", nextAmount: 100, nextBase: adj
                )
                self.cropCanvas.edit = self.editorDraft
                self.pushHistory()
                self.syncEditorControls()
                self.delegate?.studioShowToast("Auto fix applied")
            }
        }
    }

    @objc private func showEditorMoreSheet() {
        guard let vc = delegate?.studioPresenterViewController() else { return }
        let sheet = UIAlertController(title: "Editor Actions", message: nil, preferredStyle: .actionSheet)
        sheet.addAction(UIAlertAction(title: "Save & Open Print", style: .default) { [weak self] _ in
            self?.commitEditor(openPrintAfter: true)
        })
        sheet.addAction(UIAlertAction(title: histogramVisible ? "Hide RGB Histogram" : "Show RGB Histogram", style: .default) { [weak self] _ in
            self?.toggleHistogramTapped()
        })
        sheet.addAction(UIAlertAction(title: "Copy Settings", style: .default) { [weak self] _ in
            guard let self = self else { return }
            self.copiedLook = self.editorDraft.resetCrop()
            self.delegate?.studioShowToast("Settings copied")
        })
        if let copied = copiedLook {
            sheet.addAction(UIAlertAction(title: "Paste Settings", style: .default) { [weak self] _ in
                guard let self = self else { return }
                var next = self.editorDraft.withAdjMap(
                    copied.toAdjMap(),
                    nextPresetKey: copied.presetKey,
                    nextDeskPresetId: copied.deskPresetId,
                    nextAmount: copied.presetAmount,
                    nextBase: copied.presetBase
                )
                next.deskLook = copied.deskLook
                self.editorDraft = next
                self.cropCanvas.edit = next
                self.pushHistory()
                self.syncEditorControls()
                self.delegate?.studioShowToast("Settings pasted")
            })
        }
        let autoTitle = applyToneToNewShots ? "Auto-apply to new shots: ON" : "Auto-apply to new shots: OFF"
        sheet.addAction(UIAlertAction(title: autoTitle, style: .default) { [weak self] _ in
            guard let self = self else { return }
            self.stateLock.lock()
            self.applyToneToNewShots.toggle()
            let isOn = self.applyToneToNewShots
            if isOn { var tpl = self.editorDraft; tpl.deskLook = DeskLook.forNewShots(tpl.deskLook); self.defaultToneTemplate = tpl }
            self.stateLock.unlock()
            self.delegate?.studioShowToast(isOn ? "New shots will inherit this look" : "Auto-apply turned off")
        })
        sheet.addAction(UIAlertAction(title: "Reset All Edits", style: .destructive) { [weak self] _ in
            guard let self = self else { return }
            self.editorDraft = PhotoEdit()
            self.cropCanvas.edit = self.editorDraft
            self.lookSel = -1; self.lookSkinOpen = false
            self.pushHistory()
            self.syncEditorControls()
        })
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        if let pop = sheet.popoverPresentationController {
            pop.sourceView = moreBtn
            pop.sourceRect = moreBtn.bounds
        }
        vc.present(sheet, animated: true)
    }

    @objc private func rotate90Tapped() {
        editorDraft.rotate90 = (editorDraft.rotate90 + 90) % 360
        cropCanvas.edit = editorDraft
        pushHistory()
        refreshToolRailIndicators()
    }

    @objc private func flipHTapped() {
        editorDraft.flipH.toggle()
        cropCanvas.edit = editorDraft
        pushHistory()
        refreshToolRailIndicators()
    }

    @objc private func resetCropTapped() {
        editorDraft = editorDraft.resetCrop()
        cropCanvas.edit = editorDraft
        pushHistory()
        syncEditorControls()
    }

    @objc private func aspectChipTapped(_ sender: UIButton) {
        let keys = ["frame", "4x6", "2x6", "5x7", "1x1", "3x4", "16x9"]
        guard sender.tag >= 0 && sender.tag < keys.count else { return }
        editorDraft.aspectKey = keys[sender.tag]
        editorDraft.panX = 0
        editorDraft.panY = 0
        cropCanvas.edit = editorDraft
        pushHistory()
        syncEditorControls()
    }

    private func applyDeskPreset(_ p: DeskEditPreset) {
        editorDraft = editorDraft.withDeskPreset(p)
        cropCanvas.edit = editorDraft
        pushHistory()
        syncEditorControls()
        if !deskPresetHintShown {
            deskPresetHintShown = true
            delegate?.studioShowToast("Laptop preset: full look applies when you Send to Desk")
        }
    }

    private func applyBuiltinLook(_ key: String) {
        editorDraft = editorDraft.withPreset(key)
        cropCanvas.edit = editorDraft
        pushHistory()
        syncEditorControls()
    }

    @objc private func hslBandTapped(_ sender: UIButton) {
        guard sender.tag >= 0 && sender.tag < RovingDevelopEngine.mixCodes.count else { return }
        selectedHslBand = sender.tag
        syncHslControls()
    }

    @objc private func resetHslBandTapped() {
        let code = RovingDevelopEngine.mixCodes[selectedHslBand]
        editorDraft = editorDraft.withValue("m\(code)h", 0).withValue("m\(code)s", 0).withValue("m\(code)l", 0)
        cropCanvas.edit = editorDraft
        pushHistory()
        syncHslControls()
        refreshToolRailIndicators()
    }

    private func onHslSliderChanged(_ channel: String, _ val: Int, _ fromUser: Bool) {
        guard fromUser, !editorSyncing else { return }
        let code = RovingDevelopEngine.mixCodes[selectedHslBand]
        cropCanvas.isSliderDragging = true
        editorDraft = editorDraft.withValue("m\(code)\(channel)", val)
        cropCanvas.edit = editorDraft
    }

    private func onHslSliderReleased() {
        cropCanvas.requestFullQualityRender()
        pushHistory()
        syncHslControls()
        refreshToolRailIndicators()
    }

    // Overlay Picker
    @objc private func pickOverlayTapped() {
        guard let vc = delegate?.studioPresenterViewController() else { return }
        var cfg = PHPickerConfiguration()
        cfg.selectionLimit = 1
        cfg.filter = .images
        let picker = PHPickerViewController(configuration: cfg)
        picker.delegate = self
        vc.present(picker, animated: true)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider else { return }
        if provider.hasItemConformingToTypeIdentifier("public.png") {
            provider.loadDataRepresentation(forTypeIdentifier: "public.png") { [weak self] data, _ in
                if let d = data { self?.savePickedOverlayData(d) }
            }
        } else if provider.canLoadObject(ofClass: UIImage.self) {
            provider.loadObject(ofClass: UIImage.self) { [weak self] obj, _ in
                if let img = obj as? UIImage, let d = img.pngData() { self?.savePickedOverlayData(d) }
            }
        }
    }

    private func savePickedOverlayData(_ data: Data) {
        guard data.count > 100 else { return }
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("studio_overlays", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appendingPathComponent("overlay_\(Int64(Date().timeIntervalSince1970 * 1000)).png")
        do {
            try data.write(to: dest, options: .atomic)
            printerMgr.activeOverlayPath = dest.path
            printerMgr.savePrefs()
            let ovImg = printerMgr.loadOverlayPreviewImage(overlayPath: dest.path, maxPixelSize: 1280)
            DispatchQueue.main.async { [weak self] in
                self?.delegate?.studioShowToast("Overlay frame applied!")
                if self?.editorOverlay.isHidden == false { self?.cropCanvas.overlayImage = ovImg }
                self?.refreshStage()
                if self?.printHubBackdrop.isHidden == false { self?.refreshHubUi() }
            }
        } catch {
            DispatchQueue.main.async { [weak self] in
                self?.delegate?.studioShowToast("Could not save overlay: \(error.localizedDescription)")
            }
        }
    }

    @objc private func clearOverlayTapped() {
        printerMgr.activeOverlayPath = ""
        printerMgr.savePrefs()
        refreshStage()
        refreshHubUi()
    }

    // Wireless Camera Actions
    @objc private func rescanCamerasTapped() {
        wirelessCam.scanAsync(
            onUpdate: { [weak self] _ in DispatchQueue.main.async { self?.refreshCameraModal() } },
            onDone: { [weak self] _ in DispatchQueue.main.async { self?.refreshCameraModal(); self?.refreshTopPills() } }
        )
        refreshCameraModal()
    }

    @objc private func connectCameraIpTapped() {
        guard let vc = delegate?.studioPresenterViewController() else { return }
        let alert = UIAlertController(
            title: "Connect Camera by Wi-Fi IP",
            message: "Canon: 192.168.1.2 · Nikon: 192.168.1.1 · Sony: 192.168.122.1 · Fuji: 192.168.0.1 · GoPro: 10.5.5.9",
            preferredStyle: .alert
        )
        alert.addTextField { tf in
            tf.placeholder = "192.168.1.2"
            tf.keyboardType = .decimalPad
        }
        alert.addAction(UIAlertAction(title: "Connect", style: .default) { [weak self] _ in
            let ip = alert.textFields?.first?.text ?? ""
            self?.delegate?.studioShowToast("Connecting to \(ip)…")
            DispatchQueue.global(qos: .userInitiated).async {
                let res = self?.wirelessCam.connectByIp(ip) ?? (false, "Failed")
                DispatchQueue.main.async {
                    self?.delegate?.studioShowToast(res.1)
                    self?.refreshCameraModal()
                    self?.refreshTopPills()
                }
            }
        })
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        vc.present(alert, animated: true)
    }

    @objc private func phoneCamTapped() {
        cameraModalBackdrop.isHidden = true
        delegate?.studioLaunchPhoneCamera()
    }

    @objc private func disconnectWirelessCamTapped() {
        stopLiveView()
        wirelessCam.disconnect()
        refreshCameraModal()
        refreshTopPills()
    }

    @objc private func selectDiscoveredCamera(_ sender: UIButton) {
        let cams = wirelessCam.getDiscoveredCameras()
        guard sender.tag >= 0 && sender.tag < cams.count else { return }
        let cam = cams[sender.tag]
        delegate?.studioShowToast("Connecting to \(cam.name)…")
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let (ok, msg) = self.wirelessCam.connect(cam)
            DispatchQueue.main.async {
                self.delegate?.studioShowToast(msg)
                if ok { self.cameraModalBackdrop.isHidden = true }
                self.refreshCameraModal()
                self.refreshTopPills()
            }
        }
    }

    @objc private func ftpSwitchChanged() {
        if cameraFtpSwitch.isOn {
            let (ok, msg) = wirelessCam.startFtpServer()
            delegate?.studioShowToast(msg)
            if !ok { cameraFtpSwitch.isOn = false }
        } else {
            wirelessCam.stopFtpServer()
            delegate?.studioShowToast("FTP Auto-Receive stopped")
        }
        refreshCameraModal()
        refreshTopPills()
    }

    // MARK: - UI Factory Helpers

    private func configurePill(_ b: UIButton, title: String, bg: String, fg: UIColor, action: Selector) {
        b.setTitle(title, for: .normal)
        b.setTitleColor(fg, for: .normal)
        b.titleLabel?.font = .boldSystemFont(ofSize: 12)
        b.backgroundColor = studioColor(bg)
        b.layer.cornerRadius = 11
        b.contentEdgeInsets = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
        b.addTarget(self, action: action, for: .touchUpInside)
    }

    private func makePill(_ title: String, bg: String, fg: UIColor, action: Selector) -> UIButton {
        let b = UIButton(type: .system)
        configurePill(b, title: title, bg: bg, fg: fg, action: action)
        return b
    }

    private func makeActionBtn(_ title: String, bg: String, height: CGFloat = 40, action: Selector) -> UIButton {
        let b = UIButton(type: .system)
        b.setTitle(title, for: .normal)
        b.setTitleColor(.white, for: .normal)
        b.titleLabel?.font = .boldSystemFont(ofSize: 12.5)
        b.backgroundColor = studioColor(bg)
        b.layer.cornerRadius = 10
        b.translatesAutoresizingMaskIntoConstraints = false
        b.heightAnchor.constraint(equalToConstant: height).isActive = true
        b.addTarget(self, action: action, for: .touchUpInside)
        return b
    }

    private func makeSwitchRow(_ title: String, sw: UISwitch, action: Selector) -> UIView {
        let row = UIStackView()
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 10
        let lbl = UILabel()
        lbl.text = title
        lbl.font = .systemFont(ofSize: 12.5, weight: .semibold)
        lbl.textColor = studioColor("#E2DFEA")
        lbl.numberOfLines = 2
        sw.onTintColor = studioColor("#2EA66B")
        sw.addTarget(self, action: action, for: .valueChanged)
        row.addArrangedSubview(lbl)
        row.addArrangedSubview(sw)
        return row
    }

    private func setupModalBackdrop(_ v: UIView) {
        v.backgroundColor = UIColor.black.withAlphaComponent(0.72)
        v.isHidden = true
        v.translatesAutoresizingMaskIntoConstraints = false
        addSubview(v)
        NSLayoutConstraint.activate([
            v.topAnchor.constraint(equalTo: topAnchor),
            v.leadingAnchor.constraint(equalTo: leadingAnchor),
            v.trailingAnchor.constraint(equalTo: trailingAnchor),
            v.bottomAnchor.constraint(equalTo: bottomAnchor)
        ])
    }

    private func makeSheetCard(in backdrop: UIView, maxHeightRatio: CGFloat) -> UIView {
        let card = UIView()
        card.backgroundColor = studioColor("#181822")
        card.layer.cornerRadius = 20
        card.layer.maskedCorners = [.layerMinXMinYCorner, .layerMaxXMinYCorner]
        card.translatesAutoresizingMaskIntoConstraints = false
        backdrop.addSubview(card)
        NSLayoutConstraint.activate([
            card.leadingAnchor.constraint(equalTo: backdrop.leadingAnchor),
            card.trailingAnchor.constraint(equalTo: backdrop.trailingAnchor),
            card.bottomAnchor.constraint(equalTo: backdrop.bottomAnchor),
            card.heightAnchor.constraint(lessThanOrEqualTo: backdrop.heightAnchor, multiplier: maxHeightRatio)
        ])
        return card
    }

    private func makeSheetScroll(in card: UIView) -> UIScrollView {
        let s = UIScrollView()
        s.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(s)
        NSLayoutConstraint.activate([
            s.topAnchor.constraint(equalTo: card.topAnchor),
            s.leadingAnchor.constraint(equalTo: card.leadingAnchor),
            s.trailingAnchor.constraint(equalTo: card.trailingAnchor),
            s.bottomAnchor.constraint(equalTo: card.safeAreaLayoutGuide.bottomAnchor)
        ])
        return s
    }

    private func makeSheetStack(in scroll: UIScrollView) -> UIStackView {
        let st = UIStackView()
        st.axis = .vertical
        st.spacing = 12
        st.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(st)
        NSLayoutConstraint.activate([
            st.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 18),
            st.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 18),
            st.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -18),
            st.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24)
        ])
        return st
    }
}

// MARK: - Skin & Masks Editor Tabs (syncs via PB4U-LOOK1 to Laptop Desk). Mirrors Android RovingStudioController.

extension RovingStudioOverlay {
    private func lookObj() -> [String: Any] { return DeskLook.parse(editorDraft.deskLook) }

    private func setLook(_ o: [String: Any]) {
        editorDraft.deskLook = DeskLook.serialize(o)
        cropCanvas.edit = editorDraft
    }

    private func lookLabel(_ text: String, size: CGFloat = 11.5, bold: Bool = true, color: String = "#E2DFEA") -> UILabel {
        let l = UILabel()
        l.text = text
        l.font = bold ? .boldSystemFont(ofSize: size) : .systemFont(ofSize: size)
        l.textColor = studioColor(color)
        l.numberOfLines = 0
        return l
    }

    private func lookButton(_ title: String, bg: String, _ action: @escaping () -> Void) -> UIButton {
        let b = UIButton(type: .system, primaryAction: UIAction { _ in action() })
        b.setTitle(title, for: .normal)
        b.setTitleColor(.white, for: .normal)
        b.titleLabel?.font = .boldSystemFont(ofSize: 11.5)
        b.backgroundColor = studioColor(bg)
        b.layer.cornerRadius = 9
        b.contentEdgeInsets = UIEdgeInsets(top: 6, left: 10, bottom: 6, right: 10)
        return b
    }

    private func lookRow(_ views: [UIView]) -> UIView {
        let sc = UIScrollView()
        sc.showsHorizontalScrollIndicator = false
        sc.heightAnchor.constraint(equalToConstant: 32).isActive = true
        let st = UIStackView(arrangedSubviews: views)
        st.axis = .horizontal
        st.spacing = 6
        st.translatesAutoresizingMaskIntoConstraints = false
        sc.addSubview(st)
        NSLayoutConstraint.activate([
            st.topAnchor.constraint(equalTo: sc.topAnchor), st.bottomAnchor.constraint(equalTo: sc.bottomAnchor),
            st.leadingAnchor.constraint(equalTo: sc.leadingAnchor), st.trailingAnchor.constraint(equalTo: sc.trailingAnchor),
            st.heightAnchor.constraint(equalToConstant: 30)
        ])
        return sc
    }

    private func addLookSlider(
        into: UIStackView,
        title: String,
        minV: Int,
        maxV: Int,
        defaultVal: Int = 0,
        value: Int,
        unit: String = "",
        hideOverlayWhileDragging: Bool = false,
        onChange: @escaping (Int) -> Void
    ) {
        let row = StudioSliderRow(
            title: title,
            minVal: minV,
            maxVal: maxV,
            defaultVal: defaultVal,
            unitSuffix: unit,
            accentColor: studioColor("#F59E0B"),
            onChange: { [weak self] v, fromUser in
                guard let self = self, fromUser else { return }
                if hideOverlayWhileDragging && self.lookOverlay {
                    self.cropCanvas.showMaskOverlay = false
                }
                onChange(v)
            },
            onRelease: { [weak self] in
                guard let self = self else { return }
                if hideOverlayWhileDragging {
                    self.cropCanvas.showMaskOverlay = self.lookOverlay
                }
                self.pushHistory()
                self.refreshLookChips()
                self.refreshToolRailIndicators()
            }
        )
        row.setValue(value, notify: false)
        into.addArrangedSubview(row)
    }

    func buildSkinPane() {
        let col = makeEditorScrollContainer(in: paneSkin)
        let skinRow = UIStackView()
        skinRow.axis = .horizontal
        skinRow.alignment = .center
        skinRow.addArrangedSubview(lookLabel("Skin Tone Enhance", size: 13, color: "#FFFFFF"))
        lookSkinSwitch.onTintColor = studioColor("#2EA66B")
        lookSkinSwitch.addAction(UIAction { [weak self] _ in self?.lookSkinToggled() }, for: .valueChanged)
        skinRow.addArrangedSubview(lookSkinSwitch)
        col.addArrangedSubview(skinRow)
        col.addArrangedSubview(lookLabel("Close preview here; full retouching syncs to Laptop Desk on send.", size: 10.5, bold: false, color: "#8E8A9E"))
        lookSkinBox.axis = .vertical
        lookSkinBox.spacing = 4
        col.addArrangedSubview(lookSkinBox)
    }

    func buildMasksPane() {
        let col = makeEditorScrollContainer(in: paneMasks)
        let kinds: [(String, String)] = [
            ("p0", "+ Person"), ("p1", "+ Background"),
            ("ff", "+ Face"), ("fk", "+ Body"), ("fh", "+ Hair"), ("fc", "+ Clothes"),
            ("b", "+ Brush"), ("r", "+ Radial"), ("l", "+ Linear"), ("c", "+ Colour"), ("y", "+ Luma")
        ]
        col.addArrangedSubview(lookRow(kinds.map { k in
            lookButton(k.1, bg: "#2E2547") { [weak self] in self?.addLookMask(k.0) }
        }))
        lookChipsHolder.axis = .vertical
        col.addArrangedSubview(lookChipsHolder)
        lookMaskPanel.axis = .vertical
        lookMaskPanel.spacing = 4
        col.addArrangedSubview(lookMaskPanel)
        cropCanvas.onLookTouch = { [weak self] phase, u, v in self?.onLookTouch(phase, u, v) }
    }

    private func lookSkinToggled() {
        if editorSyncing { return }
        var o = lookObj()
        if lookSkinSwitch.isOn {
            lookSkinOpen = true
            if !DeskLook.skinActive(o) { o["skb"] = 35; o["sks"] = 40 }
        } else {
            lookSkinOpen = false
            for k in DeskLook.skinKeys { o.removeValue(forKey: k.0) }
        }
        setLook(o)
        pushHistory()
        refreshSkinPane()
        refreshToolRailIndicators()
    }

    private func addLookMask(_ kind: String) {
        var o = lookObj()
        var mk = DeskLook.masks(o)
        if mk.count >= DeskLook.maxMasks { delegate?.studioShowToast("Up to \(DeskLook.maxMasks) masks on one photo"); return }
        var m: [String: Any] = ["t": String(kind.prefix(1)), "a": [String: Any](), "amt": 100]
        switch kind {
        case "p1": m["i"] = 1
        case "ff": m["t"] = "f"; m["pt"] = "f"
        case "fk": m["t"] = "f"; m["pt"] = "k"
        case "fh": m["t"] = "f"; m["pt"] = "h"
        case "fc": m["t"] = "f"; m["pt"] = "c"
        case "b": m["s"] = [[Any]]()
        case "r": m["x"] = 0.5; m["y"] = 0.42; m["rx"] = 0.2; m["ry"] = 0.28; m["f"] = 50
        case "l": m["x0"] = 0.5; m["y0"] = 0.0; m["x1"] = 0.5; m["y1"] = 0.45
        case "c": m["tol"] = 30
        case "y": m["lo"] = 70; m["hi"] = 100
        default: break
        }
        mk.append(m); o["mk"] = mk
        let isAi = kind.hasPrefix("p") || kind.hasPrefix("f")
        lookSel = mk.count - 1; lookOverlay = !isAi
        setLook(o)
        pushHistory()
        refreshMasksPane()
        refreshToolRailIndicators()
        if isAi {
            delegate?.studioShowToast("AI finds \(DeskLook.maskName(m)) on Laptop Desk. Adjust sliders below.")
        }
    }

    /// Changes the selected mask in a fresh copy of the look and saves it.
    private func editSel(_ change: (inout [String: Any]) -> Void) {
        var o = lookObj(); var mk = DeskLook.masks(o)
        guard lookSel >= 0 && lookSel < mk.count else { return }
        change(&mk[lookSel]); o["mk"] = mk; setLook(o)
    }

    func updateLookTouch() {
        let mk = DeskLook.masks(lookObj())
        let t = (lookSel >= 0 && lookSel < mk.count) ? (mk[lookSel]["t"] as? String ?? "") : ""
        cropCanvas.lookTouchActive = lookMasksTabActive && "brlcy".contains(t) && !t.isEmpty
        cropCanvas.selectedMask = lookMasksTabActive ? lookSel : -1
        cropCanvas.showMaskOverlay = lookMasksTabActive && lookOverlay
        cropCanvas.brushRadius = lookBrushRadius
        cropCanvas.brushFeather = lookBrushFeather
    }

    private func refreshLookChips() {
        for v in lookChipsHolder.arrangedSubviews { v.removeFromSuperview() }
        let mk = DeskLook.masks(lookObj())
        if lookSel >= mk.count { lookSel = mk.count - 1 }
        if !mk.isEmpty {
            var chips: [UIView] = []
            for (i, m) in mk.enumerated() {
                let label = "\(i + 1) · \(DeskLook.maskName(m))" + (DeskLook.maskEffective(m) ? "" : " (empty)")
                chips.append(lookButton(label, bg: i == lookSel ? "#D9462F" : "#242432") { [weak self] in
                    guard let self = self else { return }
                    let mt = m["t"] as? String ?? ""
                    self.lookSel = self.lookSel == i ? -1 : i
                    self.lookOverlay = self.lookSel >= 0 && mt != "p" && mt != "f"
                    self.refreshMasksPane()
                })
            }
            lookChipsHolder.addArrangedSubview(lookRow(chips))
        }
        updateLookTouch()
    }

    func refreshSkinPane() {
        let o = lookObj()
        let skinOn = DeskLook.skinActive(o) || lookSkinOpen
        let wasSync = editorSyncing
        editorSyncing = true
        lookSkinSwitch.isOn = skinOn
        editorSyncing = wasSync
        for v in lookSkinBox.arrangedSubviews { v.removeFromSuperview() }
        if skinOn {
            for k in DeskLook.skinKeys {
                let key = k.0
                let unit = ["sks", "skc", "skrd"].contains(key) ? "%" : ""
                addLookSlider(into: lookSkinBox, title: k.1, minV: k.2, maxV: k.3, value: DeskLook.int(o[key]), unit: unit) { [weak self] v in
                    guard let self = self else { return }
                    var n = self.lookObj()
                    if v != 0 { n[key] = v } else { n.removeValue(forKey: key) }
                    self.setLook(n)
                }
            }
        }
    }

    func refreshMasksPane() {
        let o = lookObj()
        refreshLookChips()
        for v in lookMaskPanel.arrangedSubviews { v.removeFromSuperview() }
        let mk = DeskLook.masks(o)
        guard lookSel >= 0 && lookSel < mk.count else {
            lookMaskPanel.addArrangedSubview(lookLabel("Tap a mask above to adjust part of the photo (AI Person/Face/Hair/Clothes sync to Laptop Desk).", size: 10.5, bold: false, color: "#8E8A9E"))
            return
        }
        let m = mk[lookSel]
        let t = m["t"] as? String ?? ""
        let isAi = (t == "p" || t == "f")
        var btns: [UIView] = []
        btns.append(lookButton("⇄ Invert", bg: DeskLook.int(m["i"]) != 0 ? "#4F46E5" : "#242432") { [weak self] in
            self?.editSel { sm in if DeskLook.int(sm["i"]) != 0 { sm["i"] = nil } else { sm["i"] = 1 } }
            self?.pushHistory()
            self?.refreshMasksPane()
        })
        if !isAi {
            btns.append(lookButton(lookOverlay ? "◉ Overlay" : "○ Overlay", bg: lookOverlay ? "#4F46E5" : "#242432") { [weak self] in
                guard let self = self else { return }
                self.lookOverlay.toggle(); self.refreshMasksPane()
            })
        }
        if t == "b" {
            btns.append(lookButton(lookErase ? "Erasing" : "Erase", bg: lookErase ? "#4F46E5" : "#242432") { [weak self] in
                guard let self = self else { return }
                self.lookErase.toggle(); self.refreshMasksPane()
            })
            btns.append(lookButton("↶ Stroke", bg: "#242432") { [weak self] in
                self?.editSel { sm in var s = (sm["s"] as? [[Any]]) ?? []; if !s.isEmpty { s.removeLast() }; sm["s"] = s }
                self?.pushHistory()
                self?.refreshLookChips()
            })
        }
        btns.append(lookButton("Delete", bg: "#3B1E1C") { [weak self] in
            guard let self = self else { return }
            var n = self.lookObj(); var l = DeskLook.masks(n)
            if self.lookSel >= 0 && self.lookSel < l.count { l.remove(at: self.lookSel) }
            n["mk"] = l; self.lookSel = -1; self.setLook(n)
            self.pushHistory()
            self.refreshMasksPane()
            self.refreshToolRailIndicators()
        })
        lookMaskPanel.addArrangedSubview(lookRow(btns))

        let hint: String
        switch t {
        case "p", "f": hint = "Laptop AI segments \(DeskLook.maskName(m)) when sent to Desk (no live preview here)."
        case "b": hint = "Paint on the photo with one finger. Toggle Erase to remove paint."
        case "r": hint = "Drag inside oval to move, edge to resize, or outside to draw a new one."
        case "l": hint = "Drag from strongest point to where the fade ends."
        case "c": hint = (m["col"] as? [Any]) == nil ? "Tap the photo on the colour to target." : "Tap again to sample another colour."
        default: hint = "Tap photo to pick a brightness range, or adjust Darkest / Brightest."
        }
        lookMaskPanel.addArrangedSubview(lookLabel(hint, size: 10.5, bold: false, color: "#8E8A9E"))

        addLookSlider(
            into: lookMaskPanel,
            title: "Mask Strength",
            minV: 0, maxV: 100, defaultVal: 100,
            value: DeskLook.int(m["amt"], 100),
            unit: "%",
            hideOverlayWhileDragging: true
        ) { [weak self] v in
            self?.editSel { $0["amt"] = v }
        }

        switch t {
        case "b":
            addLookSlider(into: lookMaskPanel, title: "Brush Size", minV: 1, maxV: 40, defaultVal: 8, value: Int(lookBrushRadius * 200), unit: "%") { [weak self] v in
                self?.lookBrushRadius = CGFloat(max(1, v)) / 200; self?.updateLookTouch()
            }
            addLookSlider(into: lookMaskPanel, title: "Feather", minV: 0, maxV: 100, defaultVal: 50, value: lookBrushFeather, unit: "%") { [weak self] v in
                self?.lookBrushFeather = v; self?.updateLookTouch()
            }
        case "r":
            addLookSlider(into: lookMaskPanel, title: "Feather", minV: 0, maxV: 100, defaultVal: 50, value: DeskLook.int(m["f"], 50), unit: "%") { [weak self] v in
                self?.editSel { $0["f"] = v }
            }
        case "c":
            addLookSlider(into: lookMaskPanel, title: "Colour Range", minV: 0, maxV: 100, defaultVal: 30, value: DeskLook.int(m["tol"], 30), unit: "%") { [weak self] v in
                self?.editSel { $0["tol"] = v }
            }
        case "y":
            addLookSlider(into: lookMaskPanel, title: "Darkest", minV: 0, maxV: 100, defaultVal: 70, value: DeskLook.int(m["lo"], 70), unit: "%") { [weak self] v in
                self?.editSel { $0["lo"] = v }
            }
            addLookSlider(into: lookMaskPanel, title: "Brightest", minV: 0, maxV: 100, defaultVal: 100, value: DeskLook.int(m["hi"], 100), unit: "%") { [weak self] v in
                self?.editSel { $0["hi"] = v }
            }
        default: break
        }

        lookMaskPanel.addArrangedSubview(lookLabel("Local Adjustments:", size: 11, bold: true, color: "#B5AFC4"))
        let a = (m["a"] as? [String: Any]) ?? [:]
        for k in DeskLook.maskKeys {
            let key = k.0
            let unit = (key == "sp" || key == "n") ? "%" : ""
            addLookSlider(
                into: lookMaskPanel,
                title: k.1,
                minV: k.2, maxV: k.3,
                value: DeskLook.int(a[key]),
                unit: unit,
                hideOverlayWhileDragging: true
            ) { [weak self] v in
                self?.editSel { sm in
                    var aa = (sm["a"] as? [String: Any]) ?? [:]
                    if v != 0 { aa[key] = v } else { aa.removeValue(forKey: key) }
                    sm["a"] = aa
                }
            }
        }
    }

    private func r4(_ v: CGFloat) -> Double { return (Double(v) * 10000).rounded() / 10000 }

    /// Touches on the photo while a Brush / Radial / Linear / Colour / Brightness mask is picked (phase 0 down, 1 move, 2 up).
    private func onLookTouch(_ phase: Int, _ u: CGFloat, _ v: CGFloat) {
        var o = lookObj(); var mk = DeskLook.masks(o)
        guard lookSel >= 0 && lookSel < mk.count, let img = cropCanvas.baseImage else { return }
        var m = mk[lookSel]
        let bw = max(1, img.size.width), bh = max(1, img.size.height)
        let t = m["t"] as? String ?? ""
        if phase == 0 {
            switch t {
            case "b":
                var s = (m["s"] as? [[Any]]) ?? []
                s.append([r4(lookBrushRadius), lookBrushFeather, lookErase ? 1 : 0, r4(u), r4(v)])
                m["s"] = s; lookDrag = "b"; cropCanvas.brushHover = CGPoint(x: u, y: v)
            case "r":
                let rx = max(0.01, CGFloat(DeskLook.dbl(m["rx"], 0.2))), ry = max(0.01, CGFloat(DeskLook.dbl(m["ry"], 0.2)))
                let cx = CGFloat(DeskLook.dbl(m["x"], 0.5)), cy = CGFloat(DeskLook.dbl(m["y"], 0.5))
                let d = hypot((u - cx) / rx, (v - cy) / ry)
                if d < 0.75 { lookDrag = "move"; lookDragOffset = CGPoint(x: u - cx, y: v - cy) }
                else if d < 1.3 { lookDrag = "size" }
                else { m["x"] = r4(u); m["y"] = r4(v); m["rx"] = 0.01; m["ry"] = r4(0.01 * bw / bh); lookDrag = "size" }
            case "l":
                m["x0"] = r4(u); m["y0"] = r4(v); m["x1"] = r4(u); m["y1"] = r4(v + 0.01); lookDrag = "l"
            case "c", "y":
                guard let rgb = samplePhoto(img, u, v) else { return }
                if t == "c" { m["col"] = rgb }
                else {
                    let luma: Double = 0.299 * Double(rgb[0]) + 0.587 * Double(rgb[1]) + 0.114 * Double(rgb[2])
                    let yv = Int(luma / 2.55)
                    m["lo"] = max(0, yv - 15); m["hi"] = min(100, yv + 15)
                }
                lookOverlay = true
                mk[lookSel] = m; o["mk"] = mk; setLook(o)
                pushHistory()
                refreshMasksPane()
                return
            default: return
            }
        } else if phase == 1 {
            switch lookDrag {
            case "b":
                cropCanvas.brushHover = CGPoint(x: u, y: v)
                var s = (m["s"] as? [[Any]]) ?? []
                guard var st = s.last, st.count >= 5, st.count < 4000 else { return }
                let lx = CGFloat(DeskLook.dbl(st[st.count - 2], 0)), ly = CGFloat(DeskLook.dbl(st[st.count - 1], 0))
                if hypot((u - lx) * bw, (v - ly) * bh) < lookBrushRadius * max(bw, bh) * 0.3 { return }
                st.append(r4(u)); st.append(r4(v)); s[s.count - 1] = st; m["s"] = s
            case "move": m["x"] = r4(u - lookDragOffset.x); m["y"] = r4(v - lookDragOffset.y)
            case "size":
                m["rx"] = r4(max(0.01, abs(u - CGFloat(DeskLook.dbl(m["x"], 0.5)))))
                m["ry"] = r4(max(0.01, abs(v - CGFloat(DeskLook.dbl(m["y"], 0.5)))))
            case "l": m["x1"] = r4(u); m["y1"] = r4(v)
            default: return
            }
        } else {
            if lookDrag.isEmpty { return }
            lookDrag = ""; cropCanvas.brushHover = nil
            pushHistory()
            refreshLookChips()
            return
        }
        mk[lookSel] = m; o["mk"] = mk; setLook(o)
    }

    /// Average colour (5 x 5) of the unedited photo at u, v.
    private func samplePhoto(_ img: UIImage, _ u: CGFloat, _ v: CGFloat) -> [Int]? {
        guard let s = lookSampleSmall(img) else { return nil }
        let x0 = max(2, min(s.w - 3, Int(u * CGFloat(s.w)))), y0 = max(2, min(s.h - 3, Int(v * CGFloat(s.h))))
        var r = 0, g = 0, b = 0
        for dy in -2...2 { for dx in -2...2 { let i = ((y0 + dy) * s.w + x0 + dx) * 4; r += Int(s.px[i]); g += Int(s.px[i + 1]); b += Int(s.px[i + 2]) } }
        return [r / 25, g / 25, b / 25]
    }
    private func lookSampleSmall(_ img: UIImage) -> DeskLook.Small? {
        if let c = lookSmallCache, c.0 === img { return c.1 }
        guard let s = DeskLook.small(img) else { return nil }
        lookSmallCache = (img, s)
        return s
    }
}

private func studioColor(_ hex: String) -> UIColor {
    var s = hex.trimmingCharacters(in: .whitespacesAndNewlines)
    if s.hasPrefix("#") { s.removeFirst() }
    var rgb: UInt64 = 0
    Scanner(string: s).scanHexInt64(&rgb)
    return UIColor(
        red: CGFloat((rgb >> 16) & 0xFF) / 255.0,
        green: CGFloat((rgb >> 8) & 0xFF) / 255.0,
        blue: CGFloat(rgb & 0xFF) / 255.0,
        alpha: 1.0
    )
}
