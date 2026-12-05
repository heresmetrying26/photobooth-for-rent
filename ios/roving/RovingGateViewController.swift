import UIKit

/// Licence gate for the standalone Roving DSLR Bridge iPhone / iPad app.
///
/// The photographer enters the customer's normal rental / lifetime code once (needs Wi-Fi). The server
/// issues a roving-only licence that does NOT use a booth device slot (/api/license, rovingCompanion),
/// and the app then works offline, renewing quietly whenever it is online.
/// Scanning the laptop Photographer Desk QR never needs a code; this gate only guards the app itself.
final class RovingGateViewController: UIViewController, UITextFieldDelegate {

    var onUnlocked: (() -> Void)?

    private let bg = UIColor(red: 0.11, green: 0.10, blue: 0.12, alpha: 1)
    private let card = UIColor(red: 0.15, green: 0.14, blue: 0.16, alpha: 1)
    private let border = UIColor(red: 0.23, green: 0.21, blue: 0.25, alpha: 1)
    private let accent = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
    private let cream = UIColor(red: 0.96, green: 0.95, blue: 0.92, alpha: 1)
    private let muted = UIColor(red: 0.72, green: 0.69, blue: 0.66, alpha: 1)

    private let messageLabel = UILabel()
    private let codeField = UITextField()
    private let activateButton = UIButton(type: .system)
    private let retryButton = UIButton(type: .system)
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var busy = false

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = bg
        buildUi()
        refresh()
        NotificationCenter.default.addObserver(self, selector: #selector(appBecameActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    @objc private func appBecameActive() {
        if AppLicence.shared.status().ok { onUnlocked?() }
    }

    private func buildUi() {
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.keyboardDismissMode = .interactive
        view.addSubview(scroll)

        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 14
        stack.alignment = .fill
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)

        let title = UILabel()
        title.text = "📸 Roving DSLR Bridge"
        title.font = .systemFont(ofSize: 26, weight: .bold)
        title.textColor = cream
        title.textAlignment = .center

        let sub = UILabel()
        sub.text = "Activate with your photobooth4u code"
        sub.font = .systemFont(ofSize: 14)
        sub.textColor = muted
        sub.textAlignment = .center

        let cardView = UIView()
        cardView.backgroundColor = card
        cardView.layer.cornerRadius = 18
        cardView.layer.borderWidth = 1
        cardView.layer.borderColor = border.cgColor

        let inner = UIStackView()
        inner.axis = .vertical
        inner.spacing = 14
        inner.translatesAutoresizingMaskIntoConstraints = false
        cardView.addSubview(inner)
        NSLayoutConstraint.activate([
            inner.topAnchor.constraint(equalTo: cardView.topAnchor, constant: 18),
            inner.bottomAnchor.constraint(equalTo: cardView.bottomAnchor, constant: -18),
            inner.leadingAnchor.constraint(equalTo: cardView.leadingAnchor, constant: 18),
            inner.trailingAnchor.constraint(equalTo: cardView.trailingAnchor, constant: -18)
        ])

        messageLabel.numberOfLines = 0
        messageLabel.font = .systemFont(ofSize: 14)
        inner.addArrangedSubview(messageLabel)

