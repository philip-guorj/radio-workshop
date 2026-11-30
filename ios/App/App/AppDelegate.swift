import UIKit
import Capacitor
import StoreKit

// MARK: - 字幕高级功能 IAP（StoreKit 2 / iOS 15+）
//
// 产品（App Store Connect 中需先创建）：
//   com.radioworkshop.app.subtitle.month  自动续订订阅 ¥12/月
//   com.radioworkshop.app.subtitle.trial1h 非消耗型 Price Tier 0（1 小时体验，仅一次）
// 权益判定完全基于 StoreKit 已验证交易，不依赖自建账号/服务器。
//
// ⚠️ featureEnabled = false（首次提审形态）：不注册 JS 桥、不监听交易、不查商品，
//    App 内零 IAP 行为；与 www/rw-config.js 的 subtitlePremium 同值，两处必须一起改。
final class IAPBridge: NSObject, WKScriptMessageHandler {
    static let shared = IAPBridge()

    /// 字幕高级功能总闸。打开前请先在 App Store Connect 配好两个商品并附到该版本。
    static let featureEnabled = false

    private let handlerName = "rwIAP"
    private let monthlyID = "com.radioworkshop.app.subtitle.month"
    private let trialID = "com.radioworkshop.app.subtitle.trial1h"
    private let trialDuration: TimeInterval = 3600

    private var webView: WKWebView?
    private let attachedWebViews = NSHashTable<WKWebView>.weakObjects()
    private var listenerTask: Task<Void, Never>?
    private var productCache: [String: Product] = [:]

    private override init() { super.init() }

    func attach(webView: WKWebView) {
        // 首次提审：不注册 rwIAP handler，JS 侧 RWIAP.available() 恒为 false，Zero StoreKit 调用。
        guard IAPBridge.featureEnabled else { return }
        if attachedWebViews.contains(webView) {
            self.webView = webView
            return
        }
        webView.configuration.userContentController.add(self, name: handlerName)
        attachedWebViews.add(webView)
        self.webView = webView
        startTransactionListener()
        schedulePushStatus()
    }

    private func startTransactionListener() {
        guard listenerTask == nil else { return }
        listenerTask = Task.detached { [weak self] in
            for await result in Transaction.updates {
                guard case .verified(let transaction) = result else { continue }
                await transaction.finish()
                guard let self = self else { return }
                await MainActor.run { self.schedulePushStatus() }
            }
        }
    }

    private func schedulePushStatus() {
        Task { @MainActor in await self.pushStatus() }
    }

    @MainActor
    private func pushStatus() async {
        let state = await entitlementState()
        guard let json = jsonString(state) else { return }
        webView?.evaluateJavaScript("window.__rwIAPEvent && window.__rwIAPEvent(\(json));", completionHandler: nil)
    }

    /** 当前权益：月卡优先；体验码按购买时间 + 1h 计算（非消耗型交易长期保留）。 */
    private func entitlementState() async -> [String: Any] {
        var unlocked = false
        var kind = ""
        var productId = ""
        var expiresAtMs: Double = 0
        let now = Date()

        for await result in Transaction.currentEntitlements {
            guard case .verified(let t) = result, t.revocationDate == nil else { continue }
            if t.productID == monthlyID {
                guard let exp = t.expirationDate, exp > now else { continue }
                if kind != "monthly" {
                    unlocked = true
                    kind = "monthly"
                    productId = monthlyID
                    expiresAtMs = exp.timeIntervalSince1970 * 1000
                }
            } else if t.productID == trialID {
                let exp = t.purchaseDate.addingTimeInterval(trialDuration)
                guard exp > now else { continue }
                if kind.isEmpty {
                    unlocked = true
                    kind = "trial"
                    productId = trialID
                    expiresAtMs = exp.timeIntervalSince1970 * 1000
                }
            }
        }
        return ["unlocked": unlocked, "kind": kind, "productId": productId, "expiresAtMs": expiresAtMs]
    }

    private func trialUsed() async -> Bool {
        for await result in Transaction.currentEntitlements {
            if case .verified(let t) = result, t.productID == trialID { return true }
        }
        return false
    }

