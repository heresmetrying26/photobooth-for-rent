import UIKit

class RovingSceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = (scene as? UIWindowScene) else { return }

        let window = UIWindow(windowScene: windowScene)
        self.window = window
        showRoot()
        window.makeKeyAndVisible()

        if AppLicence.shared.status().ok {
            IccCameraHelper.shared.startCameraBrowserOnly()
        }
    }

    /// Shows the bridge when this phone holds a valid (slot-free) Roving licence, otherwise the code gate.
    private func showRoot() {
        guard let window = window else { return }
        if AppLicence.shared.status().ok {
            window.rootViewController = RovingBridgeViewController()
        } else {
            let gate = RovingGateViewController()
            gate.onUnlocked = { [weak self] in
                guard let self = self, let window = self.window else { return }
                window.rootViewController = RovingBridgeViewController()
                IccCameraHelper.shared.startCameraBrowserOnly()
            }
            window.rootViewController = gate
            IccCameraHelper.shared.stopCameraBrowserOnly()
        }
    }

    /// Quietly renews the licence while online; falls back to the gate if it was cancelled or lapsed.
    private func revalidate() {
        AppLicence.shared.checkin(force: false) { [weak self] _ in
            guard let self = self else { return }
            if !AppLicence.shared.status().ok, !(self.window?.rootViewController is RovingGateViewController) {
                self.showRoot()
            }
        }
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        IccCameraHelper.shared.stopCameraBrowserOnly()
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        UIApplication.shared.isIdleTimerDisabled = true
        if AppLicence.shared.status().ok {
            IccCameraHelper.shared.startCameraBrowserOnly()
        }
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        UIApplication.shared.isIdleTimerDisabled = true
        if AppLicence.shared.status().ok {
            IccCameraHelper.shared.startCameraBrowserOnly()
        }
        revalidate()
    }
}
