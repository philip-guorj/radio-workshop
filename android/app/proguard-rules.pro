# 电台工坊 ProGuard / R8 规则
# Capacitor 核心 + @CapacitorPlugin 插件的 keep 由各 aar 的 consumer ProGuard
#（capacitor.aar 的 ProGuard.txt）自动带入；这里只补 native 绑定与本 App 专属。

# ===== 1. SQLCipher native 绑定（net.zetetic:android-database-sqlcipher:4.5.3）=====
# libsqlcipher.so 的 JNI 入口在 net.sqlcipher.database.*（loadLibrary + native 方法）。
# R8 若改名 → 装包后首次开库 UnsatisfiedLinkError / ClassNotFoundException，整包保留。
-keep class net.sqlcipher.** { *; }
-dontwarn net.sqlcipher.**

# 所有 native 方法签名保持不被改（防 R8 把 native 方法名摇没）
-keepclassmembers class * {
    native <methods>;
}

# ===== 2. capacitor-community-sqlite 插件（包名 ...database.sqlite）=====
# 内部 Database / UtilsSQLCipher 走 native 加密路径，整包保留最稳（类不多，影响可忽略）。
-keep class com.getcapacitor.community.database.sqlite.** { *; }
-dontwarn com.getcapacitor.community.database.sqlite.**

# ===== 3. 本 App 主 Activity =====
-keep class com.radioworkshop.app.MainActivity { *; }
-keep class com.radioworkshop.app.R$* { *; }

# ===== 4. 通用保留（WebView/JS 桥 + 资源引用）=====
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# ===== 5. 编译期降噪（不影响运行时）=====
-dontwarn java.lang.invoke.**
-dontwarn org.jetbrains.annotations.**

# R8 报 Missing class：sqlcipher 传递依赖 com.google.crypto.tink 的字节码引用了
# 一批「仅编译期」注解（errorprone / javax.annotation），运行时并不使用。
# 加 dontwarn 抑制（AGP 自动生成的 missing_rules.txt 内容即这几条）。
-dontwarn com.google.errorprone.annotations.CanIgnoreReturnValue
-dontwarn com.google.errorprone.annotations.CheckReturnValue
-dontwarn com.google.errorprone.annotations.Immutable
-dontwarn com.google.errorprone.annotations.RestrictedApi
-dontwarn javax.annotation.Nullable
-dontwarn javax.annotation.concurrent.GuardedBy
