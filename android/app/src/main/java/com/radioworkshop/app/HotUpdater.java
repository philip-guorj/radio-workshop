package com.radioworkshop.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 热更核心：下载 → 验签 → 校验 → 原子落盘 → 切换 → 回滚。
 *
 * 安全模型（重要）：
 *   热更等于「服务端可下发任意 JS」，即事实上的远程代码执行能力。
 *   因此仅依赖 HTTPS 不足，必须做本地验签：
 *     - ZIP 内必须含 manifest.json 与 manifest.sig（base64）
 *     - manifest.sig 是用内置公钥对应的私钥，对 manifest.json **原始字节**的 ECDSA-P256-SHA256 签名
 *     - manifest.json 内 versionCode 必须 > 当前已应用版本（防回放旧包）
 *     - manifest.json 内 files 给出每个文件的 sha256，解压后逐文件比对（防篡改）
 *   任一环节失败即整包丢弃，绝不落盘生效。
 *
 * 密钥：算法选 ECDSA P-256（SHA256withECDSA）。不用 Ed25519 是因为
 *        其 Android 平台实现要求 API 33+，本项目 minSdk=22。
 *
 * 目录布局（全部在 App 私有目录，其他应用不可读写）：
 *   filesDir/hot/<versionCode>/            已应用的内容
 *   filesDir/hot/<versionCode>.tmp/        解压中的临时目录（成功后原子 rename）
 *   filesDir/hot/<versionCode>.zip         下载缓存（校验后删除）
 *   SharedPreferences: rw_hot / active_version / boot_attempts
 *
 * 回滚：每次以热更内容启动时 boot_attempts+1；JS 首帧就绪后调用 heartbeat() 清零。
 *       若连续 FAIL_THRESHOLD 次启动都没能心跳（说明新内容起不来），自动清除 active，
 *       回落 APK 内置 assets，保证「热更坏包不会把 App 变砖」。
 */
public final class HotUpdater {

    private static final String TAG = "RWHot";

    static final String PREFS = "rw_hot";
    static final String KEY_ACTIVE = "active_version";
    static final String KEY_BOOT_ATTEMPTS = "boot_attempts";
    static final String KEY_LAST_ERROR = "last_error";

    private static final String HOT_DIR_NAME = "hot";
    // 注意：不能叫 manifest.json —— www 根目录已有 PWA 的 manifest.json，同名会互相覆盖
    private static final String MANIFEST = "hot-manifest.json";
    private static final String MANIFEST_SIG = "hot-manifest.sig";

    /** 连续多少次启动未收到心跳即判定坏包并回滚 */
    private static final int FAIL_THRESHOLD = 3;

    private HotUpdater() {}

    // ─────────────────────────── 路径与状态 ───────────────────────────

    static File hotRoot(Context ctx) {
        File d = new File(ctx.getFilesDir(), HOT_DIR_NAME);
        if (!d.exists()) d.mkdirs();
        return d;
    }

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** 当前生效的热更版本号；0 表示使用内置 assets */
    public static int activeVersion(Context ctx) {
        return prefs(ctx).getInt(KEY_ACTIVE, 0);
    }

    /**
     * 返回可用于加载的目录；若目录缺失/不完整则返回 null（调用方回落 assets）。
     * 这里只做存在性检查，完整性在下载阶段已校验过。
     */
    public static String activeDir(Context ctx) {
        int v = activeVersion(ctx);
        if (v <= 0) return null;
        File dir = new File(hotRoot(ctx), String.valueOf(v));
        File idx = new File(dir, "index.html");
        if (!dir.isDirectory() || !idx.isFile() || idx.length() <= 0) {
            Log.w(TAG, "active dir invalid, fallback to assets: " + dir.getAbsolutePath());
            clearActive(ctx, "active_dir_missing");
            return null;
        }
        return dir.getAbsolutePath();
    }

    static void clearActive(Context ctx, String reason) {
        SharedPreferences.Editor e = prefs(ctx).edit();
        e.remove(KEY_ACTIVE);
        e.remove(KEY_BOOT_ATTEMPTS);
        if (reason != null) e.putString(KEY_LAST_ERROR, reason);
        e.apply();
    }

    /**
     * 启动计数 +1。若超过阈值则回滚。
     * 返回 true 表示发生了回滚（调用方应改用 assets 加载）。
     */
    static boolean noteBootAndMaybeRollback(Context ctx) {
        int active = activeVersion(ctx);
        if (active <= 0) return false;
        SharedPreferences p = prefs(ctx);
        int attempts = p.getInt(KEY_BOOT_ATTEMPTS, 0) + 1;
        if (attempts > FAIL_THRESHOLD) {
            Log.w(TAG, "rollback: " + attempts + " boots without heartbeat, version=" + active);
            clearActive(ctx, "no_heartbeat_" + attempts);
            return true;
        }
        p.edit().putInt(KEY_BOOT_ATTEMPTS, attempts).apply();
        return false;
    }

