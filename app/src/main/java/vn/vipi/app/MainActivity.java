package vn.vipi.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.CookieHandler;
import java.net.CookiePolicy;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Enumeration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public class MainActivity extends Activity {
    private static final String START_URL = "file:///android_asset/www/index.html";
    private static final int DARK_COLOR = Color.rgb(6, 12, 20);
    private static final int NETWORK_TIMEOUT_MS = 6000;
    private static final int DISCOVERY_TIMEOUT_MS = 350;

    private WebView webView;
    private ExecutorService executor;
    private ConnectivityManager connectivityManager;
    private CookieManager cookieManager;
    private java.net.CookieManager nativeCookieManager;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(DARK_COLOR);
        getWindow().setNavigationBarColor(DARK_COLOR);
        getWindow().getDecorView().setBackgroundColor(DARK_COLOR);

        executor = Executors.newCachedThreadPool();
        connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);

        webView = new WebView(this);
        webView.setBackgroundColor(DARK_COLOR);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient());
        configureCookies();
        webView.addJavascriptInterface(new NativeBridge(), "ViPiNative");
        setContentView(webView);
        webView.loadUrl(START_URL);
    }

    private void configureCookies() {
        try {
            cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);
            nativeCookieManager = new java.net.CookieManager(null, CookiePolicy.ACCEPT_ALL);
            CookieHandler.setDefault(nativeCookieManager);
        } catch (Exception ignored) {
            cookieManager = null;
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        try { if (cookieManager != null) cookieManager.flush(); } catch (Exception ignored) { }
    }

    @Override
    protected void onPause() {
        try { if (cookieManager != null) cookieManager.flush(); } catch (Exception ignored) { }
        super.onPause();
    }

    @Override
    public void onBackPressed() {
        try {
            if (webView != null && webView.canGoBack()) {
                webView.goBack();
                return;
            }
        } catch (Exception ignored) { }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        try {
            if (webView != null) {
                webView.removeJavascriptInterface("ViPiNative");
                webView.destroy();
                webView = null;
            }
        } catch (Exception ignored) { }
        try {
            if (executor != null) executor.shutdownNow();
        } catch (Exception ignored) { }
        super.onDestroy();
    }

    private final class NativeBridge {
        @JavascriptInterface
        public String getPref(String key, String def) {
            try {
                return getSharedPreferences("vipi_prefs", MODE_PRIVATE).getString(key, def);
            } catch (Exception e) {
                return def;
            }
        }

        @JavascriptInterface
        public boolean setPref(String key, String val) {
            try {
                return getSharedPreferences("vipi_prefs", MODE_PRIVATE).edit().putString(key, val).commit();
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean openWifiSettings() {
            return launchIntent(new Intent(Settings.ACTION_WIFI_SETTINGS));
        }

        @JavascriptInterface
        public boolean openExternalUrl(String url) {
            try {
                if (url == null || url.trim().isEmpty()) return false;
                Intent intent = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url));
                return launchIntent(intent);
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean bindWifiForProvisioning() {
            try {
                if (connectivityManager == null) return false;
                Network[] networks = connectivityManager.getAllNetworks();
                if (networks == null) return false;
                for (Network network : networks) {
                    NetworkCapabilities caps = connectivityManager.getNetworkCapabilities(network);
                    if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                        return connectivityManager.bindProcessToNetwork(network);
                    }
                }
            } catch (Exception ignored) { }
            return false;
        }

        @JavascriptInterface
        public boolean unbindNetwork() {
            try {
                return connectivityManager != null && connectivityManager.bindProcessToNetwork(null);
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String getDeviceWifiIp() {
            return getWifiIpv4();
        }

        @JavascriptInterface
        public void discoverServer(final String callbackName) {
            try {
                if (executor == null || executor.isShutdown()) return;
                executor.execute(() -> {
                    JSONArray results = new JSONArray();
                    String localIp = getWifiIpv4();
                    String prefix = subnetPrefix(localIp);
                    if (prefix != null) {
                        ExecutorService pool = Executors.newFixedThreadPool(32);
                        java.util.concurrent.CompletionService<JSONObject> completion =
                                new java.util.concurrent.ExecutorCompletionService<>(pool);
                        int submitted = 0;
                        try {
                            for (int i = 1; i <= 254; i++) {
                                final String ip = prefix + i;
                                if (ip.equals(localIp)) continue;
                                completion.submit(() -> probeServer(ip));
                                submitted++;
                            }
                            for (int i = 0; i < submitted; i++) {
                                try {
                                    JSONObject found = completion.take().get();
                                    if (found != null) results.put(found);
                                } catch (Exception ignored) { }
                            }
                        } catch (Exception ignored) {
                        } finally {
                            pool.shutdownNow();
                            try { pool.awaitTermination(100, TimeUnit.MILLISECONDS); } catch (Exception ignored) { }
                        }
                    }
                    final String json = results.toString();
                    postJavascript(callbackName, json);
                });
            } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public void httpRequest(final String reqId, final String method, final String url,
                                final String contentType, final String body, final String callbackName) {
            try {
                if (executor == null || executor.isShutdown()) return;
                executor.execute(() -> performHttpRequest(reqId, method, url, contentType, body, callbackName));
            } catch (Exception ignored) { }
        }
    }

    private boolean launchIntent(Intent intent) {
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private JSONObject probeServer(String ip) {
        HttpURLConnection connection = null;
        try {
            URL url = new URL("http://" + ip + ":8191/v1/status");
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(DISCOVERY_TIMEOUT_MS);
            connection.setReadTimeout(DISCOVERY_TIMEOUT_MS);
            connection.setUseCaches(false);
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) return null;
            JSONObject data = new JSONObject(readStream(connection.getInputStream()));
            JSONObject server = new JSONObject();
            server.put("ip", ip);
            server.put("name", firstValue(data, "name", "server", "server_name", "hostname"));
            server.put("version", firstValue(data, "version", "server_version", "protocol"));
            server.put("devices_online", firstNumber(data, "devices_online", "online", "online_devices"));
            return server;
        } catch (Exception e) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String firstValue(JSONObject object, String... keys) {
        for (String key : keys) {
            Object value = object.opt(key);
            if (value != null && value != JSONObject.NULL) return String.valueOf(value);
        }
        return "";
    }

    private static int firstNumber(JSONObject object, String... keys) {
        for (String key : keys) {
            Object value = object.opt(key);
            if (value instanceof Number) return ((Number) value).intValue();
            if (value != null) {
                try { return Integer.parseInt(String.valueOf(value)); } catch (Exception ignored) { }
            }
        }
        return 0;
    }

    private String getWifiIpv4() {
        try {
            if (connectivityManager != null) {
                Network active = connectivityManager.getActiveNetwork();
                if (active != null) {
                    NetworkCapabilities caps = connectivityManager.getNetworkCapabilities(active);
                    if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                        String address = ipv4FromLink(connectivityManager.getLinkProperties(active));
                        if (!address.isEmpty()) return address;
                    }
                }
            }
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces != null && interfaces.hasMoreElements()) {
                NetworkInterface networkInterface = interfaces.nextElement();
                if (!networkInterface.isUp() || networkInterface.isLoopback()) continue;
                String name = networkInterface.getName().toLowerCase(java.util.Locale.US);
                if (!(name.startsWith("wlan") || name.startsWith("wifi"))) continue;
                Enumeration<InetAddress> addresses = networkInterface.getInetAddresses();
                while (addresses.hasMoreElements()) {
                    InetAddress address = addresses.nextElement();
                    if (address instanceof Inet4Address && !address.isLoopbackAddress()) return address.getHostAddress();
                }
            }
        } catch (Exception ignored) { }
        return "";
    }

    private static String ipv4FromLink(LinkProperties properties) {
        try {
            if (properties == null) return "";
            List<android.net.LinkAddress> addresses = properties.getLinkAddresses();
            for (android.net.LinkAddress linkAddress : addresses) {
                InetAddress address = linkAddress.getAddress();
                if (address instanceof Inet4Address && !address.isLoopbackAddress()) return address.getHostAddress();
            }
        } catch (Exception ignored) { }
        return "";
    }

    private static String subnetPrefix(String ip) {
        if (ip == null) return null;
        String[] parts = ip.split("\\.");
        if (parts.length != 4) return null;
        return parts[0] + "." + parts[1] + "." + parts[2] + ".";
    }

    private void performHttpRequest(String reqId, String method, String urlString,
                                    String contentType, String body, String callbackName) {
        HttpURLConnection connection = null;
        int status = 0;
        String responseBody = "";
        String error = "";
        try {
            if (method == null) throw new IllegalArgumentException("Missing HTTP method");
            String verb = method.trim().toUpperCase(java.util.Locale.US);
            if (!("GET".equals(verb) || "POST".equals(verb) || "PUT".equals(verb) || "DELETE".equals(verb))) {
                throw new IllegalArgumentException("Unsupported HTTP method");
            }
            URL url = new URL(urlString);
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod(verb);
            connection.setConnectTimeout(NETWORK_TIMEOUT_MS);
            connection.setReadTimeout(NETWORK_TIMEOUT_MS);
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);
            connection.setDoInput(true);
            CookieManager webCookies = cookieManager;
            if (webCookies != null) {
                String webCookie = webCookies.getCookie(urlString);
                if (webCookie != null && !webCookie.isEmpty()) connection.setRequestProperty("Cookie", webCookie);
            }
            if (contentType != null && !contentType.trim().isEmpty()) {
                connection.setRequestProperty("Content-Type", contentType);
            }
            if (body != null && !body.isEmpty() && ("POST".equals(verb) || "PUT".equals(verb) || "DELETE".equals(verb))) {
                connection.setDoOutput(true);
                byte[] payload = body.getBytes(StandardCharsets.UTF_8);
                connection.setFixedLengthStreamingMode(payload.length);
                try (java.io.OutputStream output = connection.getOutputStream()) {
                    output.write(payload);
                    output.flush();
                }
            }
            status = connection.getResponseCode();
            syncResponseCookies(urlString, connection.getHeaderFields());
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            if (stream != null) responseBody = readStream(stream);
        } catch (Exception e) {
            error = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
        } finally {
            if (connection != null) {
                try { connection.disconnect(); } catch (Exception ignored) { }
            }
        }

        JSONObject result = new JSONObject();
        try {
            result.put("reqId", reqId == null ? "" : reqId);
            result.put("status", status);
            result.put("ok", error.isEmpty() && status >= 200 && status < 300);
            result.put("body", responseBody);
            result.put("error", error);
        } catch (JSONException ignored) { }
        postJavascript(callbackName, result.toString());
    }

    private static String readStream(InputStream input) throws Exception {
        StringBuilder result = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
            char[] buffer = new char[4096];
            int count;
            while ((count = reader.read(buffer)) != -1) result.append(buffer, 0, count);
        }
        return result.toString();
    }

    private void syncResponseCookies(String urlString, java.util.Map<String, List<String>> headers) {
        try {
            if (headers == null) return;
            List<String> setCookies = headers.get("Set-Cookie");
            if (setCookies == null) {
                for (java.util.Map.Entry<String, List<String>> entry : headers.entrySet()) {
                    if (entry.getKey() != null && "set-cookie".equalsIgnoreCase(entry.getKey())) {
                        setCookies = entry.getValue();
                        break;
                    }
                }
            }
            if (setCookies == null) return;
            if (nativeCookieManager != null) {
                java.util.Map<String, List<String>> cookieHeaders = new java.util.HashMap<>();
                cookieHeaders.put("Set-Cookie", setCookies);
                nativeCookieManager.put(new URL(urlString).toURI(), cookieHeaders);
            }
            final CookieManager webCookies = cookieManager;
            if (webCookies != null) {
                for (String cookie : setCookies) {
                    if (cookie == null) continue;
                    runOnUiThread(() -> {
                        try { webCookies.setCookie(urlString, cookie); } catch (Exception ignored) { }
                    });
                }
            }
        } catch (Exception ignored) { }
    }

    private void postJavascript(String callbackName, String json) {
        try {
            if (webView == null || callbackName == null || !callbackName.matches("[A-Za-z_$][A-Za-z0-9_$.]*")) return;
            final String script = callbackName + "(" + json + ")";
            runOnUiThread(() -> {
                try {
                    if (webView != null) webView.evaluateJavascript(script, null);
                } catch (Exception ignored) { }
            });
        } catch (Exception ignored) { }
    }
}
