package com.radioworkshop.app;

import android.content.pm.ApplicationInfo;
import android.os.Bundle;
import android.util.Log;
import android.webkit.WebSettings;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.ServerPath;

import java.lang.ref.WeakReference;

/**
 * 热更接入点。
 *
 * 关键机制（来自 Capacitor 6 的官方 OTA 支持）：
 *   Bridge 构造时会按 serverPath 决定从哪儿取静态资源：
 *     ASSET_PATH → setServerAssetPath(assets/public)
 *     BASE_PATH  → setServerBasePath(绝对目录)
 *   而 BridgeActivity.load() 是 protected，bridgeBuilder 是 protected 字段，
 *   因此可以在 create() 之前注入 ServerPath(BASE_PATH, 热更目录)，
 *   让**首次加载**直接取热更内容：
 *     - 不改变 origin（仍是 https://localhost）→ localStorage / IndexedDB 全部保留
 *     - 不需要先加载 assets 再跳转 → 无白屏闪烁
 *
 * 回滚：以热更内容启动时先 noteBootAndMaybeRollback()。
 *   连续 FAIL_THRESHOLD 次启动都没收到 JS 心跳，说明新内容起不来（JS 语法错误、
 *   入口缺失、死循环等），自动清除 active 回落 assets，避免 App 变砖。
 */
public class MainActivity extends BridgeActivity {

    private static final String TAG = "RWHot";

    /** 供 JS 桥回调时定位当前 Activity；弱引用避免泄漏 */
    private static WeakReference<MainActivity> sInstance = new WeakReference<>(null);

    static MainActivity current() {
        return sInstance.get();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        sInstance = new WeakReference<>(this);
        super.onCreate(savedInstanceState);

        // 注入 JS 桥。放在 super 之后：此时 Bridge 与 WebView 均已创建。
        // addJavascriptInterface 是持久注入，页面后续脚本可直接访问。
        try {
            WebView wv = bridge == null ? null : bridge.getWebView();
            if (wv != null) {
                wv.addJavascriptInterface(new RadioPlayerBridge(this), "RadioPlayer");
                Log.i(TAG, "RadioPlayer bridge injected");
                // 仅 debug：允许混合内容。App 从内置 bundle 加载时 origin 是 https://localhost，
                // 而模拟器联调用的宿主机服务是 http://10.0.2.2:8899，WebView 默认会拦截混合内容。
                // release 不进入此分支，生产始终强制 HTTPS。
                try {
                    boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
                    if (debuggable) {
                        wv.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
                        Log.i(TAG, "debug: mixed content allowed");
                    }
                } catch (Exception e2) { /* 忽略 */ }
            } else {
                Log.w(TAG, "webView unavailable, bridge not injected");
            }
        } catch (Exception e) {
            Log.e(TAG, "inject bridge failed", e);
        }
    }

    /**
     * 在 Bridge 创建前决定资源根目录，使热更内容成为「首次加载」的目标。
     */
    @Override
    protected void load() {
        try {
            // 先做回滚判定：若本次是连续第 N 次未能心跳的启动，这里会清掉 active
            boolean rolledBack = HotUpdater.noteBootAndMaybeRollback(this);
            if (rolledBack) {
                Log.w(TAG, "boot without heartbeat exceeded threshold → using bundled assets");
            }
            String dir = HotUpdater.activeDir(this);
            if (dir != null) {
                Log.i(TAG, "loading hot content from " + dir);
                bridgeBuilder.setServerPath(new ServerPath(ServerPath.PathType.BASE_PATH, dir));
            } else {
                Log.i(TAG, "loading bundled assets");
            }
        } catch (Exception e) {
            // 任何异常都不得阻断启动：退回内置 assets 永远可用
            Log.e(TAG, "resolve hot dir failed, fallback to assets", e);
        }
        super.load();
    }

    @Override
    public void onDestroy() {
        if (sInstance.get() == this) sInstance = new WeakReference<>(null);
        super.onDestroy();
    }
}