    /** JS 首帧就绪：清零启动计数 */
    public static void heartbeat(Context ctx) {
        prefs(ctx).edit().putInt(KEY_BOOT_ATTEMPTS, 0).remove(KEY_LAST_ERROR).apply();
    }

    // ─────────────────────────── 下载与安装 ───────────────────────────

    /** 进度回调 */
    interface Progress {
        void onProgress(int pct, long loadedBytes, long totalBytes);
        void onState(String state, String detail);
    }

    /**
     * 下载并安装一个热更包。阻塞方法，调用方须在后台线程执行。
     *
     * @return 安装后的 versionCode
     * @throws Exception 任一校验失败
     */
    static int downloadAndInstall(Context ctx, String url, int expectCode, Progress cb) throws Exception {
        File root = hotRoot(ctx);
        File zipFile = new File(root, expectCode + ".zip");
        File tmpDir = new File(root, expectCode + ".tmp");
        File finalDir = new File(root, String.valueOf(expectCode));

        // 任何一步失败都必须清理临时产物：
        // 校验失败的包通常已解压出数十 MB 甚至更多，残留在私有目录会持续占用空间，
        // 且下次重试会覆盖同名文件、误导排查（曾见 57.tmp / 57.zip 残留）。
        boolean ok = false;
        try {
            // 1) 下载
            download(url, zipFile, cb);

            // 2) 校验并解压到临时目录
            cb.onState("unzip", null);
            if (tmpDir.exists()) deleteRecursive(tmpDir);
            if (!tmpDir.mkdirs()) throw new IOException("无法创建临时目录");

            int manifestCode = verifyAndExtract(ctx, zipFile, tmpDir, expectCode);

            // 3) 原子切换
            if (finalDir.exists()) deleteRecursive(finalDir);
            if (!tmpDir.renameTo(finalDir)) {
                throw new IOException("目录切换失败");
            }

            // 4) 写生效指针
            prefs(ctx).edit()
                    .putInt(KEY_ACTIVE, manifestCode)
                    .putInt(KEY_BOOT_ATTEMPTS, 0)
                    .remove(KEY_LAST_ERROR)
                    .apply();
            ok = true;
            return manifestCode;
        } finally {
            if (!ok) {
                deleteRecursive(tmpDir);
                //noinspection ResultOfMethodCallIgnored
                zipFile.delete();
                Log.w(TAG, "install failed, cleaned temp artifacts");
            } else {
                //noinspection ResultOfMethodCallIgnored
                zipFile.delete();
            }
        }

    }

    private static void download(String url, File dst, Progress cb) throws IOException {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("Accept", "application/zip");
            // 不使用 gzip 压缩传输：zip 已压缩，且需要准确的总字节数做进度
            conn.setRequestProperty("Accept-Encoding", "identity");
            conn.connect();

            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                throw new IOException("HTTP " + code);
            }
            long total = conn.getContentLengthLong();
            // 合理性下限：完整 www 包不可能只有几 KB，明显异常时提前失败，避免拿半截文件去验签
            if (total > 0 && total < 8 * 1024) {
                throw new IOException("包体积异常: " + total + " bytes");
            }

