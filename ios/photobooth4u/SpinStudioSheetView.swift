import UIKit
import AVFoundation

/// Translucent 5-tab 360 Studio Bottom Sheet (portrait: lower ~58% expandable to 84%;
/// landscape / iPad: right-hand 360pt drawer) so the live camera viewfinder stays visible
/// and updates in real time as the operator taps Presets, Motion, Frame & FX, Text, or Music.
final class SpinStudioSheetView: UIView, UITextFieldDelegate {

    enum StudioTab: Int, CaseIterable {
        case presets = 0
        case motion = 1
        case frameFx = 2
        case text = 3
        case music = 4

        var title: String {
            switch self {
            case .presets: return "✨ Presets"
            case .motion: return "🎬 Motion"
            case .frameFx: return "🖼️ FX"
            case .text: return "🔤 Text"
            case .music: return "🎵 Music"
            }
        }
    }

    enum EndClipSlot: String, CaseIterable {
        case intro
        case outro

        var title: String { self == .intro ? "Intro" : "Outro" }
    }

    // Callbacks into SpinArmViewController
    var onLookChanged: ((SpinStudioLook) -> Void)?
    /// The time button that is on (seconds); 0 = Follow. With a button on, it decides the video length too.
    var fixedTimeSec = 0
    var onLengthPicked: ((Int) -> Void)?
    var onDismiss: (() -> Void)?
    var onToggleCleanPreview: (() -> Void)?
    var onSheetLayoutChanged: (() -> Void)?
    var onSyncNow: (() -> Void)?
    var onSavePresetRequested: (() -> Void)?
    var onDeleteSavedPreset: ((SpinSavedPreset) -> Void)?
    var onPickOverlayPhotos: (() -> Void)?
    var onPickOverlayFiles: (() -> Void)?
    var onClearOverlay: (() -> Void)?
    var onPickMusic: (() -> Void)?
    var onClearMusic: (() -> Void)?
    var onPickEndClip: ((EndClipSlot, Bool) -> Void)?     // true = from Files, false = from Photos
    var onClearEndClip: ((EndClipSlot) -> Void)?
    var onRequestColorPicker: ((UIColor, @escaping (UIColor) -> Void) -> Void)?

    private var look: SpinStudioLook = SpinStudioLook()
    private var savedPresets: [SpinSavedPreset] = []
    private var customOverlayImage: UIImage? = nil
    private var activeMusicURL: URL? = nil
    private var endClips: [EndClipSlot: (url: URL, thumb: UIImage?, seconds: Double)] = [:]
    private var endClipPreparing: EndClipSlot? = nil
    private var activeTab: StudioTab = .presets
    private var activeCategory: String = "all"
    private var editingTextLine: Int = 1 // 1 = title, 2 = subtitle
    private var isExpanded: Bool = false
    private var isSyncing: Bool = false

    private var tileCache: [String: UIImage] = [:]
    private var audioPlayer: AVAudioPlayer?
    private var lastLayoutIsWide: Bool? = nil
    private var lastReportedSheetFrame: CGRect = .zero
    private var textDebounceItem: DispatchWorkItem? = nil

    // Theme palette matching photobooth4u dark charcoal + vermilion accent
    private let sheetBg = UIColor(red: 0x16/255.0, green: 0x15/255.0, blue: 0x1A/255.0, alpha: 0.94)
    private let cardBg = UIColor(white: 1, alpha: 0.08)
    private let accentRed = UIColor(red: 0xC9/255.0, green: 0x3D/255.0, blue: 0x27/255.0, alpha: 1.0)
    private let accentGold = UIColor(red: 0xE5/255.0, green: 0xC0/255.0, blue: 0x7B/255.0, alpha: 1.0)

    // Layout containers
    private let backdropBtn = UIButton(type: .custom)
    private let sheetCard = UIView()
    private let grabberBtn = UIButton(type: .system)
    private let titleLabel = UILabel()
    private let previewHeaderBtn = UIButton(type: .system)
    private let syncHeaderBtn = UIButton(type: .system)
    private let saveHeaderBtn = UIButton(type: .system)
    private let closeHeaderBtn = UIButton(type: .system)
    private let tabSeg = UISegmentedControl(items: StudioTab.allCases.map { $0.title })
    private let contentScroll = UIScrollView()
    private let contentStack = UIStackView()

    // Adaptive portrait / landscape constraints
    private var portraitConstraints: [NSLayoutConstraint] = []
    private var landscapeConstraints: [NSLayoutConstraint] = []
    private var portraitHeightConstraint: NSLayoutConstraint!

    // Persistent inputs (kept alive across tab re-renders so keyboard never glitches)
    private let titleField = UITextField()
    private let subField = UITextField()

