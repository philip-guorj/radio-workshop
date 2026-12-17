import XCTest

/// 真机验证：用 XCUITest 注入真实 UITouch（HID 事件链，非 JS dispatchEvent / element.click()），
/// 走「选择清单文件」→ 原生桥 → UIDocumentPicker 的完整链路。
///
/// 判定依据（不依赖易超时的 a11y 查询）：
///   1. 应用侧 diag 日志（-rwDiag）出现 evt:touchstart / evt:click，证明触摸与 click 派发；
///   2. 出现 [rw-native] presented ok，证明原生 picker 已呈现；
///   3. 两张截图与预期界面一致。
final class RWImportUITests: XCTestCase {

    override func setUpWithError() throws {
        continueAfterFailure = true
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    func testRealTouchTapOpensPicker() throws {
        let app = XCUIApplication()
        app.launchArguments += ["-rwDiag"]
        app.launch()

        // 等 WKWebView 渲染引导页
        sleep(8)
        print("[RWUITest] app.frame=\(app.frame) screen=\(XCUIScreen.main.screenshot().image.size)")
        shot("01-onboard")

        // 引导按钮中心：卡片垂直居中，按钮位于 0.593 高度（402x874 与 375x812 比例一致）
        print("[RWUITest] real-touch tap at normalized 0.5/0.593")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.593)).tap()

        sleep(6)
        shot("02-after-tap")
        print("[RWUITest] done")
    }
}

// MARK: - 模拟器冒烟：验证「构建 → 运行 → UI 断言 → 截图」闭环可行性
//
// 目的不是覆盖业务，而是确认 iOS 模拟器能否作为日常验证手段：
//   1. 能否启动并渲染 WKWebView（webViews 存在）
//   2. 能否看到 DOM 文本（Capacitor WebView 会把 DOM 暴露为可访问性节点）
//   3. 能否截图留证（XCTAttachment）
final class RWSimSmokeTests: XCTestCase {

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testSimulatorRendersAndIsAssertable() throws {
        let app = XCUIApplication()
        app.launch()

        let webView = app.webViews.firstMatch
        XCTAssertTrue(webView.waitForExistence(timeout: 30), "WKWebView 未出现")

        // 等首屏脚本执行完（Capacitor 注入 + 路由）
        sleep(6)

        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "sim-01-launch"
        shot.lifetime = .keepAlways
        add(shot)

        // DOM 文本可见性：任一静态文本即证明 WebView 内部已渲染出内容
        let textCount = app.webViews.firstMatch.staticTexts.count
        print("[RWSimSmoke] webView.staticTexts.count=\(textCount)")
        XCTAssertGreaterThan(textCount, 0, "WebView 内无可访问文本，可能白屏")

        // 应用主标题应存在（引导页与首页都有「电台工坊」）
        let title = app.webViews.firstMatch.staticTexts["电台工坊"]
        print("[RWSimSmoke] hasTitle=\(title.exists)")
        XCTAssertTrue(title.exists, "未找到「电台工坊」标题")
    }
}
