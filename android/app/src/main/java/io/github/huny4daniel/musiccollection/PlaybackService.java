package io.github.huny4daniel.musiccollection;

import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 실제 재생. 화면이 꺼지거나 앱을 내려도 다음 곡으로 넘어가고, 알림·잠금 화면에서 조작할 수 있다.
 * 들은 시간과 재생 횟수도 여기서 기록한다 (화면이 잠들어 있어도 빠지지 않게).
 */
public class PlaybackService extends MediaSessionService {
    private static volatile PlaybackService self; // PC에서 온 조작을 넘겨받을 곳 (NowSync)
    private ExoPlayer player;
    private MediaSession session;
    private final Handler h = new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;

    // 들은 시간 기록
    private String lisId = null;
    private long lisMs = 0, lisSince = -1;
    private boolean lisCounted = false;

    // 크로스페이드: 곡 끝 몇 초를 다음 곡과 겹친다 (설정에서 켰을 때만). 앞 곡의 끝은 따로 만든 재생기(tail)가 낸다
    private ExoPlayer tail;
    private String tailFor;        // tail이 준비한 곡 (지금 곡이 바뀌면 버린다)
    private long fadeStart = -1;   // 겹치기 시작한 때 (-1이면 준비만 했거나 안 함)
    private int fadeMs = 0, xfMs = 0;
    private long xfReadAt = 0;

    // 라디오 (F-23, ADR-0009): 채널을 듣는 동안 대기열은 편성표의 지금부터 몇 시간치이고, 곡마다 편성 시작 시각을 같이 든다.
    // 재생·곡 바뀜·5초마다 편성과 비교해 어긋나면 지금 방송 중인 지점으로 다시 맞춘다 (멈췄다 다시 틀면 그동안 흐른 만큼 건너뛴다)
    static final String K_RADIO = "radio"; // 듣는 채널 id (""면 라디오가 아님)
    private final List<long[]> air = new ArrayList<>(); // 대기열 곡마다 [편성 시작, 길이]
    private static final long RADIO_SLACK = 1500, RADIO_LOAD = 6 * 3600_000L;

