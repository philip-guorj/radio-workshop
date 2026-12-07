import UIKit
import Capacitor
import StoreKit
import UniformTypeIdentifiers
import CoreLocation

// MARK: - 电台清单导入桥（iOS WKWebView 原生文件选择器）
//
// Capacitor iOS 的 WKUIDelegate 未实现 runOpenPanelWithParameters，
// <input type=file> 在 iOS 上不可靠 → 用原生 UIDocumentPicker 选文件、读文本，
// 再回调 JS 的 window.__rwFilePicked(text, name)。JS 侧 rw-local.js 优先走此桥。
final class FileImportBridge: NSObject, WKScriptMessageHandler, UIDocumentPickerDelegate {
    static let shared = FileImportBridge()
    private let handlerName = "rwFileImport"
    private weak var webView: WKWebView?
    private weak var presentingVC: UIViewController?
    private var attached = false

    private override init() { super.init() }

    func attach(webView: WKWebView) {
        if attached {
            self.webView = webView
            return
        }
        webView.configuration.userContentController.add(self, name: handlerName)
        attached = true
        self.webView = webView
        // 告知 JS 原生桥可用
        webView.evaluateJavaScript("window.RWFileImport && window.RWFileImport._setNative && window.RWFileImport._setNative(true);", completionHandler: nil)
    }