    override init(frame: CGRect) {
        super.init(frame: frame)
        buildShell()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func configure(
        look: SpinStudioLook,
        savedPresets: [SpinSavedPreset],
        customOverlayImage: UIImage?,
        musicURL: URL?,
        isSyncing: Bool = false,
        initialTab: StudioTab? = nil
    ) {
        self.look = look
        self.savedPresets = savedPresets
        self.customOverlayImage = customOverlayImage
        self.activeMusicURL = musicURL
        self.isSyncing = isSyncing
        if let t = initialTab {
            self.activeTab = t
            tabSeg.selectedSegmentIndex = t.rawValue
        }
        titleField.text = look.text1
        subField.text = look.text2
        updateHeader()
        rebuildTabContent()
    }

    func setEndClips(intro: URL?, outro: URL?, preparing: EndClipSlot?) {
        for (slot, url) in [(EndClipSlot.intro, intro), (EndClipSlot.outro, outro)] {
            guard let url = url else {
                endClips[slot] = nil
                continue
            }
            if endClips[slot]?.url == url { continue }
            let asset = AVURLAsset(url: url)
            let sec = CMTimeGetSeconds(asset.duration)
            let gen = AVAssetImageGenerator(asset: asset)
            gen.maximumSize = CGSize(width: 160, height: 160)
            // The middle: clips often start and end on an empty picture.
            let cg = try? gen.copyCGImage(at: CMTime(seconds: sec * 0.5, preferredTimescale: 600), actualTime: nil)
            endClips[slot] = (url, cg.map { UIImage(cgImage: $0) }, sec)
        }
        endClipPreparing = preparing
        if activeTab == .music { rebuildTabContent() }
    }

    func stopPreviewAudio() {
        audioPlayer?.stop()
        audioPlayer = nil
    }

    func setKeyboardInset(_ inset: CGFloat) {
        contentScroll.contentInset.bottom = inset
        contentScroll.verticalScrollIndicatorInsets.bottom = inset
    }

    var isWideDrawerLayout: Bool {
        bounds.width > bounds.height && bounds.width >= 560
    }

    var sheetCardFrameInSelf: CGRect {
        if sheetCard.frame.width > 0 && sheetCard.frame.height > 0 {
            return sheetCard.frame
        }
        if isWideDrawerLayout {
            return CGRect(x: max(0, bounds.width - 370), y: 0, width: 370, height: bounds.height)
        }
        let h = bounds.height * (isExpanded ? 0.80 : 0.55)
        return CGRect(x: 0, y: max(0, bounds.height - h), width: bounds.width, height: h)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let isWide = isWideDrawerLayout
        if lastLayoutIsWide != isWide {
            lastLayoutIsWide = isWide
            if isWide {
                NSLayoutConstraint.deactivate(portraitConstraints)
                NSLayoutConstraint.activate(landscapeConstraints)
                sheetCard.layer.maskedCorners = [.layerMinXMinYCorner, .layerMinXMaxYCorner]
                grabberBtn.isHidden = true
            } else {
                NSLayoutConstraint.deactivate(landscapeConstraints)
                NSLayoutConstraint.activate(portraitConstraints)
                sheetCard.layer.maskedCorners = [.layerMinXMinYCorner, .layerMaxXMinYCorner]
                grabberBtn.isHidden = false
            }
        }
        if sheetCard.frame != lastReportedSheetFrame && sheetCard.frame.width > 0 && sheetCard.frame.height > 0 {
            lastReportedSheetFrame = sheetCard.frame
            onSheetLayoutChanged?()
        }
    }

    // MARK: - Shell Construction

    private func buildShell() {
        backgroundColor = .clear

        // Keep open preview area completely clear & un-dimmed; tapping the live preview expands to Clean Full-Screen Preview
        backdropBtn.backgroundColor = .clear
        backdropBtn.translatesAutoresizingMaskIntoConstraints = false
        backdropBtn.addTarget(self, action: #selector(didTapCleanPreview), for: .touchUpInside)
        addSubview(backdropBtn)

        sheetCard.backgroundColor = sheetBg
        sheetCard.layer.cornerRadius = 22
        sheetCard.layer.borderWidth = 1
        sheetCard.layer.borderColor = UIColor(white: 1, alpha: 0.14).cgColor
        sheetCard.clipsToBounds = true
        sheetCard.translatesAutoresizingMaskIntoConstraints = false
        addSubview(sheetCard)

        grabberBtn.setTitle("━━━", for: .normal)
        grabberBtn.setTitleColor(UIColor(white: 1, alpha: 0.35), for: .normal)
        grabberBtn.titleLabel?.font = .systemFont(ofSize: 12, weight: .black)
        grabberBtn.addTarget(self, action: #selector(didTapToggleExpand), for: .touchUpInside)
        grabberBtn.translatesAutoresizingMaskIntoConstraints = false

        titleLabel.font = .systemFont(ofSize: 14.5, weight: .bold)
        titleLabel.textColor = .white
        titleLabel.lineBreakMode = .byTruncatingTail
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        previewHeaderBtn.setTitle("👁", for: .normal)
        previewHeaderBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        previewHeaderBtn.setTitleColor(.white, for: .normal)
        previewHeaderBtn.backgroundColor = UIColor(white: 1, alpha: 0.15)
        previewHeaderBtn.layer.cornerRadius = 9
        previewHeaderBtn.accessibilityLabel = "Full-Screen Clean Preview"
        previewHeaderBtn.translatesAutoresizingMaskIntoConstraints = false
        previewHeaderBtn.widthAnchor.constraint(equalToConstant: 32).isActive = true
        previewHeaderBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true
        previewHeaderBtn.addTarget(self, action: #selector(didTapCleanPreview), for: .touchUpInside)

        syncHeaderBtn.setTitle("☁️ Sync", for: .normal)
        syncHeaderBtn.titleLabel?.font = .systemFont(ofSize: 11.5, weight: .bold)
        syncHeaderBtn.setTitleColor(.white, for: .normal)
        syncHeaderBtn.backgroundColor = UIColor(red: 0.15, green: 0.45, blue: 0.68, alpha: 0.9)
        syncHeaderBtn.layer.cornerRadius = 9
        syncHeaderBtn.contentEdgeInsets = UIEdgeInsets(top: 6, left: 8, bottom: 6, right: 8)
        syncHeaderBtn.addTarget(self, action: #selector(didTapSync), for: .touchUpInside)

        saveHeaderBtn.setTitle("💾 Save", for: .normal)
        saveHeaderBtn.titleLabel?.font = .systemFont(ofSize: 11.5, weight: .bold)
        saveHeaderBtn.setTitleColor(.white, for: .normal)
        saveHeaderBtn.backgroundColor = UIColor(white: 1, alpha: 0.14)
        saveHeaderBtn.layer.cornerRadius = 9
        saveHeaderBtn.contentEdgeInsets = UIEdgeInsets(top: 6, left: 8, bottom: 6, right: 8)
        saveHeaderBtn.addTarget(self, action: #selector(didTapSavePreset), for: .touchUpInside)

        closeHeaderBtn.setTitle("✕", for: .normal)
        closeHeaderBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        closeHeaderBtn.setTitleColor(.white, for: .normal)
        closeHeaderBtn.backgroundColor = UIColor(white: 1, alpha: 0.14)
        closeHeaderBtn.layer.cornerRadius = 15
        closeHeaderBtn.translatesAutoresizingMaskIntoConstraints = false
        closeHeaderBtn.widthAnchor.constraint(equalToConstant: 30).isActive = true
        closeHeaderBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true
        closeHeaderBtn.addTarget(self, action: #selector(didTapClose), for: .touchUpInside)

        let headerRow = UIStackView(arrangedSubviews: [titleLabel, previewHeaderBtn, syncHeaderBtn, saveHeaderBtn, closeHeaderBtn])
        headerRow.axis = .horizontal
        headerRow.alignment = .center
        headerRow.spacing = 5
        headerRow.translatesAutoresizingMaskIntoConstraints = false

        tabSeg.selectedSegmentIndex = 0
        tabSeg.selectedSegmentTintColor = accentRed
        tabSeg.backgroundColor = UIColor(white: 1, alpha: 0.10)
        tabSeg.setTitleTextAttributes([.foregroundColor: UIColor.white, .font: UIFont.systemFont(ofSize: 11.5, weight: .bold)], for: .selected)
        tabSeg.setTitleTextAttributes([.foregroundColor: UIColor(white: 0.82, alpha: 1), .font: UIFont.systemFont(ofSize: 11.5, weight: .semibold)], for: .normal)
        tabSeg.addTarget(self, action: #selector(didChangeTab), for: .valueChanged)
        tabSeg.translatesAutoresizingMaskIntoConstraints = false

        contentScroll.alwaysBounceVertical = true
        contentScroll.keyboardDismissMode = .interactive
        contentScroll.translatesAutoresizingMaskIntoConstraints = false

        contentStack.axis = .vertical
        contentStack.spacing = 12
        contentStack.alignment = .fill
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        contentScroll.addSubview(contentStack)

        sheetCard.addSubview(grabberBtn)
        sheetCard.addSubview(headerRow)
        sheetCard.addSubview(tabSeg)
        sheetCard.addSubview(contentScroll)

        setupTextField(titleField, placeholder: "Event Title (e.g. Maria & Juan)")
        setupTextField(subField, placeholder: "Subtitle / Date (e.g. Dec 12, 2026)")

        NSLayoutConstraint.activate([
            backdropBtn.topAnchor.constraint(equalTo: topAnchor),
            backdropBtn.bottomAnchor.constraint(equalTo: bottomAnchor),
            backdropBtn.leadingAnchor.constraint(equalTo: leadingAnchor),
            backdropBtn.trailingAnchor.constraint(equalTo: trailingAnchor),

            grabberBtn.topAnchor.constraint(equalTo: sheetCard.topAnchor, constant: 4),
            grabberBtn.centerXAnchor.constraint(equalTo: sheetCard.centerXAnchor),
            grabberBtn.heightAnchor.constraint(equalToConstant: 20),

            headerRow.topAnchor.constraint(equalTo: grabberBtn.bottomAnchor, constant: 2),
            headerRow.leadingAnchor.constraint(equalTo: sheetCard.leadingAnchor, constant: 14),
            headerRow.trailingAnchor.constraint(equalTo: sheetCard.trailingAnchor, constant: -14),

            tabSeg.topAnchor.constraint(equalTo: headerRow.bottomAnchor, constant: 8),
            tabSeg.leadingAnchor.constraint(equalTo: sheetCard.leadingAnchor, constant: 12),
            tabSeg.trailingAnchor.constraint(equalTo: sheetCard.trailingAnchor, constant: -12),
            tabSeg.heightAnchor.constraint(equalToConstant: 36),

            contentScroll.topAnchor.constraint(equalTo: tabSeg.bottomAnchor, constant: 10),
            contentScroll.leadingAnchor.constraint(equalTo: sheetCard.leadingAnchor),
            contentScroll.trailingAnchor.constraint(equalTo: sheetCard.trailingAnchor),
            contentScroll.bottomAnchor.constraint(equalTo: sheetCard.safeAreaLayoutGuide.bottomAnchor),

            contentStack.topAnchor.constraint(equalTo: contentScroll.contentLayoutGuide.topAnchor, constant: 4),
            contentStack.bottomAnchor.constraint(equalTo: contentScroll.contentLayoutGuide.bottomAnchor, constant: -18),
            contentStack.leadingAnchor.constraint(equalTo: contentScroll.contentLayoutGuide.leadingAnchor, constant: 14),
            contentStack.trailingAnchor.constraint(equalTo: contentScroll.contentLayoutGuide.trailingAnchor, constant: -14),
            contentStack.widthAnchor.constraint(equalTo: contentScroll.frameLayoutGuide.widthAnchor, constant: -28)
        ])

        portraitHeightConstraint = sheetCard.heightAnchor.constraint(equalTo: heightAnchor, multiplier: 0.55)
        portraitConstraints = [
            sheetCard.leadingAnchor.constraint(equalTo: leadingAnchor),
            sheetCard.trailingAnchor.constraint(equalTo: trailingAnchor),
            sheetCard.bottomAnchor.constraint(equalTo: bottomAnchor),
            portraitHeightConstraint
        ]
        landscapeConstraints = [
            sheetCard.topAnchor.constraint(equalTo: topAnchor),
            sheetCard.bottomAnchor.constraint(equalTo: bottomAnchor),
            sheetCard.trailingAnchor.constraint(equalTo: trailingAnchor),
            sheetCard.widthAnchor.constraint(equalToConstant: 370)
        ]
        NSLayoutConstraint.activate(portraitConstraints)
    }

    private func setupTextField(_ tf: UITextField, placeholder: String) {
        tf.attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [.foregroundColor: UIColor(white: 0.55, alpha: 1)])
        tf.textColor = .white
        tf.font = .systemFont(ofSize: 14, weight: .semibold)
        tf.backgroundColor = UIColor(white: 1, alpha: 0.09)
        tf.layer.cornerRadius = 10
        tf.layer.borderWidth = 1
        tf.layer.borderColor = UIColor(white: 1, alpha: 0.16).cgColor
        tf.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 44))
        tf.leftViewMode = .always
        tf.clearButtonMode = .whileEditing
        tf.returnKeyType = .done
        tf.delegate = self
        tf.heightAnchor.constraint(equalToConstant: 44).isActive = true
        tf.addTarget(self, action: #selector(didEditTextFields), for: .editingChanged)
    }

    private func updateHeader() {
        let name = look.templateName.isEmpty ? "360 Studio" : look.templateName
        titleLabel.text = "🎨 \(name)"
        syncHeaderBtn.setTitle(isSyncing ? "⏳ Sync…" : "☁️ Sync", for: .normal)
        syncHeaderBtn.isEnabled = !isSyncing
    }

    // MARK: - Tab Content Rendering

    private func rebuildTabContent() {
        for v in contentStack.arrangedSubviews {
            contentStack.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        switch activeTab {
        case .presets: buildPresetsTab()
        case .motion:  buildMotionTab()
        case .frameFx: buildFrameFxTab()
        case .text:    buildTextTab()
        case .music:   buildMusicTab()
        }
    }

    // MARK: Tab 1: Presets & Laptop Cloud Sync

    private func buildPresetsTab() {
        // Synced status banner
        let banner = UIView()
        banner.backgroundColor = UIColor(red: 0.12, green: 0.28, blue: 0.22, alpha: 0.55)
        banner.layer.cornerRadius = 12
        banner.layer.borderWidth = 1
        banner.layer.borderColor = UIColor(red: 0.25, green: 0.72, blue: 0.45, alpha: 0.4).cgColor

        let syncText = UILabel()
        let syncLabel = SpinCloudSync.shared.lastSyncLabel
        if isSyncing {
            syncText.text = "☁️ Checking Laptop 360 Desk templates…"
        } else if !syncLabel.isEmpty {
            syncText.text = "☁️ Cloud Sync Ready · Last: \"\(syncLabel)\""
        } else if SpinCloudSync.shared.canSyncToCloud {
            syncText.text = "☁️ Set your look on Laptop, click Sync — loads here automatically"
        } else {
            syncText.text = "📱 Offline Mode · Activate your -360 code to sync Laptop templates"
        }
        syncText.font = .systemFont(ofSize: 12, weight: .semibold)
        syncText.textColor = UIColor(white: 0.94, alpha: 1)
        syncText.numberOfLines = 2
        syncText.translatesAutoresizingMaskIntoConstraints = false
        banner.addSubview(syncText)
        NSLayoutConstraint.activate([
            syncText.topAnchor.constraint(equalTo: banner.topAnchor, constant: 9),
            syncText.bottomAnchor.constraint(equalTo: banner.bottomAnchor, constant: -9),
            syncText.leadingAnchor.constraint(equalTo: banner.leadingAnchor, constant: 12),
            syncText.trailingAnchor.constraint(equalTo: banner.trailingAnchor, constant: -12)
        ])
        contentStack.addArrangedSubview(banner)

        // Category pills (horizontal scroll)
        let catScroll = makeHorizontalChipScroll()
        let catRow = catScroll.subviews.first as! UIStackView
        for cat in SpinPresetCatalog.shared.categories {
            if cat.id == "mine" && savedPresets.isEmpty && activeCategory != "mine" { continue }
            let btn = makeChip(cat.label, selected: activeCategory == cat.id)
            btn.addAction(UIAction { [weak self] _ in
                self?.activeCategory = cat.id
                self?.rebuildTabContent()
            }, for: .touchUpInside)
            catRow.addArrangedSubview(btn)
        }
        contentStack.addArrangedSubview(catScroll)

        // Custom / Laptop Saved Presets section (shown in All or My Presets)
        if (activeCategory == "all" || activeCategory == "mine") && !savedPresets.isEmpty {
            contentStack.addArrangedSubview(makeSectionLabel("⭐ My Presets & Laptop Templates (\(savedPresets.count))"))
            let mineScroll = UIScrollView()
            mineScroll.showsHorizontalScrollIndicator = false
            let mineRow = UIStackView()
            mineRow.axis = .horizontal
            mineRow.spacing = 10
            mineRow.translatesAutoresizingMaskIntoConstraints = false
            mineScroll.addSubview(mineRow)
            NSLayoutConstraint.activate([
                mineRow.topAnchor.constraint(equalTo: mineScroll.contentLayoutGuide.topAnchor),
                mineRow.bottomAnchor.constraint(equalTo: mineScroll.contentLayoutGuide.bottomAnchor),
                mineRow.leadingAnchor.constraint(equalTo: mineScroll.contentLayoutGuide.leadingAnchor),
                mineRow.trailingAnchor.constraint(equalTo: mineScroll.contentLayoutGuide.trailingAnchor),
                mineRow.heightAnchor.constraint(equalTo: mineScroll.frameLayoutGuide.heightAnchor)
            ])
            mineScroll.heightAnchor.constraint(equalToConstant: 112).isActive = true

            for saved in savedPresets {
                let isSelected = (look.activeDesignPreset == "custom:\(saved.name)")
                mineRow.addArrangedSubview(makeSavedPresetCard(saved, selected: isSelected))
            }
            contentStack.addArrangedSubview(mineScroll)
        }

        // Built-in Designer Presets (horizontal visual gallery cards)
        if activeCategory != "mine" {
            let list = SpinPresetCatalog.shared.builtinPresets.filter { activeCategory == "all" || $0.cat == activeCategory }
            contentStack.addArrangedSubview(makeSectionLabel("✨ One-Tap Designer Looks (\(list.count))"))

            let gridScroll = UIScrollView()
            gridScroll.showsHorizontalScrollIndicator = false
            let gridRow = UIStackView()
            gridRow.axis = .horizontal
            gridRow.spacing = 10
            gridRow.translatesAutoresizingMaskIntoConstraints = false
            gridScroll.addSubview(gridRow)
            NSLayoutConstraint.activate([
                gridRow.topAnchor.constraint(equalTo: gridScroll.contentLayoutGuide.topAnchor),
                gridRow.bottomAnchor.constraint(equalTo: gridScroll.contentLayoutGuide.bottomAnchor),
                gridRow.leadingAnchor.constraint(equalTo: gridScroll.contentLayoutGuide.leadingAnchor),
                gridRow.trailingAnchor.constraint(equalTo: gridScroll.contentLayoutGuide.trailingAnchor),
                gridRow.heightAnchor.constraint(equalTo: gridScroll.frameLayoutGuide.heightAnchor)
            ])
            gridScroll.heightAnchor.constraint(equalToConstant: 196).isActive = true

            for preset in list {
                gridRow.addArrangedSubview(makeBuiltinPresetTile(preset, selected: look.activeDesignPreset == preset.id))
            }
            contentStack.addArrangedSubview(gridScroll)
        } else if savedPresets.isEmpty {
            let empty = UILabel()
            empty.text = "No saved presets yet.\nDesign a look on your Laptop and tap Sync, or tap 💾 Save above."
            empty.font = .systemFont(ofSize: 13, weight: .medium)
            empty.textColor = UIColor(white: 0.72, alpha: 1)
            empty.numberOfLines = 0
            empty.textAlignment = .center
            contentStack.addArrangedSubview(empty)
        }
    }

    private func makeSavedPresetCard(_ saved: SpinSavedPreset, selected: Bool) -> UIView {
        let card = UIView()
        card.backgroundColor = selected ? accentRed.withAlphaComponent(0.32) : cardBg
        card.layer.cornerRadius = 12
        card.layer.borderWidth = selected ? 2 : 1
        card.layer.borderColor = selected ? accentGold.cgColor : UIColor(white: 1, alpha: 0.14).cgColor
        card.translatesAutoresizingMaskIntoConstraints = false
        card.widthAnchor.constraint(equalToConstant: 158).isActive = true

        let tapBtn = UIButton(type: .system)
        tapBtn.translatesAutoresizingMaskIntoConstraints = false
        tapBtn.addAction(UIAction { [weak self] _ in
            guard let self = self else { return }
            var next = saved.look
            next.activeDesignPreset = "custom:\(saved.name)"
            next.templateName = saved.name
            self.commitLook(next)
        }, for: .touchUpInside)

        let title = UILabel()
        title.text = "⭐ \(saved.name)"
        title.font = .systemFont(ofSize: 13, weight: .bold)
        title.textColor = .white
        title.numberOfLines = 2

        let sub = UILabel()
        let mLbl = SpinPresetCatalog.shared.motionShortLabel(for: saved.look.preset)
        let fxLbl = SpinPresetCatalog.shared.fxName(for: saved.look.fx)
        sub.text = "\(mLbl) · \(fxLbl)"
        sub.font = .systemFont(ofSize: 11, weight: .medium)
        sub.textColor = UIColor(white: 0.78, alpha: 1)
        sub.numberOfLines = 2

        let delBtn = UIButton(type: .system)
        delBtn.setTitle("🗑️", for: .normal)
        delBtn.titleLabel?.font = .systemFont(ofSize: 13)
        delBtn.translatesAutoresizingMaskIntoConstraints = false
        delBtn.addAction(UIAction { [weak self] _ in
            self?.onDeleteSavedPreset?(saved)
        }, for: .touchUpInside)

        let vStack = UIStackView(arrangedSubviews: [title, sub])
        vStack.axis = .vertical
        vStack.spacing = 4
        vStack.isUserInteractionEnabled = false
        vStack.translatesAutoresizingMaskIntoConstraints = false

        card.addSubview(tapBtn)
        card.addSubview(vStack)
        card.addSubview(delBtn)
        NSLayoutConstraint.activate([
            tapBtn.topAnchor.constraint(equalTo: card.topAnchor),
            tapBtn.bottomAnchor.constraint(equalTo: card.bottomAnchor),
            tapBtn.leadingAnchor.constraint(equalTo: card.leadingAnchor),
            tapBtn.trailingAnchor.constraint(equalTo: card.trailingAnchor),
            vStack.topAnchor.constraint(equalTo: card.topAnchor, constant: 10),
            vStack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
            vStack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -28),
            delBtn.topAnchor.constraint(equalTo: card.topAnchor, constant: 4),
            delBtn.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -4),
            delBtn.widthAnchor.constraint(equalToConstant: 28),
            delBtn.heightAnchor.constraint(equalToConstant: 28)
        ])
        return card
    }

    private func makeBuiltinPresetTile(_ preset: SpinBuiltinPreset, selected: Bool) -> UIView {
        let btn = UIButton(type: .custom)
        btn.backgroundColor = selected ? accentRed.withAlphaComponent(0.28) : cardBg
        btn.layer.cornerRadius = 13
        btn.layer.borderWidth = selected ? 2 : 1
        btn.layer.borderColor = selected ? accentGold.cgColor : UIColor(white: 1, alpha: 0.14).cgColor
        btn.clipsToBounds = true
        btn.translatesAutoresizingMaskIntoConstraints = false
        btn.widthAnchor.constraint(equalToConstant: 112).isActive = true

        let imgView = UIImageView()
        imgView.contentMode = .scaleAspectFill
        imgView.clipsToBounds = true
        imgView.layer.cornerRadius = 9
        imgView.backgroundColor = UIColor(spinHex: preset.sw.first ?? "#262329")
        imgView.isUserInteractionEnabled = false
        imgView.translatesAutoresizingMaskIntoConstraints = false

        if let cached = tileCache[preset.id] {
            imgView.image = cached
        } else {
            let sample = look.text1.isEmpty ? "Name" : look.text1
            DispatchQueue.global(qos: .userInitiated).async { [weak self, weak imgView] in
                let rendered = SpinFrameRenderer.renderPresetTile(size: CGSize(width: 96, height: 128), preset: preset, sampleTitle: sample)
                DispatchQueue.main.async {
                    self?.tileCache[preset.id] = rendered
                    imgView?.image = rendered
                }
            }
        }

        let nameLbl = UILabel()
        nameLbl.text = preset.cleanTitle
        nameLbl.font = .systemFont(ofSize: 11.5, weight: .bold)
        nameLbl.textColor = .white
        nameLbl.numberOfLines = 1
        nameLbl.lineBreakMode = .byTruncatingTail
        nameLbl.isUserInteractionEnabled = false

        let metaLbl = UILabel()
        metaLbl.text = "\(SpinPresetCatalog.shared.motionShortLabel(for: preset.style)) · \(SpinPresetCatalog.shared.fxName(for: preset.fx))"
        metaLbl.font = .systemFont(ofSize: 10, weight: .medium)
        metaLbl.textColor = UIColor(white: 0.72, alpha: 1)
        metaLbl.numberOfLines = 1
        metaLbl.lineBreakMode = .byTruncatingTail
        metaLbl.isUserInteractionEnabled = false

        let stack = UIStackView(arrangedSubviews: [imgView, nameLbl, metaLbl])
        stack.axis = .vertical
        stack.spacing = 4
        stack.isUserInteractionEnabled = false
        stack.translatesAutoresizingMaskIntoConstraints = false
        btn.addSubview(stack)

        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: btn.topAnchor, constant: 6),
            stack.bottomAnchor.constraint(equalTo: btn.bottomAnchor, constant: -6),
            stack.leadingAnchor.constraint(equalTo: btn.leadingAnchor, constant: 6),
            stack.trailingAnchor.constraint(equalTo: btn.trailingAnchor, constant: -6),
            imgView.heightAnchor.constraint(equalToConstant: 136)
        ])

        if selected {
            let tick = UILabel()
            tick.text = "✓"
            tick.font = .systemFont(ofSize: 12, weight: .black)
            tick.textColor = .black
            tick.backgroundColor = accentGold
            tick.textAlignment = .center
            tick.layer.cornerRadius = 10
            tick.clipsToBounds = true
            tick.translatesAutoresizingMaskIntoConstraints = false
            btn.addSubview(tick)
            NSLayoutConstraint.activate([
                tick.topAnchor.constraint(equalTo: btn.topAnchor, constant: 10),
                tick.trailingAnchor.constraint(equalTo: btn.trailingAnchor, constant: -10),
                tick.widthAnchor.constraint(equalToConstant: 20),
                tick.heightAnchor.constraint(equalToConstant: 20)
            ])
        }

        btn.addAction(UIAction { [weak self] _ in
            guard let self = self else { return }
            let next = preset.applied(onto: self.look)
            self.commitLook(next)
        }, for: .touchUpInside)
        return btn
    }

    // MARK: Tab 2: Motion (All 8 Modes + Zoom/Flash + Format + Quality)

    private func buildMotionTab() {
        contentStack.addArrangedSubview(makeSectionLabel("🎬 Motion Speed Preset"))

        let motions = SpinPresetCatalog.shared.motions
        var row: UIStackView? = nil
        for (idx, m) in motions.enumerated() {
            if idx % 2 == 0 {
                let r = UIStackView()
                r.axis = .horizontal
                r.spacing = 8
                r.distribution = .fillEqually
                contentStack.addArrangedSubview(r)
                row = r
            }
            let selected = (SpinStudioLook.normalizeMotionId(look.preset) == m.id)
            let btn = makeLargeOptionButton("\(m.icon) \(m.shortLabel)", subtitle: m.id == "fsf" ? "2× · 0.5× · 2×" : (m.id == "fastslow" ? "2× → 0.5×" : (m.id == "roller" ? "Multi + Rev" : nil)), selected: selected)
            btn.addAction(UIAction { [weak self] _ in
                guard let self = self else { return }
                var next = self.look
                next.applyMotionPreset(m.id)
                self.commitLook(next)
            }, for: .touchUpInside)
            row?.addArrangedSubview(btn)
        }

        // Final Video Length (Reels 15–25s · Extended 30–45s)
        contentStack.addArrangedSubview(makeSectionLabel("⏱️ Final Video Length, without intro & outro (Reels: 15–25s · Extended: 30–45s)"))
        let durScroll = makeHorizontalChipScroll()
        let durRow = durScroll.subviews.first as! UIStackView
        let durs: [(Int, String)] = [(0, "Auto"), (15, "15s"), (20, "20s ★"), (25, "25s"), (30, "30s"), (45, "45s")]
        let currentLen = look.targetDuration > 0 && fixedTimeSec > 0 ? fixedTimeSec : look.targetDuration
        for (sec, lbl) in durs {
            let chip = makeChip(lbl, selected: currentLen == sec)
            chip.addAction(UIAction { [weak self] _ in
                guard let self = self else { return }
                if self.fixedTimeSec > 0 && sec > 0 { self.fixedTimeSec = sec }
                self.onLengthPicked?(sec)
                var next = self.look
                next.targetDuration = sec
                self.commitLook(next)
            }, for: .touchUpInside)
            durRow.addArrangedSubview(chip)
        }
        contentStack.addArrangedSubview(durScroll)
        if look.targetDuration > 0 && fixedTimeSec > 0 {
            let btnNote = UILabel()
            btnNote.text = "The \(fixedTimeSec)s time button is on: recording and video are \(fixedTimeSec) s. A length chosen here changes that button too."
            btnNote.font = .systemFont(ofSize: 11, weight: .medium)
            btnNote.textColor = UIColor(red: 0.55, green: 0.89, blue: 0.66, alpha: 1)
            btnNote.numberOfLines = 0
            contentStack.addArrangedSubview(btnNote)
        }
        if look.targetDuration >= 30 {
            let note = UILabel()
            note.text = "⚡ Auto-optimised at 720p HD (background priority) so 30–45s exports stay cool, lag-free & quick over Wi-Fi."
            note.font = .systemFont(ofSize: 11, weight: .medium)
            note.textColor = UIColor(red: 0.55, green: 0.89, blue: 0.66, alpha: 1)
            note.numberOfLines = 0
            contentStack.addArrangedSubview(note)
        }

        // Dynamic Zoom & Beat Flash toggles
        let zRow = makeSwitchRow("🔍 Dynamic Zoom (smooth slow-mo punch-in)", isOn: look.zoom) { [weak self] on in
            guard let self = self else { return }
            var next = self.look; next.zoom = on; self.commitLook(next)
        }
        let fRow = makeSwitchRow("⚡ Beat Flash (optical flash at speed drop)", isOn: look.flash) { [weak self] on in
            guard let self = self else { return }
            var next = self.look; next.flash = on; self.commitLook(next)
        }
        contentStack.addArrangedSubview(zRow)
        contentStack.addArrangedSubview(fRow)

        // Format 9:16 | 1:1 | 16:9
        contentStack.addArrangedSubview(makeSectionLabel("📐 Output Format & Export Speed"))
        let aspSeg = makeStyledSegment(["📱 9:16", "⬜ 1:1", "🖥️ 16:9"], selectedIdx: look.orient == "square" ? 1 : (look.orient == "landscape" ? 2 : 0)) { [weak self] idx in
            guard let self = self else { return }
            var next = self.look
            next.orient = idx == 1 ? "square" : (idx == 2 ? "landscape" : "portrait")
            self.commitLook(next)
        }
        contentStack.addArrangedSubview(aspSeg)

        let qIdx = look.quality == 540 ? 2 : (look.quality == 720 ? 1 : 0)
        let qualSeg = makeStyledSegment(["1080p HD", "720p Fast", "540p Light"], selectedIdx: qIdx) { [weak self] idx in
            guard let self = self else { return }
            var next = self.look
            next.quality = idx == 2 ? 540 : (idx == 1 ? 720 : 1080)
            self.commitLook(next)
        }
        contentStack.addArrangedSubview(qualSeg)
    }

    // MARK: Tab 3: Frame, Animated Effects & Color Grade

    private func buildFrameFxTab() {
        contentStack.addArrangedSubview(makeSectionLabel("🖼️ Designer Frame & Custom PNG"))
        let frameScroll = makeHorizontalChipScroll()
        let frameRow = frameScroll.subviews.first as! UIStackView
        for f in SpinPresetCatalog.shared.frames {
            let sel = (look.overlay ? look.frameStyle : "none") == f.id
            let chip = makeChip(f.label, selected: sel)
            chip.addAction(UIAction { [weak self] _ in
                guard let self = self else { return }
                var next = self.look
                next.frameStyle = f.id
                next.overlay = (f.id != "none")
                self.commitLook(next)
            }, for: .touchUpInside)
            frameRow.addArrangedSubview(chip)
        }
        contentStack.addArrangedSubview(frameScroll)

        // Contextual Classic Band controls
        if look.overlay && look.frameStyle == "classic_box" {
            let box = UIStackView()
            box.axis = .vertical
            box.spacing = 8
            box.isLayoutMarginsRelativeArrangement = true
            box.layoutMargins = UIEdgeInsets(top: 10, left: 10, bottom: 10, right: 10)
            box.backgroundColor = cardBg
            box.layer.cornerRadius = 11

            box.addArrangedSubview(makeSwatchRow(title: "Border", activeHex: look.classicBorderColor) { [weak self] hex in
                guard let self = self else { return }
                var next = self.look; next.classicBorderColor = hex; self.commitLook(next)
            })
            box.addArrangedSubview(makeSwitchRow("Bottom Label Band", isOn: look.classicBandOn) { [weak self] on in
                guard let self = self else { return }
                var next = self.look; next.classicBandOn = on; self.commitLook(next)
            })
            if look.classicBandOn {
                box.addArrangedSubview(makeSwatchRow(title: "Band", activeHex: look.classicBandColor, extraHexes: ["#1C1A1E", "#5A2A3C", "#0E2444", "#14452F", "#2B1B4A"]) { [weak self] hex in
                    guard let self = self else { return }
                    var next = self.look; next.classicBandColor = hex; self.commitLook(next)
                })
            }
            contentStack.addArrangedSubview(box)
        }

        // Contextual Custom PNG buttons
        if look.overlay && look.frameStyle == "custom" {
            let row = UIStackView()
            row.axis = .horizontal
            row.spacing = 8
            row.distribution = .fillEqually
            let pBtn = makeMiniBtn("Photos PNG") { [weak self] in self?.onPickOverlayPhotos?() }
            let fBtn = makeMiniBtn("Files PNG") { [weak self] in self?.onPickOverlayFiles?() }
            let cBtn = makeMiniBtn("Clear") { [weak self] in self?.onClearOverlay?() }
            [pBtn, fBtn, cBtn].forEach { row.addArrangedSubview($0) }
            contentStack.addArrangedSubview(row)
        }

        // Animated Effects (40 total)
        contentStack.addArrangedSubview(makeSectionLabel("✨ Animated Effect (40 Built-in)"))
        let fxTopRow = UIStackView()
        fxTopRow.axis = .horizontal
        fxTopRow.spacing = 8

        let fxPickerBtn = UIButton(type: .system)
        let curFxName = SpinPresetCatalog.shared.fxName(for: look.fx)
        fxPickerBtn.setTitle("✨ \(curFxName) ▾", for: .normal)
        fxPickerBtn.setTitleColor(.white, for: .normal)
        fxPickerBtn.titleLabel?.font = .systemFont(ofSize: 13.5, weight: .bold)
        fxPickerBtn.backgroundColor = UIColor(white: 1, alpha: 0.13)
        fxPickerBtn.layer.cornerRadius = 10
        fxPickerBtn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
        fxPickerBtn.contentHorizontalAlignment = .left
        fxPickerBtn.showsMenuAsPrimaryAction = true
        fxPickerBtn.menu = buildFxMenu()

        let shuffleBtn = makeMiniBtn("🎲 Shuffle") { [weak self] in
            guard let self = self else { return }
            let all = SpinPresetCatalog.shared.fxList
            guard !all.isEmpty else { return }
            let pool = all.filter { $0.id != self.look.fx }
            if let pick = (pool.isEmpty ? all : pool).randomElement() {
                var next = self.look
                next.fx = pick.id
                if next.fxOpacity <= 0 { next.fxOpacity = 85 }
                self.commitLook(next)
            }
        }
        shuffleBtn.widthAnchor.constraint(equalToConstant: 96).isActive = true
        fxTopRow.addArrangedSubview(fxPickerBtn)
        fxTopRow.addArrangedSubview(shuffleBtn)
        contentStack.addArrangedSubview(fxTopRow)

        // Intensity: Off | Subtle | Normal | Bold (matches Laptop Quick Customise!)
        let intensityRow = UIStackView()
        intensityRow.axis = .horizontal
        intensityRow.spacing = 6
        intensityRow.distribution = .fillEqually
        let levels: [(String, Int)] = [("Off", 0), ("Subtle", 45), ("Normal", 85), ("Bold", 100)]
        for (lbl, op) in levels {
            let isSel: Bool
            if op == 0 { isSel = (look.fx == "none" || look.fxOpacity == 0) }
            else if op == 45 { isSel = (look.fx != "none" && look.fxOpacity > 0 && look.fxOpacity <= 60) }
            else if op == 85 { isSel = (look.fx != "none" && look.fxOpacity > 60 && look.fxOpacity < 95) }
            else { isSel = (look.fx != "none" && look.fxOpacity >= 95) }
            let c = makeChip(lbl, selected: isSel)
            c.addAction(UIAction { [weak self] _ in
                guard let self = self else { return }
                var next = self.look
                if op == 0 {
                    next.fx = "none"
                    next.fxOpacity = 0
                } else {
                    if next.fx == "none" { next.fx = "gold_dust" }
                    next.fxOpacity = op
                }
                self.commitLook(next)
            }, for: .touchUpInside)
            intensityRow.addArrangedSubview(c)
        }
        contentStack.addArrangedSubview(intensityRow)

        // Trajectory chips when particle FX is selected
        if SpinFxEngine.isParticleFx(look.fx) && look.fxOpacity > 0 {
            let movScroll = makeHorizontalChipScroll()
            let movRow = movScroll.subviews.first as! UIStackView
            let moves: [(String, String)] = [
                ("vortex", "🌀 Vortex"), ("fall", "⬇️ Fall"), ("rise", "⬆️ Rise"),
                ("burst", "💥 Burst"), ("beat_pulse", "🎵 Pulse"), ("drift", "💨 Drift")
            ]
            for (mid, mlbl) in moves {
                let chip = makeChip(mlbl, selected: look.fxMovement == mid)
                chip.addAction(UIAction { [weak self] _ in
                    guard let self = self else { return }
                    var next = self.look; next.fxMovement = mid; self.commitLook(next)
                }, for: .touchUpInside)
                movRow.addArrangedSubview(chip)
            }
            contentStack.addArrangedSubview(movScroll)
        }

        // Color Grades (all 6)
        contentStack.addArrangedSubview(makeSectionLabel("🎨 Color Grade"))
        let lutScroll = makeHorizontalChipScroll()
        let lutRow = lutScroll.subviews.first as! UIStackView
        for g in SpinPresetCatalog.shared.colorGrades {
            let chip = makeChip(g.label, selected: SpinStudioLook.normalizeLutId(look.lut) == g.id)
            chip.addAction(UIAction { [weak self] _ in
                guard let self = self else { return }
                var next = self.look; next.lut = g.id; self.commitLook(next)
            }, for: .touchUpInside)
            lutRow.addArrangedSubview(chip)
        }
        contentStack.addArrangedSubview(lutScroll)
    }

    private func buildFxMenu() -> UIMenu {
        var elements: [UIMenuElement] = [
            UIAction(title: "None (No Effect)", state: look.fx == "none" ? .on : .off) { [weak self] _ in
                guard let self = self else { return }
                var next = self.look; next.fx = "none"; self.commitLook(next)
            }
        ]
        var catsOrder: [String] = []
        var grouped: [String: [SpinFxItem]] = [:]
        for item in SpinPresetCatalog.shared.fxList {
            if grouped[item.category] == nil { catsOrder.append(item.category) }
            grouped[item.category, default: []].append(item)
        }
        for cat in catsOrder {
            let items = grouped[cat] ?? []
            let actions = items.map { fx in
                UIAction(title: fx.name, state: look.fx == fx.id ? .on : .off) { [weak self] _ in
                    guard let self = self else { return }
                    var next = self.look
                    next.fx = fx.id
                    if next.fxOpacity <= 0 { next.fxOpacity = 85 }
                    self.commitLook(next)
                }
            }
            elements.append(UIMenu(title: cat, children: actions))
        }
        return UIMenu(title: "Choose Animated Effect", children: elements)
    }

    // MARK: Tab 4: Styled Text (Fonts, Accent Colors, Top/Mid/Bot, A-/A+, Fade)

    private func buildTextTab() {
        contentStack.addArrangedSubview(makeSwitchRow("Show Event Text on Video", isOn: look.textOn) { [weak self] on in
            guard let self = self else { return }
            var next = self.look; next.textOn = on; self.commitLook(next)
        })
        contentStack.addArrangedSubview(titleField)
        contentStack.addArrangedSubview(subField)

        // Line selector for font / color / size
        let lineSeg = makeStyledSegment(["Style Title (Line 1)", "Style Subtitle (Line 2)"], selectedIdx: editingTextLine == 2 ? 1 : 0) { [weak self] idx in
            self?.editingTextLine = idx == 1 ? 2 : 1
            self?.rebuildTabContent()
        }
        contentStack.addArrangedSubview(lineSeg)

        // Accent color swatches + custom color picker
        let activeHex = editingTextLine == 2 ? look.text2Color : look.text1Color
        contentStack.addArrangedSubview(makeSwatchRow(title: "Color", activeHex: activeHex) { [weak self] hex in
            guard let self = self else { return }
            var next = self.look
            if self.editingTextLine == 2 { next.text2Color = hex } else { next.text1Color = hex }
            self.commitLook(next)
        })

        // 8 Font chips rendered in their own bundled font!
        contentStack.addArrangedSubview(makeSectionLabel("🔤 Font Style"))
        let fontScroll = makeHorizontalChipScroll()
        let fontRow = fontScroll.subviews.first as! UIStackView
        let activeFont = editingTextLine == 2 ? look.text2Font : look.text1Font
        for f in SpinPresetCatalog.shared.fonts {
            let chip = makeChip(f.label, selected: activeFont == f.key)
            chip.titleLabel?.font = SpinPresetCatalog.shared.font(forKey: f.key, size: 15)
            chip.addAction(UIAction { [weak self] _ in
                guard let self = self else { return }
                var next = self.look
                if self.editingTextLine == 2 { next.text2Font = f.key } else { next.text1Font = f.key }
                self.commitLook(next)
            }, for: .touchUpInside)
            fontRow.addArrangedSubview(chip)
        }
        contentStack.addArrangedSubview(fontScroll)

        // Position (Top / Middle / Bottom) + Size (A- / A+)
        contentStack.addArrangedSubview(makeSectionLabel("📍 Position & Size"))
        let posRow = UIStackView()
        posRow.axis = .horizontal
        posRow.spacing = 6
        let curPlace = look.currentTextPlacement
        for (pid, plbl) in [("top", "⬆ Top"), ("middle", "↕ Mid"), ("bottom", "⬇ Bot")] {
            let c = makeChip(plbl, selected: curPlace == pid)
            c.addAction(UIAction { [weak self] _ in
                guard let self = self else { return }
                var next = self.look
                next.applyQuickTextPlacement(pid)
                self.commitLook(next)
            }, for: .touchUpInside)
            posRow.addArrangedSubview(c)
        }
        let minusBtn = makeChip("A−", selected: false)
        minusBtn.addAction(UIAction { [weak self] _ in
            guard let self = self else { return }
            var next = self.look
            if self.editingTextLine == 2 { next.text2Size = max(14, next.text2Size - 4) }
            else { next.text1Size = max(20, next.text1Size - 5) }
            self.commitLook(next)
        }, for: .touchUpInside)
        let plusBtn = makeChip("A+", selected: false)
        plusBtn.addAction(UIAction { [weak self] _ in
            guard let self = self else { return }
            var next = self.look
            if self.editingTextLine == 2 { next.text2Size = min(90, next.text2Size + 4) }
            else { next.text1Size = min(110, next.text1Size + 5) }
            self.commitLook(next)
        }, for: .touchUpInside)
        posRow.addArrangedSubview(minusBtn)
        posRow.addArrangedSubview(plusBtn)
        posRow.distribution = .fillEqually
        contentStack.addArrangedSubview(posRow)

        let timSeg = makeStyledSegment(["Text Always On", "Smooth Fade In/Out"], selectedIdx: look.textTiming == "fade" ? 1 : 0) { [weak self] idx in
            guard let self = self else { return }
            var next = self.look; next.textTiming = idx == 1 ? "fade" : "always"; self.commitLook(next)
        }
        contentStack.addArrangedSubview(timSeg)
    }

    // MARK: Tab 5: Music & Audio

    private func buildMusicTab() {
        contentStack.addArrangedSubview(makeSectionLabel("🎵 Audio Mode"))
        let aIdx = look.audio == "original" ? 1 : (look.audio == "none" ? 2 : 0)
        let audSeg = makeStyledSegment(["🎵 Music", "🎤 Original", "🔇 Mute"], selectedIdx: aIdx) { [weak self] idx in
            guard let self = self else { return }
            var next = self.look
            next.audio = idx == 1 ? "original" : (idx == 2 ? "none" : "music")
            self.commitLook(next)
        }
        contentStack.addArrangedSubview(audSeg)

        let trackCard = UIView()
        trackCard.backgroundColor = cardBg
        trackCard.layer.cornerRadius = 12
        let trackLbl = UILabel()
        if let u = activeMusicURL {
            let shown = look.musicName.isEmpty ? u.lastPathComponent : look.musicName
            trackLbl.text = "🎵 Active Track: \(shown)"
        } else {
            trackLbl.text = "No music track loaded (pick a song or sync one from Laptop)"
        }
        trackLbl.font = .systemFont(ofSize: 13, weight: .semibold)
        trackLbl.textColor = .white
        trackLbl.numberOfLines = 2
        trackLbl.translatesAutoresizingMaskIntoConstraints = false
        trackCard.addSubview(trackLbl)
        NSLayoutConstraint.activate([
            trackLbl.topAnchor.constraint(equalTo: trackCard.topAnchor, constant: 12),
            trackLbl.bottomAnchor.constraint(equalTo: trackCard.bottomAnchor, constant: -12),
            trackLbl.leadingAnchor.constraint(equalTo: trackCard.leadingAnchor, constant: 12),
            trackLbl.trailingAnchor.constraint(equalTo: trackCard.trailingAnchor, constant: -12)
        ])
        contentStack.addArrangedSubview(trackCard)

        let btnRow = UIStackView()
        btnRow.axis = .horizontal
        btnRow.spacing = 8
        btnRow.distribution = .fillEqually
        if let u = activeMusicURL {
            let isPlaying = audioPlayer?.isPlaying == true
            let playBtn = makeMiniBtn(isPlaying ? "⏹ Stop" : "▶ Preview") { [weak self] in
                guard let self = self else { return }
                if self.audioPlayer?.isPlaying == true {
                    self.stopPreviewAudio()
                } else {
                    // Use .playAndRecord + .mixWithOthers so previewing music never interrupts the live AVCaptureSession!
                    try? AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .mixWithOthers])
                    try? AVAudioSession.sharedInstance().setActive(true)
                    self.audioPlayer = try? AVAudioPlayer(contentsOf: u)
                    self.audioPlayer?.volume = Float(self.look.volume) / 100.0
                    self.audioPlayer?.play()
                }
                self.rebuildTabContent()
            }
            btnRow.addArrangedSubview(playBtn)
        }
        btnRow.addArrangedSubview(makeMiniBtn("Choose Music") { [weak self] in self?.onPickMusic?() })
        btnRow.addArrangedSubview(makeMiniBtn("Clear") { [weak self] in
            self?.stopPreviewAudio()
            self?.onClearMusic?()
        })
        contentStack.addArrangedSubview(btnRow)

        contentStack.addArrangedSubview(makeSectionLabel("🎬 Intro & Outro"))
        contentStack.addArrangedSubview(makeEndClipCard(.intro))
        contentStack.addArrangedSubview(makeEndClipCard(.outro))
        let hint = UILabel()
        hint.text = "Short videos before and after every spin, 2 to 5 seconds each. Best size: 1080 × 1920 for tall videos. Saved on this device and used with every look."
        hint.font = .systemFont(ofSize: 11.5, weight: .medium)
        hint.textColor = UIColor(white: 0.72, alpha: 1)
        hint.numberOfLines = 0
        contentStack.addArrangedSubview(hint)
    }

