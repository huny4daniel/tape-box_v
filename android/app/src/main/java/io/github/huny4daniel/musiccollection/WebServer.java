package io.github.huny4daniel.musiccollection;

import android.content.Context;
import android.content.res.AssetManager;
import android.os.ParcelFileDescriptor;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import fi.iki.elonen.NanoHTTPD;

/**
 * 내장 서버. 둘을 띄운다.
 * - 폰 안의 화면(WebView)용: 127.0.0.1:PORT 의 http. 폰 밖에서는 아예 닿지 않는다
 * - PC용: 모든 주소의 TLS_PORT 에 https (이 폰의 자체 서명 인증서, {@link TlsCert}). 공용 Wi-Fi에서도 오가는 내용이 보이지 않게
 * 폰 밖에서 오는 요청은 「PC에서 접속」을 켰을 때만, 그리고 PIN으로 짝을 맺은 브라우저만 받는다.
 */
public class WebServer extends NanoHTTPD {
    private static final String TAG = "WebServer";
    // 디버그 빌드는 릴리즈 앱과 함께 깔려 있어도 서로의 서버에 붙지 않도록 다른 포트를 쓴다
    // PORT는 화면(WebView)의 주소라 바꾸면 화면이 저장해 둔 값(localStorage)을 잃는다. 그대로 둔다
    public static final int PORT = BuildConfig.DEBUG ? 8643 : 8642;
    public static final int TLS_PORT = BuildConfig.DEBUG ? 8645 : 8644;
    private static final String JSON = "application/json; charset=utf-8";
    private static final String COOKIE = "mc_token";

    private final Context ctx;
    private final App app;
    private static volatile boolean remoteEnabled = false; // 두 서버가 함께 따른다
    private static int failCount = 0;    // PIN 틀린 횟수도 두 서버를 합쳐 센다
    private static long lockedUntil = 0;

    /** 폰 화면용 (127.0.0.1만) */
    public static WebServer local(App app) { return new WebServer(app, "127.0.0.1", PORT); }

    /** PC용 https (모든 주소) */
    public static WebServer secure(App app, TlsCert cert) throws Exception {
        WebServer s = new WebServer(app, null, TLS_PORT);
        s.makeSecure(cert.serverSocketFactory(), null);
        return s;
    }

    private WebServer(App app, String host, int port) {
        super(host, port);
        this.app = app;
        this.ctx = app.getApplicationContext();
    }

    public static void setRemoteEnabled(boolean on) { remoteEnabled = on; }
    public static boolean isRemoteEnabled() { return remoteEnabled; }

    // ───── 짝 맺기 ─────
    public String pin() {
        String p = app.db.get("pin", null);
        if (p == null) {
            p = String.format(Locale.ROOT, "%06d", new SecureRandom().nextInt(1_000_000));
            app.db.put("pin", p);
        }
        return p;
    }

