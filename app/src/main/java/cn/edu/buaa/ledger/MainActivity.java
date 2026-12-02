package cn.edu.buaa.ledger;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.webkit.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import org.json.*;

public final class MainActivity extends Activity {
    private static final int IMPORT = 31, EXPORT = 32;
    private WebView web;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private boolean loaded;
    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        BillAlarm.channel(this);
        web = new WebView(this);
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0)
            WebView.setWebContentsDebuggingEnabled(true);
        web.setOnApplyWindowInsetsListener((v, i) -> {
            v.setPadding(i.getSystemWindowInsetLeft(), i.getSystemWindowInsetTop(),
                i.getSystemWindowInsetRight(), i.getSystemWindowInsetBottom());
            return i.consumeSystemWindowInsets();
        });
        setContentView(web);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) {
                return true;
            }
            @Override
            public void onPageFinished(WebView w, String url) {
                loaded = true;
                openIntent(getIntent());
            }
        });
        web.addJavascriptInterface(new Native(), "Ledger");
        web.loadUrl("file:///android_asset/index.html");
    }
    private void openIntent(Intent i) {
        if (i != null && "bills".equals(i.getAction())) {
            js("showPage('bills')");
            i.setAction(null);
        }
    }
    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        if (loaded)
            openIntent(i);
    }
    @Override
    protected void onResume() {
        super.onResume();
        String state = BillAlarm.prefs(this).getString("state", "{}");
        BillAlarm.reconcile(this, "{}", state);
        if (loaded)
            js("permissionStatus()");
    }
    private void js(String script) {
        runOnUiThread(() -> {
            if (!isDestroyed() && !isFinishing())
                web.evaluateJavascript(script, null);
        });
    }
    private void message(String s) {
        js("notifyUser(" + JSONObject.quote(s) + ")");
    }
    private static String read(InputStream in, int limit) throws IOException {
        try (InputStream input = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] chunk = new byte[8192];
            int n;
            while ((n = input.read(chunk)) != -1) {
                if (out.size() + n > limit)
                    throw new IOException("文件或响应过大");
                out.write(chunk, 0, n);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }
    public final class Native {
        @JavascriptInterface
        public String readState() {
            return BillAlarm.prefs(MainActivity.this).getString("state", "{}");
        }
        @JavascriptInterface
        public boolean save(String state) {
            synchronized (BillAlarm.class) {
                String old = readState();
                try {
                    new JSONObject(state).getJSONArray("bills");
                } catch (JSONException e) {
                    return false;
                }
                if (!BillAlarm.prefs(MainActivity.this).edit().putString("state", state).commit())
                    return false;
                BillAlarm.reconcile(MainActivity.this, old, state);
                return true;
            }
        }
        @JavascriptInterface
        public boolean canNotify() {
            return BillAlarm.notifications(MainActivity.this);
        }
        @JavascriptInterface
        public boolean canExact() {
            return BillAlarm.exact(MainActivity.this);
        }
        @JavascriptInterface
        public void enableNotifications() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33
                    && checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                        != PackageManager.PERMISSION_GRANTED
                    && (!BillAlarm.prefs(MainActivity.this).getBoolean("asked", false)
                        || shouldShowRequestPermissionRationale(
                            "android.permission.POST_NOTIFICATIONS"))) {
                    BillAlarm.prefs(MainActivity.this).edit().putBoolean("asked", true).apply();
                    requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 45);
                } else
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getPackageName())));
            });
        }
        @JavascriptInterface
        public void enableExact() {
            if (Build.VERSION.SDK_INT >= 31)
                runOnUiThread(() -> {
                    try {
                        startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            Uri.parse("package:" + getPackageName())));
                    } catch (ActivityNotFoundException e) {
                        message("请在系统设置中允许闹钟和提醒。");
                    }
                });
        }
        @JavascriptInterface
        public void file(boolean export, String csv) {
            runOnUiThread(() -> {
                Intent picker = new Intent(
                    export ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
                picker.addCategory(Intent.CATEGORY_OPENABLE);
                picker.setType(export ? "text/csv" : "*/*");
                if (export) {
                    picker.putExtra(Intent.EXTRA_TITLE, "校园账目.csv");
                    BillAlarm.prefs(MainActivity.this).edit().putString("export", csv).apply();
                }
                try {
                    startActivityForResult(picker, export ? EXPORT : IMPORT);
                } catch (ActivityNotFoundException e) {
                    message("设备缺少系统文件选择器。");
                }
            });
        }
        @JavascriptInterface
        public void review(String endpoint, String key, String model, String facts) {
            io.submit(() -> {
                HttpURLConnection connection = null;
                try {
                    URL url = new URL(endpoint);
                    if (!url.getProtocol().equals("https") || url.getUserInfo() != null)
                        throw new IOException("接口需要 HTTPS 地址");
                    connection = (HttpURLConnection) url.openConnection();
                    connection.setInstanceFollowRedirects(false);
                    connection.setRequestMethod("POST");
                    connection.setDoOutput(true);
                    connection.setConnectTimeout(10000);
                    connection.setReadTimeout(75000);
                    connection.setRequestProperty("Content-Type", "application/json");
                    if (!key.isEmpty())
                        connection.setRequestProperty("Authorization", "Bearer " + key);
                    JSONArray messages =
                        new JSONArray()
                            .put(
                                new JSONObject()
                                    .put("role", "system")
                                    .put("content",
                                        "你是校园记账助手。仅根据给出的当月汇总写简短中文月度回顾和具体的下月预算调整建议。不要猜测商家、单笔交易、消费动机或未提供的数据。区分事实与建议。每段引用对应的统计编号如 [S1]。直接输出可编辑的纯文本。"))
                            .put(new JSONObject().put("role", "user").put("content", facts));
                    byte[] data = new JSONObject()
                                      .put("model", model)
                                      .put("max_tokens", 900)
                                      .put("messages", messages)
                                      .toString()
                                      .getBytes(StandardCharsets.UTF_8);
                    try (OutputStream out = connection.getOutputStream()) {
                        out.write(data);
                    }
                    int status = connection.getResponseCode();
                    if (status / 100 != 2)
                        throw new IOException(
                            "模型接口返回 HTTP " + status + "，请核对 URL、密钥、模型名和额度。");
                    JSONObject choice =
                        new JSONObject(read(connection.getInputStream(), 1024 * 1024))
                            .getJSONArray("choices")
                            .getJSONObject(0);
                    String content = choice.getJSONObject("message").getString("content").trim();
                    if (content.isEmpty() || "length".equals(choice.optString("finish_reason")))
                        throw new IOException("回复不完整，请重试。");
                    js("reviewDone(" + JSONObject.quote(content) + ",'')");
                } catch (Exception e) {
                    String msg = e instanceof IOException && e.getMessage() != null
                            && e.getMessage().startsWith("模型接口")
                        ? e.getMessage()
                        : "模型调用失败或回复不完整，请检查网络和接口设置后重试。";
                    js("reviewDone(''," + JSONObject.quote(msg) + ")");
                } finally {
                    if (connection != null)
                        connection.disconnect();
                }
            });
        }
    }
    @Override
    public void onRequestPermissionsResult(int r, String[] p, int[] g) {
        super.onRequestPermissionsResult(r, p, g);
        if (loaded)
            js("permissionStatus()");
        BillAlarm.reconcile(this, "{}", new Native().readState());
    }
    @Override
    protected void onActivityResult(int req, int code, Intent intent) {
        super.onActivityResult(req, code, intent);
        if (code != RESULT_OK || intent == null || intent.getData() == null)
            return;
        Uri uri = intent.getData();
        io.submit(() -> {
            try {
                if (req == IMPORT) {
                    String data = read(getContentResolver().openInputStream(uri), 3 * 1024 * 1024);
                    js("importCSV(" + JSONObject.quote(data) + ")");
                }
                if (req == EXPORT) {
                    String csv = BillAlarm.prefs(this).getString("export", "");
                    try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                        out.write(csv.getBytes(StandardCharsets.UTF_8));
                    }
                    BillAlarm.prefs(this).edit().remove("export").apply();
                    message("账目已导出。");
                }
            } catch (Exception e) {
                message("文件读写失败，请使用 3 MB 以内的 UTF-8 CSV 文件。");
            }
        });
    }
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("handleBack()", s -> {
            if (!"true".equals(s))
                super.onBackPressed();
        });
    }
    @Override
    protected void onDestroy() {
        io.shutdownNow();
        web.removeJavascriptInterface("Ledger");
        web.destroy();
        super.onDestroy();
    }
}