    private func makeEndClipCard(_ slot: EndClipSlot) -> UIView {
        let clip = endClips[slot]
        let busy = endClipPreparing == slot

        let thumb = UIImageView(image: clip?.thumb)
        thumb.contentMode = .scaleAspectFill
        thumb.clipsToBounds = true
        thumb.backgroundColor = UIColor(white: 1, alpha: 0.10)
        thumb.layer.cornerRadius = 7
        thumb.translatesAutoresizingMaskIntoConstraints = false
        thumb.widthAnchor.constraint(equalToConstant: 34).isActive = true
        thumb.heightAnchor.constraint(equalToConstant: 48).isActive = true

        let lbl = UILabel()
        if busy {
            lbl.text = "\(slot.title): getting it ready…"
        } else if let c = clip {
            lbl.text = "\(slot.title): on (\(String(format: "%.1f", c.seconds)) s)"
        } else {
            lbl.text = "\(slot.title): none"
        }
        lbl.font = .systemFont(ofSize: 13, weight: .semibold)
        lbl.textColor = .white
        lbl.numberOfLines = 2
        let info = UIStackView(arrangedSubviews: [thumb, lbl])
        info.axis = .horizontal
        info.alignment = .center
        info.spacing = 10

        let btns = UIStackView()
        btns.axis = .horizontal
        btns.spacing = 8
        btns.distribution = .fillEqually
        btns.addArrangedSubview(makeMiniBtn("Photos") { [weak self] in self?.onPickEndClip?(slot, false) })
        btns.addArrangedSubview(makeMiniBtn("Files") { [weak self] in self?.onPickEndClip?(slot, true) })
        if clip != nil {
            btns.addArrangedSubview(makeMiniBtn("Remove") { [weak self] in self?.onClearEndClip?(slot) })
        }
        btns.isUserInteractionEnabled = endClipPreparing == nil
        btns.alpha = endClipPreparing == nil ? 1 : 0.45

        let card = UIStackView(arrangedSubviews: [info, btns])
        card.axis = .vertical
        card.spacing = 8
        card.isLayoutMarginsRelativeArrangement = true
        card.layoutMargins = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
        card.backgroundColor = cardBg
        card.layer.cornerRadius = 12
        return card
    }

