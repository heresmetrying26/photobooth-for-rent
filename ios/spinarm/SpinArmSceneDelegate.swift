import UIKit

class SpinArmSceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?
    private var wasBackgrounded = false

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = (scene as? UIWindowScene) else { return }

        connectionOptions.urlContexts.forEach { SpinArmViewController.acceptPairLink($0.url) }

        let window = UIWindow(windowScene: windowScene)
        window.backgroundColor = UIColor(red: 0x1C / 255.0, green: 0x1A / 255.0, blue: 0x1E / 255.0, alpha: 1.0)
        window.rootViewController = SpinArmGateViewController()
        self.window = window
        window.makeKeyAndVisible()
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        URLContexts.forEach { SpinArmViewController.acceptPairLink($0.url) }
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        UIApplication.shared.isIdleTimerDisabled = true
        reopenShareServerIfNeeded()
        if let gate = window?.rootViewController as? SpinArmGateViewController {
            gate.performBackgroundCheckinIfNeeded()
        }
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        UIApplication.shared.isIdleTimerDisabled = true
        reopenShareServerIfNeeded()
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        wasBackgrounded = true
    }

    /// iOS can take the listening socket away while the app is in the background (phone locked, a call, another app), and the
    /// socket shows no error afterwards. The Sharing Station then never got an answer again until this app was closed and
    /// opened. The booth app already does the same in its SceneDelegate.
    private func reopenShareServerIfNeeded() {
        guard wasBackgrounded else { return }
        wasBackgrounded = false
        LocalShareServer.shared.ensureListening(forceRestart: true)
    }
}