    // MARK: WKScriptMessageHandler
    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard message.name == handlerName else { return }
        let action = (message.body as? [String: Any])?["action"] as? String ?? "pick"
        // 内置清单导入：不经系统选择器，直接读应用 Documents 里的清单文本。
        // 动机：iOS 文件选择器的「最近使用」会把同名的旧清单与正确清单并列，
        // 二者行数相同、仅属性不同，人工无法凭文件名区分（已连续三次选错）。
        if action == "bundled" {
            importBundledList()
            return
        }
        guard let vc = presentingVC ?? topViewController() else {
            // 没有可用 VC 无法 present：不回 ack，JS 侧 700ms 后回退 Web input，避免静默失败
            return
        }
        // 先回 ack 再 present：JS 侧以此判定原生路径确实接管，取消 input 回退
        webView?.evaluateJavaScript("window.__rwPickAck = true;", completionHandler: nil)
        presentPicker(from: vc)
    }

    func setPresentingViewController(_ vc: UIViewController?) { presentingVC = vc }

    private func presentPicker(from vc: UIViewController) {
        var types: [UTType] = [.plainText, .json, .commaSeparatedText]
        if #available(iOS 15.0, *) {
            if let m3u = UTType("public.m3u-playlist") { types.append(m3u) }
            if let m3u8 = UTType("public.m3u8-playlist") { types.append(m3u8) }
        }
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        picker.delegate = self
        picker.allowsMultipleSelection = false
        picker.modalPresentationStyle = .formSheet
        vc.present(picker, animated: true, completion: nil)
    }

    // MARK: UIDocumentPickerDelegate
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        controller.dismiss(animated: true, completion: nil)
        guard let url = urls.first else { return }
        let name = url.lastPathComponent
        DispatchQueue.global(qos: .userInitiated).async {
            let text: String
            do {
                // 优先 UTF-8，失败回退 Latin1（避免中文 M3U 因编码读取失败）
                if let s = try? String(contentsOf: url, encoding: .utf8) {
                    text = s
                } else {
                    text = String(decoding: try Data(contentsOf: url), as: UTF8.self)
                }
            } catch {
                DispatchQueue.main.async {
                    self.webView?.evaluateJavaScript("window.__rwFilePicked && window.__rwFilePicked('', '\(name)', \(self.jsString(error.localizedDescription)));", completionHandler: nil)
                }
                return
            }
            DispatchQueue.main.async {
                self.webView?.evaluateJavaScript("window.__rwFilePicked && window.__rwFilePicked(\(self.jsString(text)), \(self.jsString(name)), null);", completionHandler: nil)
            }
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        controller.dismiss(animated: true, completion: nil)
    }

    // MARK: 内置清单（直接读 Documents，不经过系统选择器）
    //
    // 选择规则：扩展名属于 m3u/m3u8/txt/json/csv 且大于 1KB；
    // 排序优先级 —— ①文件名含 "with-meta"（带完整属性）②字节数降序。
    // 选中的文件名与字节数回写 window.__rwBundledMeta，供 JS 在进度浮层上显示来源，
    // 使用户能当场看出「导的是不是那份 8MB 带属性的清单」。
    private func importBundledList() {
        DispatchQueue.global(qos: .userInitiated).async {
            let fm = FileManager.default
            guard let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first else {
                DispatchQueue.main.async { self.bundledFail("无法访问应用文档目录") }
                return
            }
            let exts: Set<String> = ["m3u", "m3u8", "txt", "json", "csv"]
            var cands: [(URL, Int64)] = []
            if let items = try? fm.contentsOfDirectory(at: docs,
                                                       includingPropertiesForKeys: [.fileSizeKey],
                                                       options: [.skipsHiddenFiles]) {
                for u in items {
                    guard exts.contains(u.pathExtension.lowercased()) else { continue }
                    let sz = Int64((try? u.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0)
                    if sz > 1024 { cands.append((u, sz)) }
                }
            }
            if cands.isEmpty {
                DispatchQueue.main.async {
                    self.bundledFail("应用内没有可导入的清单。请先用「选择清单文件」导入一次，或把清单复制到「文件」App →「电台工坊」目录。")
                }
                return
            }
            cands.sort { a, b in
                let am = a.0.lastPathComponent.lowercased().contains("with-meta")
                let bm = b.0.lastPathComponent.lowercased().contains("with-meta")
                if am != bm { return am }
                return a.1 > b.1
            }
            let (url, size) = cands[0]
            let name = url.lastPathComponent
            let text: String
            if let s = try? String(contentsOf: url, encoding: .utf8) {
                text = s
            } else if let d = try? Data(contentsOf: url) {
                text = String(decoding: d, as: UTF8.self)
            } else {
                DispatchQueue.main.async { self.bundledFail("读取清单失败：" + name) }
                return
            }
            DispatchQueue.main.async {
                let meta = "{\"name\":" + self.jsString(name) + ",\"bytes\":" + String(size) + "}"
                self.webView?.evaluateJavaScript("window.__rwBundledMeta = " + meta + ";", completionHandler: nil)
                self.webView?.evaluateJavaScript("window.__rwFilePicked && window.__rwFilePicked(" + self.jsString(text) + ", " + self.jsString(name) + ", null);", completionHandler: nil)
            }
        }
    }

    private func bundledFail(_ msg: String) {
        webView?.evaluateJavaScript("window.__rwBundledError && window.__rwBundledError(" + jsString(msg) + ");", completionHandler: nil)
    }

    private func jsString(_ s: String) -> String {
        // 8MB 级清单文本若走下面的逐字符循环，转义本身要耗数十秒，
        // 表现为导入浮层长时间停在「读取中」。改为系统 JSON 序列化（毫秒级）：
        // JSON 字符串的转义规则是本 JS 字符串字面量的子集，取出 ["…"] 的内层即可。
        if let data = try? JSONSerialization.data(withJSONObject: [s], options: []),
           let json = String(data: data, encoding: .utf8), json.count >= 2 {
            return String(json.dropFirst().dropLast())
        }
        // 转成 JS 字符串字面量（转义反斜杠、引号、换行）
        var out = "\""
        for ch in s.unicodeScalars {
            switch ch.value {
            case 0x5C: out += "\\\\"
            case 0x22: out += "\\\""
            case 0x0A: out += "\\n"
            case 0x0D: out += "\\r"
            case 0x09: out += "\\t"
            default:
                if ch.value < 0x20 { out += String(format: "\\u%04X", ch.value) }
                else { out.unicodeScalars.append(ch) }
            }
        }
        return out + "\""
    }

    private func topViewController() -> UIViewController? {
        guard let window = UIApplication.shared.connectedScenes
                .compactMap({ $0 as? UIWindowScene })
                .flatMap({ $0.windows })
                .first(where: { $0.isKeyWindow }) else { return nil }
        var top: UIViewController? = window.rootViewController
        while let nav = top as? UINavigationController { top = nav.topViewController }
        while let tab = top as? UITabBarController { top = tab.selectedViewController }
        if let presented = top?.presentedViewController { top = presented }
        return top
    }
}

// MARK: - 原生定位桥（附近电台）
//
// iOS 包未引入 Capacitor Geolocation pod（Podfile 不含该依赖，避免额外网络下载），
// <input>/navigator.geolocation 在 capacitor:// origin 下不可靠 → 用 CoreLocation 取一次定位，
// 回调 JS 的 window.__rwGeoResult(lat, lng, err)。JS 侧 station-categories.js 优先走此桥。
final class GeoBridge: NSObject, WKScriptMessageHandler, CLLocationManagerDelegate {
    static let shared = GeoBridge()
    private let handlerName = "rwGeo"
    private weak var webView: WKWebView?
    private var attached = false
    private let manager = CLLocationManager()
    private var timeoutTimer: Timer?
    private var finished = false