    // MARK: - Actions & UI Factories

    private func commitLook(_ next: SpinStudioLook) {
        look = next
        updateHeader()
        onLookChanged?(next)
        rebuildTabContent()
    }

    @objc private func didEditTextFields() {
        look.text1 = titleField.text ?? ""
        look.text2 = subField.text ?? ""
        if (!look.text1.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            !look.text2.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) && !look.textOn {
            look.textOn = true
        }
        textDebounceItem?.cancel()
        let snap = look
        let item = DispatchWorkItem { [weak self] in
            self?.onLookChanged?(snap)
        }
        textDebounceItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.14, execute: item)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return true
    }

    @objc private func didChangeTab() {
        endEditing(true)
        stopPreviewAudio()
        activeTab = StudioTab(rawValue: tabSeg.selectedSegmentIndex) ?? .presets
        contentScroll.setContentOffset(.zero, animated: false)
        rebuildTabContent()
    }

    @objc private func didTapToggleExpand() {
        guard !isWideDrawerLayout else { return }
        isExpanded.toggle()
        portraitHeightConstraint.isActive = false
        portraitHeightConstraint = sheetCard.heightAnchor.constraint(equalTo: heightAnchor, multiplier: isExpanded ? 0.80 : 0.55)
        portraitConstraints[3] = portraitHeightConstraint
        portraitHeightConstraint.isActive = true
        UIView.animate(withDuration: 0.22) {
            self.layoutIfNeeded()
            self.onSheetLayoutChanged?()
        }
    }

    @objc private func didTapCleanPreview() {
        endEditing(true)
        onToggleCleanPreview?()
    }

    @objc private func didTapSync() { onSyncNow?() }
    @objc private func didTapSavePreset() { onSavePresetRequested?() }
    @objc private func didTapClose() {
        endEditing(true)
        stopPreviewAudio()
        onDismiss?()
    }

    private func makeSectionLabel(_ text: String) -> UILabel {
        let l = UILabel()
        l.text = text
        l.font = .systemFont(ofSize: 12, weight: .bold)
        l.textColor = UIColor(white: 0.72, alpha: 1)
        return l
    }

    private func makeHorizontalChipScroll() -> UIScrollView {
        let s = UIScrollView()
        s.showsHorizontalScrollIndicator = false
        let row = UIStackView()
        row.axis = .horizontal
        row.spacing = 7
        row.translatesAutoresizingMaskIntoConstraints = false
        s.addSubview(row)
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: s.contentLayoutGuide.topAnchor),
            row.bottomAnchor.constraint(equalTo: s.contentLayoutGuide.bottomAnchor),
            row.leadingAnchor.constraint(equalTo: s.contentLayoutGuide.leadingAnchor),
            row.trailingAnchor.constraint(equalTo: s.contentLayoutGuide.trailingAnchor),
            row.heightAnchor.constraint(equalTo: s.frameLayoutGuide.heightAnchor)
        ])
        s.heightAnchor.constraint(equalToConstant: 40).isActive = true
        return s
    }

    private func makeChip(_ title: String, selected: Bool) -> UIButton {
        let b = UIButton(type: .system)
        b.setTitle(title, for: .normal)
        b.setTitleColor(.white, for: .normal)
        b.titleLabel?.font = .systemFont(ofSize: 12.5, weight: selected ? .bold : .semibold)
        b.backgroundColor = selected ? accentRed : UIColor(white: 1, alpha: 0.11)
        b.layer.cornerRadius = 11
        b.layer.borderWidth = selected ? 1.5 : 1
        b.layer.borderColor = selected ? accentGold.cgColor : UIColor(white: 1, alpha: 0.14).cgColor
        b.contentEdgeInsets = UIEdgeInsets(top: 8, left: 12, bottom: 8, right: 12)
        b.heightAnchor.constraint(greaterThanOrEqualToConstant: 38).isActive = true
        return b
    }

    private func makeLargeOptionButton(_ title: String, subtitle: String?, selected: Bool) -> UIButton {
        let b = UIButton(type: .system)
        let full = subtitle != nil ? "\(title)\n\(subtitle!)" : title
        b.setTitle(full, for: .normal)
        b.setTitleColor(.white, for: .normal)
        b.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
        b.titleLabel?.numberOfLines = 2
        b.titleLabel?.textAlignment = .center
        b.backgroundColor = selected ? accentRed : UIColor(white: 1, alpha: 0.10)
        b.layer.cornerRadius = 12
        b.layer.borderWidth = selected ? 1.8 : 1
        b.layer.borderColor = selected ? accentGold.cgColor : UIColor(white: 1, alpha: 0.14).cgColor
        b.contentEdgeInsets = UIEdgeInsets(top: 10, left: 8, bottom: 10, right: 8)
        b.heightAnchor.constraint(greaterThanOrEqualToConstant: 48).isActive = true
        return b
    }

    private func makeMiniBtn(_ title: String, handler: @escaping () -> Void) -> UIButton {
        let b = UIButton(type: .system)
        b.setTitle(title, for: .normal)
        b.setTitleColor(.white, for: .normal)
        b.titleLabel?.font = .systemFont(ofSize: 12.5, weight: .bold)
        b.backgroundColor = UIColor(white: 1, alpha: 0.14)
        b.layer.cornerRadius = 10
        b.contentEdgeInsets = UIEdgeInsets(top: 10, left: 10, bottom: 10, right: 10)
        b.heightAnchor.constraint(greaterThanOrEqualToConstant: 42).isActive = true
        b.addAction(UIAction { _ in handler() }, for: .touchUpInside)
        return b
    }

    private func makeSwitchRow(_ title: String, isOn: Bool, onChange: @escaping (Bool) -> Void) -> UIView {
        let lbl = UILabel()
        lbl.text = title
        lbl.font = .systemFont(ofSize: 13, weight: .semibold)
        lbl.textColor = .white
        lbl.numberOfLines = 2
        let sw = UISwitch()
        sw.isOn = isOn
        sw.onTintColor = accentRed
        sw.addAction(UIAction { _ in onChange(sw.isOn) }, for: .valueChanged)
        let row = UIStackView(arrangedSubviews: [lbl, sw])
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 8
        return row
    }

    private func makeStyledSegment(_ items: [String], selectedIdx: Int, onChange: @escaping (Int) -> Void) -> UISegmentedControl {
        let seg = UISegmentedControl(items: items)
        seg.selectedSegmentIndex = max(0, min(items.count - 1, selectedIdx))
        seg.selectedSegmentTintColor = accentRed
        seg.backgroundColor = UIColor(white: 1, alpha: 0.10)
        seg.setTitleTextAttributes([.foregroundColor: UIColor.white, .font: UIFont.systemFont(ofSize: 12, weight: .bold)], for: .selected)
        seg.setTitleTextAttributes([.foregroundColor: UIColor(white: 0.84, alpha: 1), .font: UIFont.systemFont(ofSize: 12, weight: .semibold)], for: .normal)
        seg.heightAnchor.constraint(equalToConstant: 38).isActive = true
        seg.addAction(UIAction { _ in onChange(seg.selectedSegmentIndex) }, for: .valueChanged)
        return seg
    }

    private func makeSwatchRow(title: String, activeHex: String, extraHexes: [String] = [], onPick: @escaping (String) -> Void) -> UIView {
        let scroll = UIScrollView()
        scroll.showsHorizontalScrollIndicator = false
        let row = UIStackView()
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 8
        row.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(row)
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            row.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            row.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            row.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            row.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor)
        ])
        scroll.heightAnchor.constraint(equalToConstant: 40).isActive = true

        let lbl = UILabel()
        lbl.text = title
        lbl.font = .systemFont(ofSize: 12, weight: .bold)
        lbl.textColor = UIColor(white: 0.78, alpha: 1)
        row.addArrangedSubview(lbl)

        let swatches = extraHexes + SpinPresetCatalog.shared.accentSwatches
        var seen = Set<String>()
        for hex in swatches {
            let key = hex.uppercased()
            if seen.contains(key) { continue }
            seen.insert(key)
            let sw = UIButton(type: .custom)
            sw.backgroundColor = UIColor(spinHex: hex)
            sw.layer.cornerRadius = 15
            let isSel = key == activeHex.uppercased()
            sw.layer.borderWidth = isSel ? 3 : 1.5
            sw.layer.borderColor = isSel ? accentRed.cgColor : UIColor(white: 1, alpha: 0.4).cgColor
            sw.translatesAutoresizingMaskIntoConstraints = false
            sw.widthAnchor.constraint(equalToConstant: 30).isActive = true
            sw.heightAnchor.constraint(equalToConstant: 30).isActive = true
            sw.addAction(UIAction { _ in onPick(hex) }, for: .touchUpInside)
            row.addArrangedSubview(sw)
        }

        // Custom color wheel picker button
        let wheel = makeChip("🎨 Own", selected: false)
        wheel.addAction(UIAction { [weak self] _ in
            let current = UIColor(spinHex: activeHex)
            self?.onRequestColorPicker?(current) { picked in
                onPick(picked.spinHexString)
            }
        }, for: .touchUpInside)
        row.addArrangedSubview(wheel)
        return scroll
    }
}