        codeField.placeholder = "Your code"
        codeField.attributedPlaceholder = NSAttributedString(string: "Your code", attributes: [.foregroundColor: muted])
        codeField.textColor = cream
        codeField.backgroundColor = bg
        codeField.layer.cornerRadius = 12
        codeField.layer.borderWidth = 1
        codeField.layer.borderColor = border.cgColor
        codeField.autocapitalizationType = .allCharacters
        codeField.autocorrectionType = .no
        codeField.returnKeyType = .done
        codeField.delegate = self
        codeField.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 10))
        codeField.leftViewMode = .always
        codeField.heightAnchor.constraint(equalToConstant: 48).isActive = true
        inner.addArrangedSubview(codeField)

        styleButton(activateButton, title: "Activate", fill: accent)
        activateButton.addTarget(self, action: #selector(activateTapped), for: .touchUpInside)
        inner.addArrangedSubview(activateButton)

        styleButton(retryButton, title: "Connected to Wi-Fi — renew now", fill: border)
        retryButton.addTarget(self, action: #selector(retryTapped), for: .touchUpInside)
        inner.addArrangedSubview(retryButton)

        spinner.color = cream
        spinner.hidesWhenStopped = true

        let foot = UILabel()
        foot.text = "Pairing with a laptop Photographer Desk by scanning its QR code never needs a code."
        foot.font = .systemFont(ofSize: 12)
        foot.textColor = muted
        foot.numberOfLines = 0
        foot.textAlignment = .center

        [title, sub, cardView, spinner, foot].forEach { stack.addArrangedSubview($0) }
        stack.setCustomSpacing(22, after: sub)

        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 48),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -32),
            stack.centerXAnchor.constraint(equalTo: scroll.frameLayoutGuide.centerXAnchor),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -44).withPriority(.defaultHigh),
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 480)
        ])
    }

    private func styleButton(_ b: UIButton, title: String, fill: UIColor) {
        b.setTitle(title, for: .normal)
        b.setTitleColor(.white, for: .normal)
        b.titleLabel?.font = .systemFont(ofSize: 16, weight: .semibold)
        b.backgroundColor = fill
        b.layer.cornerRadius = 12
        b.heightAnchor.constraint(equalToConstant: 50).isActive = true
    }

    private func refresh() {
        let st = AppLicence.shared.status()
        let needsWifi = st.reason == "checkin" || st.reason == "clock"
        if st.reason == "none" || st.message.isEmpty {
            messageLabel.text = "Enter your photobooth4u rental code to use Roving DSLR Bridge. It needs Wi-Fi once to activate, then works offline. This does not use up one of your booth device slots."
            messageLabel.textColor = muted
        } else {
            messageLabel.text = st.message
            messageLabel.textColor = UIColor(red: 0.96, green: 0.65, blue: 0.14, alpha: 1)
        }
        retryButton.isHidden = !needsWifi
        let hideForm = needsWifi && st.reason == "checkin"
        codeField.isHidden = hideForm
        activateButton.isHidden = hideForm
    }

    private func setBusy(_ b: Bool) {
        busy = b
        activateButton.isEnabled = !b
        retryButton.isEnabled = !b
        activateButton.setTitle(b ? "Activating…" : "Activate", for: .normal)
        if b { spinner.startAnimating() } else { spinner.stopAnimating() }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        activateTapped()
        return true
    }

    @objc private func activateTapped() {
        guard !busy else { return }
        let code = (codeField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !code.isEmpty else {
            messageLabel.text = "Type your code first."
            messageLabel.textColor = UIColor(red: 1, green: 0.45, blue: 0.38, alpha: 1)
            return
        }
        setBusy(true)
        AppLicence.shared.activate(code: code, rovingCompanion: true) { [weak self] ok, err in
            guard let self = self else { return }
            self.setBusy(false)
            if ok {
                self.onUnlocked?()
            } else {
                self.messageLabel.text = err ?? "Couldn’t activate. Try again."
                self.messageLabel.textColor = UIColor(red: 1, green: 0.45, blue: 0.38, alpha: 1)
            }
        }
    }

    @objc private func retryTapped() {
        guard !busy else { return }
        setBusy(true)
        AppLicence.shared.checkin(force: true) { [weak self] _ in
            guard let self = self else { return }
            self.setBusy(false)
            if AppLicence.shared.status().ok { self.onUnlocked?() } else { self.refresh() }
        }
    }
}

private extension NSLayoutConstraint {
    func withPriority(_ p: UILayoutPriority) -> NSLayoutConstraint { priority = p; return self }
}