            InputStream in = conn.getInputStream();
            OutputStream out = new FileOutputStream(dst);
            byte[] buf = new byte[32 * 1024];
            long loaded = 0;
            int lastPct = -1;
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                loaded += n;
                if (total > 0) {
                    int pct = (int) (loaded * 100 / total);
                    if (pct != lastPct) {
                        lastPct = pct;
                        cb.onProgress(pct, loaded, total);
                    }
                } else {
                    cb.onProgress(-1, loaded, 0);
                }
            }
            out.flush();
            out.close();
            in.close();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /**
     * 验签 + 解压 + 逐文件校验。
     *
     * @return manifest 中的 versionCode
     */
    private static int verifyAndExtract(Context ctx, File zipFile, File tmpDir, int expectCode) throws Exception {
        Map<String, byte[]> small = new HashMap<>();   // manifest、签名等小文件先读进内存
        long totalUnzipped = 0;
        final long MAX_UNZIPPED = 200L * 1024 * 1024;

        // 第一遍：只取 manifest 与签名
        try (ZipInputStream zis = new ZipInputStream(new FileInputStream(zipFile))) {
            ZipEntry e;
            while ((e = zis.getNextEntry()) != null) {
                String name = safeName(e.getName());
                if (name == null) throw new SecurityException("非法路径: " + e.getName());
                if (MANIFEST.equals(name) || MANIFEST_SIG.equals(name)) {
                    small.put(name, readAll(zis, 1024 * 1024));
                }
            }
        }
        byte[] manifestBytes = small.get(MANIFEST);
        byte[] sigBytes = small.get(MANIFEST_SIG);
        if (manifestBytes == null || sigBytes == null) {
            throw new SecurityException("缺少 manifest.json 或 manifest.sig");
        }

        // 验签：签名覆盖 manifest.json 原始字节
        if (!verifySignature(ctx, manifestBytes, sigBytes)) {
            throw new SecurityException("签名校验失败");
        }

        JSONObject m = new JSONObject(new String(manifestBytes, "UTF-8"));
        int code = m.optInt("versionCode", 0);
        if (code <= 0) throw new SecurityException("manifest.versionCode 无效");
        if (expectCode > 0 && code != expectCode) {
            throw new SecurityException("版本号不一致: manifest=" + code + " 期望=" + expectCode);
        }
        // 防降级/防回放：不得低于或等于当前生效版本
        int current = activeVersion(ctx);
        if (code <= current) {
            throw new SecurityException("拒绝降级: 包=" + code + " 当前=" + current);
        }

        JSONObject files = m.optJSONObject("files");
        if (files == null || files.length() == 0) throw new SecurityException("manifest.files 缺失");
        Map<String, String> expected = new HashMap<>();
        for (java.util.Iterator<String> it = files.keys(); it.hasNext(); ) {
            String k = it.next();
            expected.put(k, files.optString(k, ""));
        }

        // 第二遍：完整解压（不做路径穿越、限制总大小），再逐文件校验
        int count = 0;
        try (ZipInputStream zis = new ZipInputStream(new FileInputStream(zipFile))) {
            ZipEntry e;
            while ((e = zis.getNextEntry()) != null) {
                String name = safeName(e.getName());
                if (name == null) throw new SecurityException("非法路径: " + e.getName());
                if (e.isDirectory()) continue;
                File out = new File(tmpDir, name);
                File parent = out.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) {
                    throw new IOException("无法创建目录: " + parent);
                }
                long len = copy(zis, out);
                totalUnzipped += len;
                if (totalUnzipped > MAX_UNZIPPED) throw new SecurityException("解压体积超限");
                count++;
            }
        }
        if (count == 0) throw new SecurityException("包内容为空");

        // 逐文件 sha256 比对：manifest 里列的文件必须全部存在且一致
        for (Map.Entry<String, String> en : expected.entrySet()) {
            String rel = en.getKey();
            String want = en.getValue();
            File f = new File(tmpDir, rel);
            if (!f.isFile()) throw new SecurityException("缺少文件: " + rel);
            String got = Sha256.of(f);
            if (!got.equalsIgnoreCase(want)) {
                throw new SecurityException("文件校验失败: " + rel);
            }
        }
        // 入口文件必须在，否则加载即白屏
        if (!new File(tmpDir, "index.html").isFile()) {
            throw new SecurityException("缺少 index.html");
        }

        return code;
    }

    /** 规范化并拒绝路径穿越 */
    private static String safeName(String raw) {
        if (raw == null) return null;
        String n = raw.replace('\\', '/');
        while (n.startsWith("./")) n = n.substring(2);
        if (n.startsWith("/")) return null;
        if (n.contains("../") || n.equals("..")) return null;
        return n;
    }

    private static byte[] readAll(InputStream in, int max) throws IOException {
        java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
            bos.write(buf, 0, n);
            if (bos.size() > max) throw new IOException("文件过大");
        }
        return bos.toByteArray();
    }

    private static long copy(InputStream in, File dst) throws IOException {
        long total = 0;
        try (OutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[32 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                total += n;
            }
        }
        return total;
    }

    private static boolean verifySignature(Context ctx, byte[] data, byte[] sig) {
        try {
            PublicKey pub = loadPublicKey(ctx);
            if (pub == null) {
                Log.e(TAG, "公钥缺失，拒绝热更");
                return false;
            }
            Signature s = Signature.getInstance("SHA256withECDSA");
            s.initVerify(pub);
            s.update(data);
            return s.verify(sig);
        } catch (Exception e) {
            Log.e(TAG, "验签异常", e);
            return false;
        }
    }

    private static PublicKey loadPublicKey(Context ctx) {
        InputStream in = null;
        try {
            in = ctx.getAssets().open("hot_pub.pem");
            byte[] raw = readAll(in, 64 * 1024);
            String pem = new String(raw, "UTF-8")
                    .replace("-----BEGIN PUBLIC KEY-----", "")
                    .replace("-----END PUBLIC KEY-----", "")
                    .replaceAll("\\s", "");
            byte[] der = android.util.Base64.decode(pem, android.util.Base64.DEFAULT);
            return KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(der));
        } catch (Exception e) {
            Log.e(TAG, "读取公钥失败", e);
            return null;
        } finally {
            if (in != null) try { in.close(); } catch (IOException ignored) {}
        }
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteRecursive(k);
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    /** 清理历史版本目录，只保留当前生效版本 */
    static void pruneOld(Context ctx) {
        File root = hotRoot(ctx);
        int active = activeVersion(ctx);
        File[] kids = root.listFiles();
        if (kids == null) return;
        for (File k : kids) {
            String n = k.getName();
            if (n.equals(String.valueOf(active))) continue;
            if (n.endsWith(".tmp") || n.endsWith(".zip")) {
                deleteRecursive(k);
            }
        }
    }
}
