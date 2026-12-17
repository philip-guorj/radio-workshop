package com.radioworkshop.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.util.Log;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

/**
 * 注入到 WebView 的 JS 桥：window.RadioPlayer
 *
 * 为什么用 addJavascriptInterface 而不是 Capacitor Plugin：
 *   站内既有代码（继承自上游）以「同步调用 + 无返回值」的方式使用 window.RadioPlayer.xxx，
 *   并配合 window._onHotUpdateProgress / _onHotUpdateState 全局回调接收进度。
 *   Capacitor Plugin 的 JS 侧是 Promise 异步模型，包装成同步签名反而更脆。
 *   addJavascriptInterface 与 Capacitor 自身注入 "Android" 对象的机制一致，可靠且零依赖。
 *
 * 安全：桥只暴露在 App 自己的 WebView 中，页面来源为本地 https://localhost，
 *       不接受外部网页调用；方法内部不做任何文件路径拼接自外部输入。
 *
 * 线程：@JavascriptInterface 方法运行在 WebView 的 JavaBridge 线程，
 *       因此耗时操作必须自行切到后台线程，绝不能阻塞。
 */
public class RadioPlayerBridge {

    private static final String TAG = "RWHot";

    private final Context appCtx;
    private volatile boolean busy = false;

    RadioPlayerBridge(Context ctx) {
        this.appCtx = ctx.getApplicationContext();
    }

    // ────────────── 版本信息 ──────────────

    /**
     * APK 自身的 versionCode（不因热更而改变，用于判断是否需要新 APK）。
     * 从 PackageManager 实时读取，而非 BuildConfig：
     *   ① 本项目未开启 buildFeatures.buildConfig（AGP 8 默认关闭），该常量不存在；
     *   ② 读安装包信息更贴合语义——热更不会改变它，正是「原生版本」该有的含义。
     */
    @JavascriptInterface
    public int getAppVersionCode() {
        return nativeVersionCode();
    }

