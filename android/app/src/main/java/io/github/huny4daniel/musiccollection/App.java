package io.github.huny4daniel.musiccollection;

import android.app.Application;
import android.content.Intent;
import android.database.ContentObserver;
import android.provider.MediaStore;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 앱 전체에서 하나씩 쓰는 것들: DB, 라이브러리, 앨범아트, 내장 서버 */
public class App extends Application {
    private static App instance;
    public Db db;
    public Library library;
    public ArtCache art;
    public WebServer server;       // 폰 화면용 (127.0.0.1, http)
    public WebServer secureServer; // PC용 (https)
    public TlsCert tls;
    public final NowSync now = new NowSync(); // PC·폰 재생 동기화
    public final ExecutorService io = Executors.newSingleThreadExecutor();
    public final Handler main = new Handler(Looper.getMainLooper());

    /** 재생 서비스가 화면에 알리는 일 (화면이 없으면 null) */
    public interface Events { void onNativeEvent(String json); }
    public volatile Events events;

    public static App get() { return instance; }

    @Override public void onCreate() {
        super.onCreate();
        instance = this;
        // 앱이 새로 켜지면 라디오는 꺼진 채로: 지난번 채널을 골라 두지 않고, 라디오 편성으로 채웠던 대기열도 되살리지 않는다
        android.content.SharedPreferences pb = getSharedPreferences("playback", MODE_PRIVATE);
        if (!pb.getString(PlaybackService.K_RADIO, "").isEmpty())
            pb.edit().putString(PlaybackService.K_RADIO, "").remove("ids").remove("index").remove("pos").commit();
        db = new Db(this);
        library = new Library(this, db);
        art = new ArtCache(this, library);
        server = WebServer.local(this);
        try {
            server.start(fi.iki.elonen.NanoHTTPD.SOCKET_READ_TIMEOUT, false);
        } catch (Exception e) {
            Log.e("App", "server start failed", e);
        }
        try { // PC 접속용 https (인증서는 처음 한 번 만들어 둔다)
            tls = TlsCert.loadOrCreate(new java.io.File(getFilesDir(), "tls"));
            secureServer = WebServer.secure(this, tls);
            secureServer.start(fi.iki.elonen.NanoHTTPD.SOCKET_READ_TIMEOUT, false);
        } catch (Exception e) {
            Log.e("App", "secure server start failed", e);
        }
        if ("1".equals(db.get("remote", "0"))) setRemoteEnabled(true);
        watchMedia();
    }

    /** 폰에 곡을 새로 받거나 지우면 MediaStore가 알려 온다. 잠깐 모아서(내려받는 동안 여러 번 온다) 다시 읽고,
     *  곡 구성이 바뀌었을 때만 화면(폰·PC)에 알린다 */
    private final Runnable mediaChanged = () -> io.execute(() -> {
        if (!library.isScanned()) return; // 첫 스캔은 화면이 시작하면서 한다
        if (library.scan()) afterChange();
    });
    private void watchMedia() {
        try {
            getContentResolver().registerContentObserver(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true, new ContentObserver(main) {
                @Override public void onChange(boolean selfChange) {
                    main.removeCallbacks(mediaChanged);
                    main.postDelayed(mediaChanged, 2500);
                }
            });
        } catch (Exception e) { Log.w("App", "media observer", e); }
    }

    private void afterChange() {
        PlaylistExport.schedule(this); // 가져온 테이프·곡 경로가 바뀌었을 수 있다
        emit("{\"type\":\"library\"}");
        now.libraryChanged(); // PC 화면은 재생 동기화로 알게 된다
    }

    public void emit(String json) {
        Events e = events;
        if (e != null) main.post(() -> e.onNativeEvent(json));
    }

    /** 라이브러리를 다시 읽고, 끝나면 화면에 알린다 */
    public void rescan(Runnable done) {
        io.execute(() -> {
            if (library.scan()) afterChange();
            else emit("{\"type\":\"library\"}"); // 직접 다시 읽기를 눌렀으면 바뀐 게 없어도 화면은 새로 그린다
            if (done != null) main.post(done);
        });
    }

    public void setRemoteEnabled(boolean on) {
        db.put("remote", on ? "1" : "0");
        WebServer.setRemoteEnabled(on);
        Intent i = new Intent(this, ServerService.class);
        if (on) {
            try { startForegroundService(i); } catch (Exception e) { Log.w("App", "fgs", e); }
        } else stopService(i);
    }
}
