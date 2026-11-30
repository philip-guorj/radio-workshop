import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate, UIWindowSceneDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // 后台音频会话：.playback → Web <audio>/hls.js 在后台/锁屏继续出声
        AudioController.shared.configure()
        return true
    }

    // MARK: - UIScene 生命周期（iOS 13+ / 新 SDK 强制要求，否则启动被 runtime issue 升级为崩溃/黑屏）
    // 不依赖 Info.plist 的 UISceneManifest（cap sync 会清空它），直接在代码里指定委托类。
    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        config.delegateClass = AppDelegate.self
        return config
    }

    func application(_ application: UIApplication, didDiscardSceneSessions sceneSessions: Set<UISceneSession>) {}

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        // 显式创建 window 与根视图控制器（CAPBridgeViewController），
        // 避免依赖 UIKit 隐式 Storyboard 行为导致 window 为 nil → 黑屏。
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = UIStoryboard(name: "Main", bundle: nil).instantiateInitialViewController()
        window.makeKeyAndVisible()
        self.window = window
        // WebView 在 CAPBridgeViewController 的 viewDidLoad 后才创建，异步重试 attach（幂等）。
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            self.attachAudioController(retries: 10)
        }
    }

    private func attachAudioController(retries: Int) {
        guard let topVC = topViewController(),
              let bridgeVC = topVC as? CAPBridgeViewController,
              let webView = bridgeVC.webView else {
            if retries > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                    self.attachAudioController(retries: retries - 1)
                }
            }
            return
        }
        AudioController.shared.attach(webView: webView)
    }

    private func topViewController() -> UIViewController? {
        var top = window?.rootViewController
        while let nav = top as? UINavigationController { top = nav.topViewController }
        while let tab = top as? UITabBarController { top = tab.selectedViewController }
        return top
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }
}
