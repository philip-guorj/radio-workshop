import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // 后台音频会话：.playback → Web <audio>/hls.js 在后台/锁屏继续出声
        AudioController.shared.configure()
        // CAPBridgeViewController 的 WebView 在 viewDidLoad 后才创建，
        // 这里异步重试 attach（与 AudioController.attach 幂等）。
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            self.attachAudioController(retries: 10)
        }
        return true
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