    @Override public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("playback", MODE_PRIVATE);
        player = new ExoPlayer.Builder(this)
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_LOCAL)
                .build();
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        session = new MediaSession.Builder(this, player)
                .setSessionActivity(open)
                .setCallback(new MediaSession.Callback() {
                    // 화면은 곡 id만 보내므로 여기서 파일 주소·표시 정보를 채운다
                    @NonNull @Override
                    public ListenableFuture<List<MediaItem>> onAddMediaItems(@NonNull MediaSession s, @NonNull MediaSession.ControllerInfo c, @NonNull List<MediaItem> items) {
                        List<MediaItem> out = new ArrayList<>();
                        for (MediaItem it : items) {
                            MediaItem r = App.get().library.toMediaItem(it.mediaId);
                            if (r != null) out.add(r);
                        }
                        return Futures.immediateFuture(out);
                    }
                })
                .build();
        player.addListener(new Player.Listener() {
            @Override public void onIsPlayingChanged(boolean playing) {
                if (playing) { lisSince = SystemClock.elapsedRealtime(); h.removeCallbacks(xfTick); h.post(xfTick); }
                else { flushSegment(); checkCount(); saveQueue(); }
                TapeWidget.push(PlaybackService.this, player);
            }
            @Override public void onMediaItemTransition(@Nullable MediaItem item, int reason) {
                if (radio()) h.post(() -> radioSync(false));
                finishListen();
                lisId = item == null ? null : item.mediaId;
                if (player.isPlaying()) lisSince = SystemClock.elapsedRealtime();
                saveQueue();
                TapeWidget.push(PlaybackService.this, player);
            }
            @Override public void onTimelineChanged(@NonNull androidx.media3.common.Timeline t, int reason) { saveQueue(); }
            @Override public void onRepeatModeChanged(int mode) { saveQueue(); TapeWidget.push(PlaybackService.this, player); }
            // 테이프를 끝까지 들었다: 멈추고 첫 곡 처음으로 감아 둔다 (다시 재생하면 첫 곡부터)
            @Override public void onPlaybackStateChanged(int st) {
                if (st != Player.STATE_ENDED) return;
                if (radio()) { h.post(() -> radioSync(true)); return; } // 대기열이 바닥났다 → 편성에서 다시 채운다
                h.post(() -> {
                    if (player == null || player.getPlaybackState() != Player.STATE_ENDED || player.getMediaItemCount() == 0) return;
                    player.pause();
                    player.seekTo(0, 0);
                    saveQueue();
                    TapeWidget.push(PlaybackService.this, player);
                });
            }
        });
        // PC·폰 재생 동기화: 폰에서 재생을 누르면(화면·알림·위젯) 폰이 소리를 맡고, 바뀐 상태를 알린다
        player.addListener(new Player.Listener() {
            @Override public void onPlayWhenReadyChanged(boolean play, int reason) {
                if (play) { App.get().now.claim(NowSync.PHONE, null); if (radio()) h.post(() -> radioSync(false)); }
                else dropTail(); // 멈추면 겹치던 앞 곡도 멈춘다
            }
            @Override public void onEvents(@NonNull Player p, @NonNull Player.Events ev) { publishNow(); }
        });
        self = this;
        h.postDelayed(tick, 5000);
        restoreQueue();
    }

    boolean radio() { return !prefs.getString(K_RADIO, "").isEmpty(); }

    /** 화면에서 채널을 틀었다 (편성은 화면이 미리 짜 둠) → 지금 방송 지점으로 */
    static void radioKick() {
        PlaybackService s = self;
        if (s != null) s.h.post(() -> s.radioSync(true));
    }

    /**
     * 지금 곡·지점이 편성과 맞는지 보고, 어긋났거나(1.5초 넘게) 대기열이 바닥나 가면 편성의 지금부터 다시 넣는다.
     * 방송 시간이 아니거나 편성이 없으면 멈춘다. force면 맞아도 다시 넣는다
     */
    void radioSync(boolean force) {
        if (player == null || !radio() || !player.getPlayWhenReady()) return;
        long now = System.currentTimeMillis();
        int i = player.getCurrentMediaItemIndex(), n = player.getMediaItemCount();
        if (!force && n == air.size() && i >= 0 && i < n && n - i > 2) {
            long[] a = air.get(i);
            long want = now - a[0];
            if (want >= 0 && want < a[1] && Math.abs(player.getCurrentPosition() - want) <= RADIO_SLACK) return; // 맞다
        }
        JSONArray r = App.get().db.radioRange(prefs.getString(K_RADIO, ""), now, now + RADIO_LOAD);
        List<MediaItem> list = new ArrayList<>();
        air.clear();
        for (int k = 0; k < r.length(); k++) {
            JSONArray it = r.optJSONArray(k);
            MediaItem m = it == null ? null : App.get().library.toMediaItem(it.optString(1));
            if (m == null) continue; // 파일이 없어진 곡은 건너뛴다
            list.add(m);
            air.add(new long[]{it.optLong(0), it.optLong(2)});
        }
        if (list.isEmpty() || air.get(0)[0] > now) { // 방송 시간이 아니다 (또는 편성이 없다)
            player.pause();
            return;
        }
        player.setRepeatMode(Player.REPEAT_MODE_OFF);
        player.setMediaItems(list, 0, Math.max(0, now - air.get(0)[0]));
        player.prepare();
    }

    /** 폰이 소리를 맡고 있으면 지금 상태를 알린다 (PC 화면이 따라 움직인다) */
    private void publishNow() {
        if (player == null) return;
        try {
            JSONArray ids = new JSONArray();
            for (int i = 0; i < player.getMediaItemCount(); i++) ids.put(player.getMediaItemAt(i).mediaId);
            int st = player.getPlaybackState();
            long d = player.getDuration();
            int rm = player.getRepeatMode();
            JSONObject b = new JSONObject().put("ids", ids)
                    .put("index", player.getMediaItemCount() == 0 ? -1 : player.getCurrentMediaItemIndex())
                    .put("pos", player.getCurrentPosition())
                    .put("playing", player.getPlayWhenReady() && st != Player.STATE_ENDED && st != Player.STATE_IDLE)
                    .put("dur", d == C.TIME_UNSET ? 0 : d)
                    .put("repeat", rm == Player.REPEAT_MODE_ONE ? "one" : rm == Player.REPEAT_MODE_ALL ? "all" : "off");
            App.get().now.publish(NowSync.PHONE, b);
        } catch (Exception ignored) {}
    }

    /** 다른 기기(PC)의 조작을 재생기에 반영한다. 서버 스레드에서 불려도 재생기 스레드에서 처리한다 */
    static void remote(JSONObject c) {
        PlaybackService s = self;
        if (s != null) s.h.post(() -> s.applyRemote(c));
    }

    private void applyRemote(JSONObject c) {
        if (player == null) return;
        JSONObject m = c.optJSONObject("meta");
        if (m != null) Shuffle.set(this, m.optBoolean("shuffle", false), m.optJSONArray("orig") == null ? "[]" : m.optJSONArray("orig").toString());
        switch (c.optString("cmd")) {
            case "pause": player.pause(); break;
            case "play":
                if (player.getPlaybackState() == Player.STATE_ENDED) player.seekTo(0, 0); // 끝까지 들은 테이프는 첫 곡부터
                if (player.getPlaybackState() == Player.STATE_IDLE) player.prepare();
                player.play();
                break;
            case "seek": player.seekTo(Math.max(0, c.optLong("ms", 0))); break;
            case "next":
                if (player.hasNextMediaItem()) player.seekToNextMediaItem();
                else if (player.getRepeatMode() == Player.REPEAT_MODE_ONE && player.getMediaItemCount() > 0) player.seekTo(0, 0);
                break;
            case "prev": player.seekToPrevious(); break;
            case "jump": { int i = c.optInt("i", -1); if (i >= 0 && i < player.getMediaItemCount()) player.seekTo(i, 0); break; }
            case "repeat": { String r = c.optString("m"); player.setRepeatMode("one".equals(r) ? Player.REPEAT_MODE_ONE : "all".equals(r) ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF); break; }
            case "sync": syncQueue(items(c.optJSONArray("ids")), c.optInt("index", 0)); break;
            case "load": {
                prefs.edit().putString(K_RADIO, "").apply(); // 다른 기기가 테이프·곡을 틀게 했다 → 라디오는 끝
                List<MediaItem> list = items(c.optJSONArray("ids"));
                if (list.isEmpty()) { player.pause(); player.clearMediaItems(); break; }
                int i = Math.max(0, Math.min(list.size() - 1, c.optInt("index", 0)));
                player.setMediaItems(list, i, Math.max(0, c.optLong("pos", 0)));
                player.prepare();
                player.setPlayWhenReady(c.optBoolean("autoplay", false));
                break;
            }
            default: break;
        }
        publishNow(); // 이벤트가 생기지 않는 조작이어도 PC가 기다리지 않게
    }

    private static List<MediaItem> items(JSONArray a) {
        List<MediaItem> out = new ArrayList<>();
        if (a == null) return out;
        for (int i = 0; i < a.length(); i++) {
            MediaItem m = App.get().library.toMediaItem(a.optString(i));
            if (m != null) out.add(m);
        }
        return out;
    }

    /** 지금 곡은 그대로 두고 앞뒤 대기열만 바꾼다 (화면의 syncQueue와 같은 방식) */
    private void syncQueue(List<MediaItem> list, int newIndex) {
        int cur = player.getCurrentMediaItemIndex(), n = player.getMediaItemCount();
        if (n == 0 || newIndex < 0 || newIndex >= list.size() || !list.get(newIndex).mediaId.equals(player.getMediaItemAt(cur).mediaId)) {
            if (list.isEmpty()) return;
            player.setMediaItems(list, Math.max(0, Math.min(list.size() - 1, newIndex)), player.getCurrentPosition());
            player.prepare();
            return;
        }
        if (cur + 1 < n) player.removeMediaItems(cur + 1, n);
        if (cur > 0) player.removeMediaItems(0, cur);
        if (newIndex > 0) player.addMediaItems(0, list.subList(0, newIndex));
        if (newIndex + 1 < list.size()) player.addMediaItems(list.subList(newIndex + 1, list.size()));
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (player != null && player.isPlaying()) {
                flushSegment();
                lisSince = SystemClock.elapsedRealtime();
                checkCount();
                prefs.edit().putLong("pos", player.getCurrentPosition()).apply();
                if (radio()) radioSync(false);
                publishNow(); // 재생 위치가 조금씩 어긋나지 않게 가끔 다시 맞춘다
                TapeWidget.push(PlaybackService.this, player); // 감긴 테이프 양 (같은 단계면 다시 그리지 않음)
            }
            h.postDelayed(this, 5000);
        }
    };

    private final Runnable xfTick = new Runnable() {
        @Override public void run() {
            if (player == null) return;
            stepFade();
            try { maybeCrossfade(); } catch (Exception e) { dropTail(); }
            if (player.isPlaying() || fadeStart >= 0) h.postDelayed(this, 100);
        }
    };

    /** 설정의 크로스페이드 길이(ms). 꺼져 있으면 0. 화면 상태(폰 DB)를 가끔만 다시 읽는다 */
    private int xfadeMs() {
        if (radio()) return 0; // 라디오는 편성 시각대로 바로 잇는다
        long now = SystemClock.elapsedRealtime();
        if (now - xfReadAt > 3000) {
            xfReadAt = now;
            JSONObject pr = App.get().db.prefs();
            xfMs = pr.optBoolean("xfadeOn", false) ? Math.max(1, Math.min(12, pr.optInt("xfadeSec", 6))) * 1000 : 0;
        }
        return xfMs;
    }

    /**
     * 곡 끝이 다가오면: 끝나기 몇 초 전에 tail에 같은 곡을 겹칠 자리로 준비해 두고(멈춘 채),
     * 겹칠 때가 되면 tail이 이어 틀고 본 재생기는 다음 곡으로 넘어가 서로 엇갈려 줄이고 키운다.
     */
    private void maybeCrossfade() {
        if (fadeStart >= 0) return;
        int ms = xfadeMs();
        MediaItem cur = player.getCurrentMediaItem();
        long dur = player.getDuration(), pos = player.getCurrentPosition(), left = dur - pos;
        boolean can = ms > 0 && cur != null && player.isPlaying() && dur != C.TIME_UNSET && dur > ms * 2L
                && player.getRepeatMode() != Player.REPEAT_MODE_ONE && player.hasNextMediaItem() && !albumFlow();
        if (!can || left > ms + 2500L) { if (tail != null && (!can || tailFor == null || !tailFor.equals(cur == null ? null : cur.mediaId) || left > ms + 4000L)) dropTail(); return; }
        if (tail != null && !cur.mediaId.equals(tailFor)) dropTail();
        if (tail == null) { // 미리 준비 (겹칠 자리에서 멈춘 채)
            tail = new ExoPlayer.Builder(this)
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), false)
                    .build();
            tail.setMediaItem(cur, Math.max(0, dur - ms));
            tail.setPlayWhenReady(false);
            tail.prepare();
            tailFor = cur.mediaId;
            return;
        }
        if (left > ms || tail.getPlaybackState() != Player.STATE_READY) return;
        if (left < 300) { dropTail(); return; } // 늦었으면 그냥 넘어가게 둔다
        tail.setVolume(1f); // 준비해 둔 자리(본 재생기가 지금 있는 곳과 0.1초 안)에서 이어 낸다
        tail.play();
        player.setVolume(0f);
        player.seekToNextMediaItem();
        fadeMs = (int) Math.max(300, left);
        fadeStart = SystemClock.elapsedRealtime();
    }

    private void stepFade() {
        if (fadeStart < 0) return;
        float k = Math.min(1f, (SystemClock.elapsedRealtime() - fadeStart) / (float) fadeMs);
        if (tail != null) tail.setVolume((float) Math.cos(k * Math.PI / 2));
        player.setVolume((float) Math.sin(k * Math.PI / 2));
        if (k >= 1f) dropTail();
    }

    /** 겹치기를 그만두거나 끝낸다: tail을 버리고 본 재생기는 원래 음량으로 */
    private void dropTail() {
        if (tail != null) { try { tail.release(); } catch (Exception ignored) {} tail = null; }
        tailFor = null;
        fadeStart = -1;
        if (player != null) player.setVolume(1f);
    }

    /** 같은 앨범에서 바로 이어지는 곡(라이브·연결된 트랙)은 겹치지 않는다 */
    private boolean albumFlow() {
        int ni = player.getNextMediaItemIndex();
        MediaItem cur = player.getCurrentMediaItem();
        if (ni == C.INDEX_UNSET || cur == null) return false;
        Track a = App.get().library.get(cur.mediaId), b = App.get().library.get(player.getMediaItemAt(ni).mediaId);
        return a != null && b != null && a.albumKey != null && a.albumKey.equals(b.albumKey)
                && Math.max(1, b.disc) == Math.max(1, a.disc) && b.track == a.track + 1;
    }

    private void flushSegment() {
        if (lisSince >= 0) { lisMs += SystemClock.elapsedRealtime() - lisSince; lisSince = -1; }
    }

    /** 30초 또는 곡 절반(짧은 쪽)을 들으면 한 번 들은 것으로 친다 (화면 쪽 규칙과 같음) */
    private void checkCount() {
        if (lisId == null || lisCounted) return;
        if (radio()) { lisMs = 0; return; } // 라디오로 들은 곡은 기록에 넣지 않는다 (F-23.7)
        long dur = player.getDuration();
        long need = Math.min(30000, Math.max(5000, dur > 0 ? dur / 2 : 30000));
        if (lisMs >= need) {
            lisCounted = true;
            App.get().db.recordPlay(lisId, lisMs, true);
            PlaylistExport.schedule(App.get()); // 이번 달 히스토리 테이프가 바뀌었을 수 있다
            App.get().now.dataChanged(NowSync.PHONE); // PC 화면의 들은 횟수·히스토리 상자도 따라오게
            App.get().emit("{\"type\":\"played\",\"id\":\"" + lisId + "\"}");
            App.get().emit("{\"type\":\"listened\",\"id\":\"" + lisId + "\",\"ms\":" + lisMs + "}");
            lisMs = 0;
        }
    }

    private void finishListen() {
        flushSegment();
        checkCount();
        if (lisId != null && lisMs > 1500 && !radio()) {
            App.get().db.recordPlay(lisId, lisMs, false);
            App.get().emit("{\"type\":\"listened\",\"id\":\"" + lisId + "\",\"ms\":" + lisMs + "}");
        }
        lisMs = 0; lisCounted = false; lisSince = -1;
    }

    // 앱이 완전히 꺼졌다 켜져도 대기열을 되살린다 (멈춘 상태로)
    private void saveQueue() {
        if (player == null) return;
        JSONArray ids = new JSONArray();
        for (int i = 0; i < player.getMediaItemCount(); i++) ids.put(player.getMediaItemAt(i).mediaId);
        prefs.edit().putString("ids", ids.toString()).putInt("index", player.getCurrentMediaItemIndex())
                .putLong("pos", player.getCurrentPosition()).putInt("repeat", player.getRepeatMode()).apply();
    }

    private void restoreQueue() {
        App.get().io.execute(() -> {
            if (!App.get().library.isScanned()) App.get().library.scan();
            h.post(() -> {
                if (player == null || player.getMediaItemCount() > 0) return;
                try {
                    JSONArray ids = new JSONArray(prefs.getString("ids", "[]"));
                    List<MediaItem> items = new ArrayList<>();
                    int index = prefs.getInt("index", 0), newIndex = 0;
                    for (int i = 0; i < ids.length(); i++) {
                        MediaItem m = App.get().library.toMediaItem(ids.getString(i));
                        if (m == null) continue;
                        if (i == index) newIndex = items.size();
                        items.add(m);
                    }
                    if (items.isEmpty()) return;
                    player.setRepeatMode(prefs.getInt("repeat", Player.REPEAT_MODE_OFF));
                    player.setMediaItems(items, newIndex, prefs.getLong("pos", 0));
                    player.prepare();
                    TapeWidget.push(this, player);
                } catch (Exception ignored) {}
            });
        });
    }

    @Nullable @Override public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo info) { return session; }

    @Override public void onTaskRemoved(@Nullable Intent rootIntent) {
        if (player == null || !player.getPlayWhenReady() || player.getMediaItemCount() == 0) stopSelf();
    }

    @Override public void onDestroy() {
        self = null;
        h.removeCallbacks(tick);
        h.removeCallbacks(xfTick);
        dropTail();
        if (player != null) {
            finishListen(); saveQueue(); TapeWidget.push(this, null);
            try { App.get().now.publish(NowSync.PHONE, new JSONObject().put("playing", false).put("pos", player.getCurrentPosition())); } catch (Exception ignored) {}
        }
        if (session != null) { session.release(); session = null; }
        if (player != null) { player.release(); player = null; }
        super.onDestroy();
    }
}
