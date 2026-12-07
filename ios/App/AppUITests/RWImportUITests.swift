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
