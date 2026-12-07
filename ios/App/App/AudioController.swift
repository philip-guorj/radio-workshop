import Foundation
import AVFoundation
import MediaPlayer
import WebKit

/**
 * RadioWorkshop · 原生音频控制器（自包含，不复用上游项目桥）
 *
 * 职责（最小集）：
 *   1. 配置 AVAudioSession(.playback) → Web <audio>/hls.js 在后台继续出声
 *   2. 锁屏 / 控制中心 Now Playing 元数据（标题 + 播放/暂停态）
 *   3. 远程控制（锁屏 播放/暂停/停止）→ 回 JS 驱动实际音频
 *
 * 实际解码由 Web 端 hls.js / HTMLAudio 完成；本控制器只管「系统 UI」与后台会话。
 */
final class AudioController: NSObject {
    static let shared = AudioController()

    private var webView: WKWebView?
    private let handlerName = "rwAudio"
    // 幂等去重：WKUserContentController 无公开「是否已注册某 handler」API，
    // 用弱引用集合记录已 attach 的 WebView，避免重复 addScriptMessageHandler（会 retain 泄漏）。
    private let attachedWebViews = NSHashTable<WKWebView>.weakObjects()

    private override init() {
        super.init()
    }

    // App 启动时调用：配置后台音频会话
    func configure() {
        do {
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.playback, mode: .moviePlayback, options: [])
            try s.setActive(true)
        } catch {
            print("[RW-Audio] AVAudioSession 配置失败: \(error)")
        }
    }

    // WebView 就绪后调用：注入消息处理器 + 挂远程控制（幂等，用弱引用集合去重）
    func attach(webView: WKWebView) {
        if attachedWebViews.contains(webView) {
            self.webView = webView
            return
        }
        webView.configuration.userContentController.add(self, name: handlerName)
        attachedWebViews.add(webView)
        self.webView = webView
        setupRemoteCommands()
    }

    private func setupRemoteCommands() {
        let cc = MPRemoteCommandCenter.shared()
        cc.playCommand.addTarget { [weak self] _ in self?.sendJS("play"); return .success }
        cc.pauseCommand.addTarget { [weak self] _ in self?.sendJS("pause"); return .success }
        cc.stopCommand.addTarget { [weak self] _ in self?.sendJS("stop"); return .success }
        cc.togglePlayPauseCommand.addTarget { [weak self] _ in self?.sendJS("toggle"); return .success }
    }

    // 锁屏/控制中心 → Web
    func sendJS(_ action: String) {
        let js = "window.__rwAudioCommand && window.__rwAudioCommand('\(action)')"
        DispatchQueue.main.async {
            self.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}

// MARK: - WKScriptMessageHandler
extension AudioController: WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard message.name == handlerName,
              let body = message.body as? [String: Any] else { return }
        let action = (body["action"] as? String) ?? ""
        switch action {
        case "nowplaying":
            let title = (body["title"] as? String) ?? "RadioWorkshop"
            let playing = (body["playing"] as? Bool) ?? false
            var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
            info[MPMediaItemPropertyTitle] = title
            info[MPMediaItemPropertyArtist] = "电台工坊"
            // 播放态用 PlaybackRate 表达（0=暂停/1=播放）；不存在 IsPlaying 这个 key。
            info[MPNowPlayingInfoPropertyPlaybackRate] = playing ? 1.0 : 0.0
            MPNowPlayingInfoCenter.default().nowPlayingInfo = info
            MPRemoteCommandCenter.shared().playCommand.isEnabled = !playing
            MPRemoteCommandCenter.shared().pauseCommand.isEnabled = playing
        default:
            break
        }
    }
}