    private override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    func attach(webView: WKWebView) {
        if !attached {
            webView.configuration.userContentController.add(self, name: handlerName)
            attached = true
        }
        self.webView = webView
        webView.evaluateJavaScript("window.RWGeo = { available: function(){ return true; }, get: function(){ try { window.webkit.messageHandlers.rwGeo.postMessage({}); return true; } catch(e) { return false; } } };", completionHandler: nil)
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard message.name == handlerName else { return }
        DispatchQueue.main.async { self.start() }
    }

    private func start() {
        finished = false
        timeoutTimer?.invalidate()
        timeoutTimer = Timer.scheduledTimer(withTimeInterval: 12, repeats: false) { [weak self] _ in
            self?.finish(nil, "定位超时")
        }
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .denied, .restricted:
            finish(nil, "未授予定位权限")
            return
        default:
            manager.startUpdatingLocation()
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        switch manager.authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            manager.startUpdatingLocation()
        case .denied, .restricted:
            finish(nil, "未授予定位权限")
        default:
            break
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let loc = locations.last else { return }
        finish(loc, nil)
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        finish(nil, error.localizedDescription)
    }

    private func finish(_ location: CLLocation?, _ error: String?) {
        if finished { return }
        finished = true
        timeoutTimer?.invalidate()
        timeoutTimer = nil
        manager.stopUpdatingLocation()
        let js: String
        if let loc = location {
            js = "window.__rwGeoResult && window.__rwGeoResult(\(loc.coordinate.latitude),\(loc.coordinate.longitude),null);"
        } else {
            js = "window.__rwGeoResult && window.__rwGeoResult(0,0,\(jsString(error ?? "定位失败")));"
        }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func jsString(_ s: String) -> String {
        var out = "\""
        for ch in s.unicodeScalars {
            switch ch.value {
            case 0x5C: out += "\\\\"
            case 0x22: out += "\\\""
            case 0x0A: out += "\\n"
            case 0x0D: out += "\\r"
            case 0x09: out += "\\t"
            default:
                if ch.value < 0x20 { out += String(format: "\\u%04X", ch.value) }
                else { out.unicodeScalars.append(ch) }
            }
        }
        return out + "\""
    }
}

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
        // 重试窗口需足够长并覆盖回前台场景：handler 未注册成功时，JS 侧探测不到
        // window.webkit.messageHandlers.rwFileImport，导入按钮会静默失效。
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            self.attachNativeBridges(retries: 60)
        }
        NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            self?.attachNativeBridges(retries: 1)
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
        FileImportBridge.shared.setPresentingViewController(bridgeVC)
        FileImportBridge.shared.attach(webView: webView)
        GeoBridge.shared.attach(webView: webView)
    }

    private func topViewController() -> UIViewController? {
        guard let window = UIApplication.shared.connectedScenes
                .compactMap({ $0 as? UIWindowScene })
                .flatMap({ $0.windows })
                .first(where: { $0.isKeyWindow }) else { return nil }
        var top: UIViewController? = window.rootViewController
        while let nav = top as? UINavigationController { top = nav.topViewController }
        while let tab = top as? UITabBarController { top = tab.selectedViewController }
        if let presented = top?.presentedViewController { top = presented }
        return top
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }
}

// MARK: - 自定义 Bridge 视图控制器
//
// 原生桥（文件导入 / 定位 / 音频 / IAP）必须在 WKWebView 首次加载 index.html 之前完成
// userContentController 注册。若注册发生在首文档加载完成之后，该文档里可能拿不到
// window.webkit.messageHandlers.*，JS 探测即失败 → 回退 Capacitor iOS 未实现的
// <input type=file> → 点击「选择清单文件」静默无反应。
// capacitorDidLoad() 的时机正是「webView 与 bridge 均已就绪、页面内容尚未加载」。
class RWBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        guard let webView = self.webView else { return }
        AudioController.shared.attach(webView: webView)
        IAPBridge.shared.attach(webView: webView)
        FileImportBridge.shared.setPresentingViewController(self)
        FileImportBridge.shared.attach(webView: webView)
        GeoBridge.shared.attach(webView: webView)
    }
}