    private int nativeVersionCode() {
        try {
            PackageInfo pi = appCtx.getPackageManager().getPackageInfo(appCtx.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return (int) pi.getLongVersionCode();
            //noinspection deprecation
            return pi.versionCode;
        } catch (Exception e) {
            Log.w(TAG, "read versionCode failed", e);
            return 0;
        }
    }

    private String nativeVersionName() {
        try {
            PackageInfo pi = appCtx.getPackageManager().getPackageInfo(appCtx.getPackageName(), 0);
            return pi.versionName == null ? "" : pi.versionName;
        } catch (Exception e) {
            return "";
        }
    }

    /**
     * 更新通道域名。
     *
     * 存在意义：WebView 以本地 bundle 加载时 location.hostname 恒为 localhost，
     * 前端无法据此推断生产域；由原生给出权威值可避免误判。
     * 将来若需沙箱构建，只改此处一处即可（或按 BuildConfig 注入）。
     */
    @JavascriptInterface
    public String getUpdateHost() {
        // debug 构建指向宿主机本地服务（10.0.2.2 是 Android 模拟器对宿主机的固定映射），
        // 用于在模拟器出网受限时验证热更全链路；release 构建始终返回生产域。
        try {
            boolean debuggable = (appCtx.getApplicationInfo().flags
                    & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            if (debuggable) return "http://localhost:8899";   // 配合 adb reverse tcp:8899
        } catch (Exception e) { /* 回退生产域 */ }
        return "https://radioworkshop.ccbreeze.cloud";
    }

    /** 当前生效的热更版本号；0 = 使用内置 assets */
    @JavascriptInterface
    public int getActiveVersion() {
        return HotUpdater.activeVersion(appCtx);
    }

    // ────────────── 热更 ──────────────

    /**
     * 下载并应用热更包。签名与站内既有调用保持一致：
     *   window.RadioPlayer.downloadUpdate(url, versionCode, versionName)
     *
     * 无返回值（站内代码不接收）。进度与状态通过全局回调上报：
     *   window._onHotUpdateProgress(pct, loadedKB, totalKB)
     *   window._onHotUpdateState('unzip' | 'done' | 'error', detail)
     */
    @JavascriptInterface
    public void downloadUpdate(final String url, final int versionCode, final String versionName) {
        if (url == null || url.isEmpty()) {
            emitState("error", "url 为空");
            return;
        }
        if (busy) {
            Log.w(TAG, "downloadUpdate ignored: another task running");
            return;
        }
        busy = true;
        new Thread(() -> {
            try {
                int applied = HotUpdater.downloadAndInstall(appCtx, url, versionCode, new HotUpdater.Progress() {
                    @Override
                    public void onProgress(int pct, long loadedBytes, long totalBytes) {
                        emitProgress(pct, loadedBytes / 1024, totalBytes / 1024);
                    }

                    @Override
                    public void onState(String state, String detail) {
                        emitState(state, detail);
                    }
                });
                Log.i(TAG, "hot update applied: " + applied + " (" + versionName + ")");
                HotUpdater.pruneOld(appCtx);
                emitState("done", String.valueOf(applied));
            } catch (Exception e) {
                Log.e(TAG, "hot update failed", e);
                emitState("error", message(e));
            } finally {
                busy = false;
            }
        }, "rw-hot-update").start();
    }

    /** JS 首帧就绪心跳：清零启动计数，确认本次热更内容可正常启动 */
    @JavascriptInterface
    public void heartbeat() {
        HotUpdater.heartbeat(appCtx);
    }

    /**
     * 重启 App 使已下载的热更生效。
     *
     * 为什么必须走原生：热更目录在 MainActivity.load() 时注入 ServerPath，
     * 运行期间不会切换；网页层的 location.reload() 仍会从旧 basePath 取文件，
     * 只能重建 Activity 才会重新执行 load() 并读取新的 active 指针。
     */
    @JavascriptInterface
    public void restartApp() {
        MainActivity host = MainActivity.current();
        if (host == null) {
            Log.w(TAG, "restartApp: activity unavailable");
            return;
        }
        host.runOnUiThread(() -> {
            try {
                Intent i = new Intent(host, MainActivity.class);
                i.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
                host.startActivity(i);
                host.finish();
            } catch (Exception e) {
                Log.e(TAG, "restartApp failed", e);
            }
        });
    }

    /** 主动回滚到内置 assets（供「设置 → 恢复默认」等场景调用） */
    @JavascriptInterface
    public void rollback() {
        HotUpdater.clearActive(appCtx, "manual_rollback");
        Log.i(TAG, "manual rollback to assets");
    }

    /**
     * 设置原生侧应用名。
     *
     * 站内 index.html 启动后会调用一次（用于切语言时同步任务/通知里的应用名）。
     * 电台工坊 Activity 的 label 由 manifest 固定，无需运行时改名，
     * 故此处只做记录 —— 但**必须存在**：缺失会让页面抛出未捕获 TypeError 并中断后续初始化。
     */
    @JavascriptInterface
    public void setAppName(String name) {
        Log.i(TAG, "setAppName: " + (name == null ? "" : name));
    }

    /**
     * JS → logcat 诊断通道。
     *
     * 用途：release 包不允许 run-as / 无法附加 WebView 调试时，
     *       前端关键路径（网络失败、校验失败、状态机分支）仍需可观测。
     *       仅接收短文本，不做任何执行语义，无安全风险。
     */
    @JavascriptInterface
    public void log(String tag, String msg) {
        String t = (tag == null || tag.isEmpty()) ? "js" : tag;
        String m = (msg == null) ? "" : msg;
        if (m.length() > 800) m = m.substring(0, 800) + "…";
        Log.i("RWJS", "[" + t + "] " + m);
    }

    /** 诊断：返回热更状态快照，便于 App 内自检与问题上报 */
    @JavascriptInterface
    public String getStatus() {
        try {
            JSONObject o = new JSONObject();
            o.put("activeVersion", HotUpdater.activeVersion(appCtx));
            o.put("apkVersionCode", nativeVersionCode());
            o.put("apkVersionName", nativeVersionName());
            o.put("activeDir", HotUpdater.activeDir(appCtx));
            o.put("bootAttempts", HotUpdater.prefs(appCtx).getInt(HotUpdater.KEY_BOOT_ATTEMPTS, 0));
            o.put("lastError", HotUpdater.prefs(appCtx).getString(HotUpdater.KEY_LAST_ERROR, ""));
            return o.toString();
        } catch (Exception e) {
            return "{\"error\":\"" + message(e) + "\"}";
        }
    }

    // ────────────── 内部 ──────────────

    private void emitProgress(int pct, long loadedKB, long totalKB) {
        evalJs("window._onHotUpdateProgress&&window._onHotUpdateProgress(" + pct + "," + loadedKB + "," + totalKB + ");");
    }

    private void emitState(String state, String detail) {
        evalJs("window._onHotUpdateState&&window._onHotUpdateState(" + jsStr(state) + "," + jsStr(detail) + ");");
    }

    /** 回调注入到主 WebView；Activity 已销毁时静默失败 */
    private void evalJs(String js) {
        try {
            MainActivity host = MainActivity.current();
            if (host == null) return;
            host.runOnUiThread(() -> {
                try {
                    if (host.getBridge() != null && host.getBridge().getWebView() != null) {
                        host.getBridge().getWebView().evaluateJavascript(js, null);
                    }
                } catch (Exception e) {
                    Log.w(TAG, "evalJs failed", e);
                }
            });
        } catch (Exception e) {
            Log.w(TAG, "evalJs dispatch failed", e);
        }
    }

    /** 转义为 JS 字符串字面量（含引号、反斜杠、换行、Unicode 行分隔符） */
    private static String jsStr(String s) {
        if (s == null) return "null";
        StringBuilder sb = new StringBuilder("'");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '\\': sb.append("\\\\"); break;
                case '\'': sb.append("\\'"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                case '\u2028': sb.append("\\u2028"); break;
                case '\u2029': sb.append("\\u2029"); break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        return sb.append("'").toString();
    }

    private static String message(Exception e) {
        String m = e.getMessage();
        return (m == null || m.isEmpty()) ? e.getClass().getSimpleName() : m;
    }
}