    private func fetchProducts() async throws -> [Product] {
        if !productCache.isEmpty { return Array(productCache.values) }
        let list = try await Product.products(for: [monthlyID, trialID])
        var map: [String: Product] = [:]
        for p in list { map[p.id] = p }
        productCache = map
        return list
    }

    private func jsonString(_ obj: [String: Any]) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func respond(_ requestId: Int, ok: Bool, data: [String: Any]) {
        var payload = data
        payload["ok"] = ok
        payload["requestId"] = requestId
        guard let json = jsonString(payload) else { return }
        DispatchQueue.main.async {
            self.webView?.evaluateJavaScript("window.__rwIAPResponse && window.__rwIAPResponse(\(json));", completionHandler: nil)
        }
    }

    // MARK: WKScriptMessageHandler
    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard message.name == handlerName,
              let body = message.body as? [String: Any] else { return }
        let requestId = body["requestId"] as? Int ?? 0
        guard IAPBridge.featureEnabled else {
            respond(requestId, ok: false, data: ["reason": "feature_disabled"])
            return
        }
        let action = body["action"] as? String ?? ""

        switch action {
        case "status":
            Task { @MainActor in
                var d = await self.entitlementState()
                d["action"] = "status"
                self.respond(requestId, ok: true, data: d)
            }

        case "products":
            Task { @MainActor in
                do {
                    let list = try await self.fetchProducts()
                    let arr: [[String: Any]] = list.map { p in
                        ["productId": p.id, "title": p.displayName, "price": p.displayPrice]
                    }
                    self.respond(requestId, ok: true, data: ["products": arr])
                } catch {
                    self.respond(requestId, ok: false, data: ["reason": "store_error", "message": error.localizedDescription])
                }
            }

        case "purchase":
            let pid = body["productId"] as? String ?? ""
            Task { @MainActor in
                guard pid == self.monthlyID || pid == self.trialID else {
                    self.respond(requestId, ok: false, data: ["reason": "unknown_product"])
                    return
                }
                if pid == self.trialID {
                    let used = await self.trialUsed()
                    if used {
                        self.respond(requestId, ok: false, data: ["reason": "already_used"])
                        return
                    }
                }
                do {
                    let list = try await self.fetchProducts()
                    guard let product = list.first(where: { $0.id == pid }) else {
                        self.respond(requestId, ok: false, data: ["reason": "product_not_found"])
                        return
                    }
                    let result = try await product.purchase()
                    switch result {
                    case .success(let verification):
                        if case .verified(let transaction) = verification {
                            await transaction.finish()
                            var d = await self.entitlementState()
                            d["productId"] = pid
                            self.respond(requestId, ok: true, data: d)
                            self.schedulePushStatus()
                        } else {
                            self.respond(requestId, ok: false, data: ["reason": "verify_failed"])
                        }
                    case .userCancelled:
                        self.respond(requestId, ok: false, data: ["reason": "user_cancelled"])
                    case .pending:
                        self.respond(requestId, ok: false, data: ["reason": "pending"])
                    @unknown default:
                        self.respond(requestId, ok: false, data: ["reason": "unknown_result"])
                    }
                } catch {
                    self.respond(requestId, ok: false, data: ["reason": "store_error", "message": error.localizedDescription])
                }
            }

        case "restore":
            Task { @MainActor in
                do {
                    try await AppStore.sync()
                    let state = await self.entitlementState()
                    self.respond(requestId, ok: true, data: state)
                    self.schedulePushStatus()
                } catch {
                    self.respond(requestId, ok: false, data: ["reason": "restore_failed", "message": error.localizedDescription])
                }
            }

        default:
            self.respond(requestId, ok: false, data: ["reason": "unknown_action"])
        }
    }
}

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
            self.attachNativeBridges(retries: 10)
        }
    }

    private func attachNativeBridges(retries: Int) {
        guard let topVC = topViewController(),
              let bridgeVC = topVC as? CAPBridgeViewController,
              let webView = bridgeVC.webView else {
            if retries > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                    self.attachNativeBridges(retries: retries - 1)
                }
            }
            return
        }
        AudioController.shared.attach(webView: webView)
        IAPBridge.shared.attach(webView: webView)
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