    private List<String> tokens() {
        List<String> out = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(app.db.get("tokens", "[]"));
            for (int i = 0; i < a.length(); i++) out.add(a.getString(i));
        } catch (Exception ignored) {}
        return out;
    }

    private String newToken() {
        byte[] b = new byte[24];
        new SecureRandom().nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format(Locale.ROOT, "%02x", x));
        List<String> t = tokens();
        t.add(sb.toString());
        while (t.size() > 20) t.remove(0);
        app.db.put("tokens", new JSONArray(t).toString());
        return sb.toString();
    }

    private static boolean isLocal(IHTTPSession s) {
        String ip = s.getRemoteIpAddress();
        return ip != null && (ip.equals("127.0.0.1") || ip.equals("::1") || ip.equals("0:0:0:0:0:0:0:1") || ip.startsWith("::ffff:127."));
    }

    private boolean authorized(IHTTPSession s) {
        if (isLocal(s)) return true;
        String tok = s.getCookies().read(COOKIE);
        return tok != null && tokens().contains(tok);
    }

    /** PC가 접속할 주소들 (Wi-Fi·핫스팟의 IPv4) */
    public static List<String> urls() {
        List<String> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                String n = ni.getName().toLowerCase(Locale.ROOT);
                if (n.startsWith("rmnet") || n.startsWith("ccmni") || n.startsWith("dummy") || n.startsWith("tun")) continue; // 모바일 데이터·VPN 제외
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) out.add("https://" + a.getHostAddress() + ":" + TLS_PORT);
                }
            }
        } catch (Exception ignored) {}
        return out;
    }

    // ───── 요청 처리 ─────
    @Override
    public Response serve(IHTTPSession s) {
        try {
            if (!isLocal(s) && !remoteEnabled) return text(Response.Status.FORBIDDEN, "폰 앱에서 「PC에서 접속」을 켜 주세요.");
            String uri = s.getUri();
            if (BuildConfig.DEBUG && uri.startsWith("/__dev/")) { // 개발 서버의 고친 파일 알림 (롱 폴링)
                Response d = dev(uri, s.getQueryParameterString(), 30_000);
                return d != null ? d : text(Response.Status.SERVICE_UNAVAILABLE, "no dev server");
            }
            if (!uri.startsWith("/api/")) {
                Response d = BuildConfig.DEBUG ? dev(uri, null, 5_000) : null;
                return d != null ? d : asset(uri);
            }
            Response r = api(s, uri);
            // 상자·테이프·곡 정보·화면 상태 등을 바꿨으면 다른 기기(폰·PC) 화면이 바로 다시 읽게 알린다
            if (s.getMethod() != Method.GET && DATA_HEADS.contains(uri.substring(5).split("/", 2)[0])) {
                int st = r.getStatus() == null ? 0 : r.getStatus().getRequestStatus();
                if (st >= 200 && st < 300) app.now.dataChanged(client(s));
            }
            r.addHeader("Cache-Control", r.getMimeType() != null && r.getMimeType().startsWith("image/") ? "max-age=604800" : "no-store");
            return r;
        } catch (Exception e) {
            Log.e(TAG, "serve", e);
            return json(Response.Status.INTERNAL_ERROR, "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}");
        }
    }

    /** 바꾸면 다른 기기 화면도 다시 읽어야 하는 API (재생 동기화·가사·라이브러리 스캔은 따로 알린다) */
    private static final java.util.Set<String> DATA_HEADS = new java.util.HashSet<>(java.util.Arrays.asList(
            "prefs", "reset-records", "track", "playlists", "boxes", "dev-import", "import-playlist", "folders"));

    /** 요청을 보낸 화면 (js/api.js가 창마다 하나 만들어 붙인다). 자기가 바꾼 것으로 다시 읽지 않게 쓴다 */
    private static String client(IHTTPSession s) {
        String c = s.getHeaders().get("x-client");
        return c == null ? "" : c;
    }

    private Response api(IHTTPSession s, String uri) throws Exception {
        Method m = s.getMethod();
        if (uri.equals("/api/status")) {
            JSONObject o = new JSONObject();
            o.put("authorized", authorized(s));
            o.put("scanned", app.library.isScanned());
            o.put("count", app.library.size());
            o.put("version", BuildConfig.VERSION_NAME); // 설정 화면의 「버전」 (깃 태그에서 온다)
            if (BuildConfig.DEBUG) o.put("debug", true);
            return json(Response.Status.OK, o.toString());
        }
        if (uri.equals("/api/pair") && m == Method.POST) return pair(s);
        if (!authorized(s)) return json(Response.Status.UNAUTHORIZED, "{\"error\":\"unauthorized\"}");

        String[] parts = uri.substring(5).split("/", 2); // "library", "art/123" …
        String head = parts[0], arg = parts.length > 1 ? parts[1] : null;
        switch (head) {
            case "library":
                return json(Response.Status.OK, app.library.libraryJson());
            case "art": {
                String q = first(s, "s");
                File f = app.art.get(arg, q == null ? 300 : Integer.parseInt(q));
                if (f == null) return json(Response.Status.NOT_FOUND, "{\"error\":\"no art\"}");
                return newFixedLengthResponse(Response.Status.OK, "image/jpeg", new FileInputStream(f), f.length());
            }
            case "stream":
                return stream(s, arg);
            case "lyrics": {
                if (arg == null) { // 만든 시간 가사를 모두 지운다 (PC 생성기의 결과 초기화)
                    if (m != Method.DELETE) break;
                    app.db.clearLyrics(); app.library.forgetAllLyrics();
                    return ok();
                }
                if (m == Method.PUT) { // PC가 음원에 맞춰 만든 시간 가사를 저장한다
                    if (app.library.get(arg) == null) return json(Response.Status.NOT_FOUND, "{\"error\":\"no track\"}");
                    JSONObject b = body(s);
                    String lrc = b.optString("lrc", "");
                    List<Id3Lyrics.Line> lines = Id3Lyrics.parseLrc(lrc);
                    if (lines == null || lines.isEmpty()) return json(Response.Status.BAD_REQUEST, "{\"error\":\"not lrc\"}");
                    app.db.setLyrics(arg, lrc, b.optString("source", "made"), b.optBoolean("check", false));
                    app.library.forgetLyrics(arg);
                    return ok();
                }
                if (m == Method.DELETE) { // reject=1: 듣다가 되돌린 곡 (PC 생성기가 다시 만들지 않게 남긴다)
                    if ("1".equals(first(s, "reject"))) app.db.rejectLyrics(arg); else app.db.deleteLyrics(arg);
                    app.library.forgetLyrics(arg);
                    return ok();
                }
                return json(Response.Status.OK, app.library.lyrics(arg).toString());
            }
            case "lyrics-rejected": // 폰에서 되돌린 곡 (PC 생성기가 받아 가 기록에 반영한다)
                return json(Response.Status.OK, new JSONObject().put("items", app.db.rejectedLyrics()).toString());
            case "token": { // PC 프로그램의 가사 생성기가 쓸 토큰. 짝 맺은 창의 토큰을 그대로 돌려줘 토큰이 늘지 않게 한다
                if (m != Method.POST) break;
                String tok = isLocal(s) ? null : s.getCookies().read(COOKIE);
                if (tok == null) tok = newToken();
                return json(Response.Status.OK, new JSONObject().put("token", tok).toString());
            }
            case "plays": {
                JSONObject b = body(s);
                String id = b.getString("id");
                boolean counted = b.optBoolean("counted", false);
                app.db.recordPlay(id, b.optLong("listenedMs", 0), counted);
                if (counted) { PlaylistExport.schedule(app); app.now.dataChanged(client(s)); } // 이번 달 히스토리 테이프·들은 횟수가 바뀌었다
                return ok();
            }
            case "now": { // PC·폰 재생 동기화 (NowSync)
                if (arg == null && m == Method.GET) {
                    String v = first(s, "ver");
                    long since = v == null ? -1 : Long.parseLong(v);
                    return json(Response.Status.OK, ("1".equals(first(s, "wait")) ? app.now.await(since, 20_000) : app.now.snapshot()).toString());
                }
                if (m != Method.POST) break;
                JSONObject b = body(s);
                String dev = b.optString("dev", "");
                if (dev.isEmpty()) return json(Response.Status.BAD_REQUEST, "{\"error\":\"no dev\"}");
                if (arg == null) app.now.publish(dev, b);
                else if (arg.equals("claim")) app.now.claim(dev, b);
                else if (arg.equals("cmd")) app.now.command(dev, b);
                else if (arg.equals("sleep")) app.now.sleep(b.optLong("ms", 0), "song".equals(b.optString("mode"))); // 수면 타이머 (F-24)
                else break;
                return json(Response.Status.OK, app.now.snapshot().toString());
            }
            case "radio": { // 라디오 편성표 (F-23, ADR-0009). 짜는 것은 화면이 하고 여기서는 저장·읽기만
                if ("req".equals(arg) && m == Method.GET) return json(Response.Status.OK, app.db.radioReqs(first(s, "since")).toString()); // 신청곡 (F-25)
                if (arg == null && m == Method.GET) {
                    String ch = first(s, "ch");
                    if (ch == null) return json(Response.Status.BAD_REQUEST, "{\"error\":\"no ch\"}");
                    JSONObject o = new JSONObject();
                    o.put("end", app.db.radioEnd(ch));
                    o.put("items", app.db.radioRange(ch, Long.parseLong(first(s, "from")), Long.parseLong(first(s, "to"))));
                    o.put("now", System.currentTimeMillis()); // 화면이 폰 시계에 맞춘다 (폰·PC가 같은 지점, F-23.8)
                    return json(Response.Status.OK, o.toString());
                }
                if (m != Method.POST || arg == null) break;
                JSONObject b = body(s);
                String ch = b.getString("ch");
                if (arg.equals("extend")) {
                    boolean done = app.db.radioExtend(ch, b.getLong("after"), b.getJSONArray("items"));
                    return json(Response.Status.OK, new JSONObject().put("ok", done).put("end", app.db.radioEnd(ch)).toString());
                }
                if (arg.equals("cut")) { app.db.radioCut(ch, b.getLong("from")); return ok(); }
                if (arg.equals("edited")) { PlaybackService.radioEdited(ch); return ok(); } // 채널 설정을 고쳐 다시 짰다 (F-23.5)
                if (arg.equals("req")) { // 신청하기 (F-25.2·3). 같은 채널·방송 날에 이미 있으면 받지 않는다 (F-25.4)
                    long rid = app.db.radioReqAdd(ch, b.getString("day"), b.getString("song"), b.optString("story", ""));
                    if (rid < 0) return json(Response.Status.CONFLICT, "{\"error\":\"already\"}");
                    return json(Response.Status.OK, new JSONObject().put("ok", true).put("rid", rid).toString());
                }
                break;
            }
            case "radioreq": { // 신청곡 발표 맡기·결과 (F-25). 채널 없이 rid로
                if (m != Method.POST) break;
                JSONObject b = body(s);
                long rid = b.getLong("rid");
                if ("claim".equals(arg)) return json(Response.Status.OK, new JSONObject().put("ok", app.db.radioReqClaim(rid)).toString());
                if ("done".equals(arg)) {
                    app.db.radioReqDone(rid, b.getString("state"), b.has("start") ? b.getLong("start") : null, b.optString("reason", null));
                    return ok();
                }
                break;
            }
            case "history": // 히스토리 상자: 달마다 가장 많이 들은 30곡
                return json(Response.Status.OK, app.db.monthlyTop(30).toString());
            case "years": // 연말 결산: 해마다 곡별·달별로 들은 횟수와 가장 많이 들은 30곡
                return json(Response.Status.OK, app.db.yearly(30).toString());
            case "recent-plays": // 홈 「가장 많이 들은 곡」: 오늘을 넣어 최근 90일 곡별 들은 횟수 (F-02.5)
                return json(Response.Status.OK, app.db.recentPlays(System.currentTimeMillis(), 90).toString());
            case "hours": // 시간대 컬렉션: 곡별 시각(0~23시)마다 들은 횟수
                return json(Response.Status.OK, app.db.hourPlays().toString());
            case "sync-files": { // 테이프 저장 폴더에서 밖에서 고친 파일을 지금 반영한다 (화면이 앱으로 돌아왔을 때 등)
                if (m != Method.POST) break;
                boolean changed = false;
                try { changed = PlaylistExport.pull(app); } catch (Exception e) { android.util.Log.w("WebServer", "pull", e); }
                if (changed && PlaylistExport.auto(app.db)) PlaylistExport.schedule(app); // 이름·자리를 맞춰 다시 쓴다
                return json(Response.Status.OK, new JSONObject().put("changed", changed).toString());
            }
            case "import-playlist": { // PC 프로그램에서 고른 재생목록 파일 하나 { name, data(base64) } → 새 테이프 + 저장 폴더에 파일
                if (m != Method.POST) break;
                JSONObject b = body(s);
                byte[] raw;
                try { raw = android.util.Base64.decode(b.optString("data", ""), android.util.Base64.DEFAULT); }
                catch (IllegalArgumentException e) { return json(Response.Status.BAD_REQUEST, "{\"error\":\"bad data\"}"); }
                JSONObject r = PlaylistExport.importFile(app, b.optString("name", ""), raw);
                if (r.optBoolean("ok")) PlaylistExport.schedule(app); // 이름이 다른 테이프와 겹치면 자리를 맞춘다
                return json(Response.Status.OK, r.toString());
            }
            case "prefs": { // 기기를 가리지 않는 화면 상태 (최근 들은 테이프 · 숨긴 상자 · 정렬)
                if (m == Method.GET) return json(Response.Status.OK, app.db.prefs().toString());
                if (m == Method.PUT || m == Method.POST) return json(Response.Status.OK, app.db.mergePrefs(body(s)).toString());
                break;
            }
            case "reset-records": { // 설정 → 기록 초기화 (들은 횟수 · 아끼는 곡 · 최근 들은 기록 중 고른 것)
                if (m != Method.POST) break;
                JSONObject b = body(s);
                app.db.resetRecords(b.optBoolean("plays"), b.optBoolean("favs"), b.optBoolean("history"));
                return ok();
            }
            case "track": {
                JSONObject b = body(s);
                if (b.has("fav")) app.db.setFav(arg, b.getBoolean("fav"));
                if (b.has("memo")) app.db.setMemo(arg, b.isNull("memo") ? null : b.getString("memo"));
                if (b.has("lang")) app.db.setLang(arg, b.isNull("lang") ? null : b.getString("lang"));
                return ok();
            }
            case "playlists": {
                if (arg == null && m == Method.GET) return json(Response.Status.OK, app.db.playlists().toString());
                if (arg == null && m == Method.POST) {
                    JSONObject b = body(s);
                    JSONObject made = app.db.createPlaylist(b.optString("name", "새 재생목록"), b.optJSONArray("items"));
                    if (b.optJSONObject("rule") != null) made = app.db.updatePlaylist(made.getString("id"), new JSONObject().put("rule", b.getJSONObject("rule"))); // 조건 테이프
                    PlaylistExport.schedule(app); // 저장 폴더에도
                    return json(Response.Status.OK, made.toString());
                }
                if (arg != null && m == Method.PUT) {
                    JSONObject p = app.db.updatePlaylist(arg, body(s));
                    PlaylistExport.schedule(app);
                    return p == null ? json(Response.Status.NOT_FOUND, "{\"error\":\"not found\"}") : json(Response.Status.OK, p.toString());
                }
                if (arg != null && m == Method.DELETE) { app.db.deletePlaylist(arg); PlaylistExport.schedule(app); return ok(); }
                break;
            }
            case "boxes": {
                if (arg == null && m == Method.GET) return json(Response.Status.OK, app.db.boxes().toString());
                if (arg == null && m == Method.POST) {
                    JSONObject b = body(s);
                    JSONObject made = app.db.createBox(b.optString("name", "새 상자"), b.optJSONArray("items"));
                    PlaylistExport.schedule(app); // 상자 = 저장 폴더의 하위 폴더
                    return json(Response.Status.OK, made.toString());
                }
                if (arg != null && m == Method.PUT) {
                    JSONObject b = app.db.updateBox(arg, body(s));
                    PlaylistExport.schedule(app);
                    return b == null ? json(Response.Status.NOT_FOUND, "{\"error\":\"not found\"}") : json(Response.Status.OK, b.toString());
                }
                if (arg != null && m == Method.DELETE) { app.db.deleteBox(arg); PlaylistExport.schedule(app); return ok(); }
                break;
            }
            case "dev-import": { // (디버그 빌드) 같은 폰에 깔린 원래 앱(8642)의 곡 기록·테이프·상자를 그대로 복사해 온다
                if (!BuildConfig.DEBUG || m != Method.POST) break;
                JSONArray tracks, pls;
                try {
                    tracks = new JSONObject(httpGet("http://127.0.0.1:8642/api/library")).getJSONArray("tracks");
                    pls = new JSONArray(httpGet("http://127.0.0.1:8642/api/playlists"));
                } catch (Exception e) {
                    return json(Response.Status.SERVICE_UNAVAILABLE, "{\"error\":\"원래 테이프 박스 앱에 닿지 않아요. 원래 앱을 한 번 열어 둔 뒤 다시 해 주세요\"}");
                }
                JSONArray boxes = null; // 상자 기능이 없는 옛 원래 앱이면 못 받는다 → 디버그 앱의 상자는 그대로
                try { boxes = new JSONArray(httpGet("http://127.0.0.1:8642/api/boxes")); } catch (Exception ignored) {}
                app.db.replaceFromRelease(tracks, pls, boxes);
                PlaylistExport.schedule(app);
                app.rescan(null); // 원래 앱에 없던 곡의 번호를 매기고 화면에 알린다
                return json(Response.Status.OK, new JSONObject().put("tracks", tracks.length()).put("playlists", pls.length()).put("boxes", boxes == null ? -1 : boxes.length()).toString());
            }
            case "rescan":
                app.rescan(null);
                return ok();
            case "folders": {
                if (m == Method.GET) return json(Response.Status.OK, app.library.foldersJson());
                if (m == Method.PUT) {
                    JSONObject b = body(s);
                    JSONArray a = b.optJSONArray("off");
                    List<String> off = new ArrayList<>();
                    if (a != null) for (int i = 0; i < a.length(); i++) off.add(a.getString(i));
                    app.library.setFolders(off, b.optBoolean("autoNew", true)); // 다 읽은 뒤에 답한다
                    app.emit("{\"type\":\"library\"}");
                    return ok();
                }
                break;
            }
        }
        return json(Response.Status.NOT_FOUND, "{\"error\":\"not found\"}");
    }

    private Response pair(IHTTPSession s) throws Exception {
        String pin = body(s).optString("pin", "");
        synchronized (WebServer.class) { // 틀린 횟수는 두 서버가 함께 센다
            long now = System.currentTimeMillis();
            if (now < lockedUntil) return json(Response.Status.FORBIDDEN, "{\"error\":\"locked\"}");
            if (!pin.equals(pin())) {
                if (++failCount >= 5) { failCount = 0; lockedUntil = now + 60_000; }
                return json(Response.Status.FORBIDDEN, "{\"error\":\"wrong pin\"}");
            }
            failCount = 0;
        }
        Response r = ok();
        r.addHeader("Set-Cookie", COOKIE + "=" + newToken() + "; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax");
        return r;
    }

    /** 곡 파일 보내기. 브라우저가 탐색할 수 있게 Range 요청을 받는다. */
    private Response stream(IHTTPSession s, String id) throws Exception {
        Track t = app.library.get(id);
        if (t == null) return json(Response.Status.NOT_FOUND, "{\"error\":\"no track\"}");
        ParcelFileDescriptor pfd = ctx.getContentResolver().openFileDescriptor(t.uri(), "r");
        if (pfd == null) return json(Response.Status.NOT_FOUND, "{\"error\":\"cannot open\"}");
        long len = pfd.getStatSize();
        FileInputStream in = new ParcelFileDescriptor.AutoCloseInputStream(pfd);
        String range = s.getHeaders().get("range");
        Response r;
        if (range != null && range.startsWith("bytes=")) {
            String[] se = range.substring(6).split(",")[0].split("-", 2);
            long start, end;
            if (se[0].isEmpty()) { start = Math.max(0, len - Long.parseLong(se[1])); end = len - 1; }
            else { start = Long.parseLong(se[0]); end = se.length > 1 && !se[1].isEmpty() ? Math.min(len - 1, Long.parseLong(se[1])) : len - 1; }
            if (start >= len || start > end) {
                in.close();
                r = newFixedLengthResponse(Response.Status.RANGE_NOT_SATISFIABLE, t.mime, "");
                r.addHeader("Content-Range", "bytes */" + len);
                return r;
            }
            in.getChannel().position(start);
            r = newFixedLengthResponse(Response.Status.PARTIAL_CONTENT, t.mime, in, end - start + 1);
            r.addHeader("Content-Range", "bytes " + start + "-" + end + "/" + len);
        } else {
            r = newFixedLengthResponse(Response.Status.OK, t.mime, in, len);
        }
        r.addHeader("Accept-Ranges", "bytes");
        r.setGzipEncoding(false);
        return r;
    }

    // ───── 화면 파일 (assets/www) ─────
    private static final Map<String, String> TYPES = new HashMap<>();
    static {
        TYPES.put("html", "text/html; charset=utf-8");
        TYPES.put("css", "text/css; charset=utf-8");
        TYPES.put("js", "text/javascript; charset=utf-8");
        TYPES.put("svg", "image/svg+xml");
        TYPES.put("png", "image/png");
        TYPES.put("json", JSON);
        TYPES.put("ttf", "font/ttf");
        TYPES.put("woff2", "font/woff2");
    }

    // ───── 개발 (디버그 빌드만) ─────
    // PC에서 dev.bat(pc/devserver.py)을 띄우면 adb reverse tcp:8655 tcp:8655 로 이어져,
    // 화면 파일을 APK 안 것 대신 PC 저장소에서 바로 받아 준다. 폰 앱·PC 프로그램·브라우저가 모두 이 서버를 거치므로
    // PC에서 파일 하나를 고치면 셋 다 바로 바뀐다. 개발 서버가 없으면 APK 안의 파일 그대로.
    private static final int DEV_PORT = 8655; // 디버그 앱 자신의 서버(8643)·원래 앱(8642)과 겹치지 않게 (8650은 다른 프로그램이 흔히 쓴다)
    private volatile long devDownUntil = 0;

    private Response dev(String uri, String query, int readTimeout) {
        if (System.currentTimeMillis() < devDownUntil) return null;
        java.net.HttpURLConnection c = null;
        try {
            c = (java.net.HttpURLConnection) new java.net.URL("http://127.0.0.1:" + DEV_PORT + uri + (query == null || query.isEmpty() ? "" : "?" + query)).openConnection();
            c.setConnectTimeout(400);
            c.setReadTimeout(readTimeout);
            c.setUseCaches(false);
            int code = c.getResponseCode();
            if (code != 200) return null;
            byte[] data;
            try (InputStream in = c.getInputStream()) { data = readAll(in); }
            String type = c.getContentType();
            Response r = newFixedLengthResponse(Response.Status.OK, type == null ? "application/octet-stream" : type, new ByteArrayInputStream(data), data.length);
            r.addHeader("Cache-Control", "no-store");
            return r;
        } catch (java.net.SocketTimeoutException e) {
            return null; // 롱 폴링이 길었을 뿐
        } catch (Exception e) {
            devDownUntil = System.currentTimeMillis() + 5000; // 개발 서버가 없다: 잠시 다시 두드리지 않는다
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static String httpGet(String url) throws Exception {
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
        c.setConnectTimeout(1500); c.setReadTimeout(20_000);
        try (InputStream in = c.getInputStream()) { return new String(readAll(in), StandardCharsets.UTF_8); }
        finally { c.disconnect(); }
    }

    private Response asset(String uri) {
        if (uri.equals("/") || uri.isEmpty()) uri = "/index.html";
        if (uri.contains("..")) return text(Response.Status.FORBIDDEN, "no");
        AssetManager am = ctx.getAssets();
        // 글꼴은 www에 따로 복사하지 않고 위젯이 쓰는 assets/fonts를 그대로 내준다 (APK에 한 벌만)
        boolean font = uri.startsWith("/fonts/");
        try (InputStream in = am.open(font ? uri.substring(1) : "www" + uri)) {
            byte[] data = readAll(in);
            String ext = uri.substring(uri.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
            Response r = newFixedLengthResponse(Response.Status.OK, TYPES.getOrDefault(ext, "application/octet-stream"), new ByteArrayInputStream(data), data.length);
            r.addHeader("Cache-Control", font ? "max-age=31536000, immutable" : "no-cache");
            return r;
        } catch (Exception e) {
            return text(Response.Status.NOT_FOUND, "없는 파일이에요");
        }
    }

    // ───── 도구 ─────
    private static String first(IHTTPSession s, String k) {
        List<String> v = s.getParameters().get(k);
        return v == null || v.isEmpty() ? null : v.get(0);
    }

    private static JSONObject body(IHTTPSession s) throws Exception {
        String cl = s.getHeaders().get("content-length");
        int len = cl == null ? 0 : Integer.parseInt(cl.trim());
        if (len <= 0) return new JSONObject();
        if (len > 4 * 1024 * 1024) throw new IllegalArgumentException("body too large");
        byte[] b = new byte[len];
        new DataInputStream(s.getInputStream()).readFully(b);
        return new JSONObject(new String(b, StandardCharsets.UTF_8));
    }

    private static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
        return o.toByteArray();
    }

    private static Response json(Response.IStatus st, String body) {
        byte[] b = body.getBytes(StandardCharsets.UTF_8);
        return newFixedLengthResponse(st, JSON, new ByteArrayInputStream(b), b.length);
    }

    private static Response ok() { return json(Response.Status.OK, "{\"ok\":true}"); }

    private static Response text(Response.IStatus st, String body) {
        byte[] b = body.getBytes(StandardCharsets.UTF_8);
        return newFixedLengthResponse(st, "text/plain; charset=utf-8", new ByteArrayInputStream(b), b.length);
    }
}
