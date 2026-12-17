import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 用 JDK 复刻 HotUpdater.java 的核心校验逻辑，验证热更包可被客户端接受。
 *
 * 为什么这个测试有效：
 *   Android 的 Signature.getInstance("SHA256withECDSA") 由 Conscrypt(BoringSSL) 提供，
 *   与 JDK 的 SunEC 都遵循 SEC1/X9.62 标准：对同一 (公钥, 消息, 签名) 三者的有效性判定一致，
 *   且签名编码同为 ASN.1 DER。公钥同用 X.509 SubjectPublicKeyInfo。
 *   因此本测试能证明「密钥格式、签名算法、清单字段」三者与原生代码对齐。
 *
 * 它不能替代的：ServerPath 是否真的切换加载根目录、文件读取权限、返回键行为等
 * Android 运行时行为 —— 那必须在真机/模拟器上验证。
 *
 * 用法：
 *   javac -d /tmp/hvt scripts/java/HotVerifyTest.java
 *   java -cp /tmp/hvt HotVerifyTest <zip> <pub.pem>
 */
public class HotVerifyTest {

    private static final String MANIFEST = "hot-manifest.json";
    private static final String MANIFEST_SIG = "hot-manifest.sig";

    private static int pass = 0, fail = 0;

    public static void main(String[] args) throws Exception {
        String zip = args.length > 0 ? args[0] : null;
        String pub = args.length > 1 ? args[1] : System.getProperty("user.home") + "/.rw-hot/hot_pub.pem";
        if (zip == null || !new File(zip).isFile()) {
            System.err.println("用法: java HotVerifyTest <zip> <pub.pem>");
            System.exit(2);
        }

        // 1. 从 zip 取清单与签名（与 HotUpdater.verifyAndExtract 第一遍一致）
        Map<String, byte[]> small = new HashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new FileInputStream(zip))) {
            ZipEntry e;
            while ((e = zis.getNextEntry()) != null) {
                String n = e.getName();
                while (n.startsWith("./")) n = n.substring(2);
                if (MANIFEST.equals(n) || MANIFEST_SIG.equals(n)) {
                    small.put(n, readAll(zis, 1024 * 1024));
                }
            }
        }
        byte[] mf = small.get(MANIFEST);
        byte[] sig = small.get(MANIFEST_SIG);
        check(mf != null && sig != null, "zip 内取到 " + MANIFEST + " 与 " + MANIFEST_SIG,
                mf == null ? "缺清单" : (sig == null ? "缺签名" : mf.length + "B / " + sig.length + "B"));
        if (mf == null || sig == null) { finish(); return; }

        // 2. 解析公钥（与 loadPublicKey 完全一致：去 PEM 头尾 + 空白 + Base64 → X509EncodedKeySpec）
        PublicKey key = loadPublicKey(pub);
        check(key != null, "公钥可解析为 EC PublicKey", key == null ? "失败" : key.getAlgorithm());

        // 3. 验签（与 verifySignature 完全一致）
        boolean v = verify(key, mf, sig);
        check(v, "签名验证通过（SHA256withECDSA / DER）");

        // 4. 负向：篡改一字节必须失败
        byte[] bad = mf.clone();
        bad[bad.length - 2] ^= (byte) 0xFF;
        check(!verify(key, bad, sig), "负向：篡改清单后验签必须失败");

        // 5. 负向：截断签名必须失败
        byte[] cut = new byte[sig.length - 1];
        System.arraycopy(sig, 0, cut, 0, cut.length);
        check(!verify(key, mf, cut), "负向：签名被截断必须失败");

        // 6. 清单字段
        String json = new String(mf, StandardCharsets.UTF_8);
        int code = intField(json, "versionCode");
        check(code > 0, "versionCode > 0", String.valueOf(code));
        int fileCount = countFiles(json);
        check(fileCount > 0, "files 条目非空", fileCount + " 个");

        // 7. 逐文件 sha256（与 verifyAndExtract 第二遍一致）
        Map<String, String> expected = parseFiles(json);
        File tmp = Files.createTempDirectory("hvt").toFile();
        try (ZipInputStream zis = new ZipInputStream(new FileInputStream(zip))) {
            ZipEntry e;
            while ((e = zis.getNextEntry()) != null) {
                if (e.isDirectory()) continue;
                String n = e.getName();
                while (n.startsWith("./")) n = n.substring(2);
                File out = new File(tmp, n);
                File parent = out.getParentFile();
                if (parent != null) parent.mkdirs();
                try (java.io.OutputStream os = Files.newOutputStream(out.toPath())) {
                    byte[] buf = new byte[32768];
                    int r;
                    while ((r = zis.read(buf)) != -1) os.write(buf, 0, r);
                }
            }
        }
        int missing = 0, mismatch = 0;
        for (Map.Entry<String, String> en : expected.entrySet()) {
            File f = new File(tmp, en.getKey());
            if (!f.isFile()) { missing++; continue; }
            if (!sha256(f).equalsIgnoreCase(en.getValue())) mismatch++;
        }
        check(missing == 0, "清单所列文件全部存在", missing == 0 ? "ok" : missing + " 缺失");
        check(mismatch == 0, "全部文件 sha256 一致", mismatch == 0 ? "ok" : mismatch + " 不一致");
        check(new File(tmp, "index.html").isFile(), "含 index.html");
        deleteRecursive(tmp);

        finish();
    }

    private static boolean verify(PublicKey key, byte[] data, byte[] sig) {
        if (key == null) return false;
        try {
            Signature s = Signature.getInstance("SHA256withECDSA");
            s.initVerify(key);
            s.update(data);
            return s.verify(sig);
        } catch (Exception e) {
            return false;
        }
    }

    private static PublicKey loadPublicKey(String path) {
        try (InputStream in = new FileInputStream(path)) {
            byte[] raw = readAll(in, 64 * 1024);
            String pem = new String(raw, StandardCharsets.UTF_8)
                    .replace("-----BEGIN PUBLIC KEY-----", "")
                    .replace("-----END PUBLIC KEY-----", "")
                    .replaceAll("\\s", "");
            byte[] der = Base64.getDecoder().decode(pem);
            return KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(der));
        } catch (Exception e) {
            System.err.println("公钥解析失败: " + e);
            return null;
        }
    }

    /** 极简 JSON 字段抽取：仅用于本测试，避免引入依赖 */
    private static int intField(String json, String key) {
        Matcher m = Pattern.compile("\"" + key + "\"\\s*:\\s*(-?\\d+)").matcher(json);
        return m.find() ? Integer.parseInt(m.group(1)) : -1;
    }

    private static int countFiles(String json) {
        return parseFiles(json).size();
    }

    private static Map<String, String> parseFiles(String json) {
        Map<String, String> out = new HashMap<>();
        int i = json.indexOf("\"files\"");
        if (i < 0) return out;
        int start = json.indexOf('{', i);
        if (start < 0) return out;
        int depth = 0, end = -1;
        for (int p = start; p < json.length(); p++) {
            char c = json.charAt(p);
            if (c == '{') depth++;
            else if (c == '}') { depth--; if (depth == 0) { end = p; break; } }
        }
        if (end < 0) return out;
        String body = json.substring(start + 1, end);
        Matcher m = Pattern.compile("\"((?:[^\"\\\\]|\\\\.)*)\"\\s*:\\s*\"([0-9a-fA-F]{64})\"").matcher(body);
        while (m.find()) {
            out.put(unescape(m.group(1)), m.group(2));
        }
        return out;
    }

    private static String unescape(String s) {
        return s.replace("\\/", "/").replace("\\\\", "\\").replace("\\\"", "\"");
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) md.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    private static byte[] readAll(InputStream in, int max) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
            bos.write(buf, 0, n);
            if (bos.size() > max) throw new IOException("too large");
        }
        return bos.toByteArray();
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

    private static void check(boolean cond, String label) { check(cond, label, null); }

    private static void check(boolean cond, String label, String extra) {
        if (cond) pass++; else fail++;
        System.out.println((cond ? "✅ " : "❌ ") + label + (extra != null ? " → " + extra : ""));
    }

    private static void finish() {
        System.out.println("\n通过 " + pass + " 项，失败 " + fail + " 项");
        System.exit(fail == 0 ? 0 : 1);
    }
}
