package io.github.huny4daniel.musiccollection;

import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.ConcatenatingMediaSource2;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.source.SilenceMediaSource;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;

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
    private final List<long[]> air = new ArrayList<>(); // 대기열 곡마다 [편성 시작, 길이(쉼 포함), 곡 길이] (조용한 항목은 앞의 둘만)
    private static final long RADIO_SLACK = 1500, RADIO_LOAD = 6 * 3600_000L;
    private static final long RADIO_REFILL = 30 * 60_000L; // 넣어 둔 몇 시간치가 이만큼 남으면 편성에서 다시 채운다
    private long radioLoadedAt; // 편성에서 대기열을 넣은 때 (그때부터 RADIO_LOAD 동안의 곡은 다 들어 있다)
    private static final long RADIO_GAP = 2000; // 안내 없이 곡과 곡 사이 쉼 (js/radio.js GAP과 같음, F-23)
    // 안내 자리 (F-23.13·14, js/radio.js와 같음): 곡 -PAD- 시각 알림(CHIME) -MID- 곡 소개(문장 길이만큼) -PAD- 곡.
    // 무엇을 읽을지는 쉼 길이(ms) 끝자리: 0 없음 / 1 소개 / 2 시각 / 3 둘 다 (js/radio.js partsOf)
    private static final long RADIO_CHIME = 5500, RADIO_PAD = 2000, RADIO_MID = 1000, RADIO_SLACK_GAP = 500, RADIO_INTRO_MIN = 1500, RADIO_INTRO_MAX = 12000;
    private static final long RADIO_CHIME_REST = RADIO_PAD + RADIO_CHIME + RADIO_PAD + 4; // 끝자리 4 = 시각만, 5 = 시각과 소개, 1 = 소개만 (js/radio.js partsOf)
    private static final long RADIO_REST_MAX = RADIO_PAD + RADIO_CHIME + RADIO_MID + RADIO_INTRO_MAX + RADIO_PAD + 10, RADIO_MAX_GAP = RADIO_REST_MAX + RADIO_SLACK_GAP;
    // 신청곡 안내 (F-25, js/radio.js REQ_MAX와 같음): 쉼 끝자리 7(안내만)·9(시각 알림과 함께, 2·3은 예전 규칙 표시라 쓰지 않음), 사연이 길어 곡 소개보다 길 수 있다
    private static final long RADIO_REQ_MAX = 40000, RADIO_REQ_GAP = RADIO_PAD + RADIO_CHIME + RADIO_MID + RADIO_REQ_MAX + RADIO_PAD + 10 + RADIO_SLACK_GAP;
    static final String REQ_LEAD = "청취자 분께서 신청하신 곡입니다.";

    /** 신청곡 안내 쉼인지 (끝자리 7·9, 길이가 맞는지) */
    static boolean reqGap(long gap) {
        int f = (int) (gap % 10);
        if (gap <= 0 || gap > RADIO_REQ_GAP || (f != 7 && f != 9)) return false;
        long ms = gap - f - 2 * RADIO_PAD - (f == 9 ? RADIO_CHIME + RADIO_MID : 0);
        return ms >= RADIO_INTRO_MIN && ms <= RADIO_REQ_MAX + 10;
    }

    /** 신청곡 안내 문장 (js/radio.js reqText와 같음): 안내 → 사연 → 「아티스트의 ‧ 곡명」 또는 「아티스트가 부릅니다. ‧ 곡명」 */
    static String reqText(long start, String title, String artist, String story) {
        StringBuilder sb = new StringBuilder(REQ_LEAD);
        String st = story == null ? "" : story.replace('|', ' ').replaceAll("\\s+", " ").trim();
        if (!st.isEmpty()) sb.append('|').append(st);
        if (title != null && !title.isEmpty()) {
            String a = artist == null ? "" : artist.split(",")[0].trim(); // 대표 아티스트 (introText와 같음)
            if (!a.isEmpty()) a = speakTitle(a);
            String t = speakTitle(title);
            sb.append('|').append(a.isEmpty() ? t : ((start / 1000) % 2 == 1 ? a + josaIga(a) + " 부릅니다.|" + t : a + "의|" + t));
        }
        return sb.toString();
    }
    private static final long RADIO_SAY_OVER = 3000; // 소개가 어림보다 길면 다음 곡이 시작한 뒤에도 이만큼까지는 끝까지 읽는다 (곡은 서서히 커지는 중)
    private static final long RADIO_QUIET = 60_000; // 조용한 채널: 이만큼마다 편성을 다시 본다 (F-23.19)
    static final String RADIO_QUIET_ID = "radio:quiet"; // 조용한 채널의 소리 없는 항목 (화면은 곡이 없는 것으로 본다)
    private DefaultMediaSourceFactory radioSources;
    private JSONObject radioMeta; // 잠금 화면에서 채널을 넘겼다 → 다음 상태 알림에 실어 PC 화면도 그 채널을 보이게

    @Override public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("playback", MODE_PRIVATE);
        // 라디오 안내를 읽는 목소리 (F-23.13·14). 한국어 음성이 없으면 읽지 않는다(쉼만 둔다)
        tts = new TextToSpeech(this, st -> {
            if (st != TextToSpeech.SUCCESS || tts == null) return;
            int r = tts.setLanguage(Locale.KOREAN);
            ttsOk = r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED;
            tts.setSpeechRate(0.8f); // 느긋하게 (js/radio.js RATE와 같음)
            tts.setAudioAttributes(new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH).build());
        });
        player = new ExoPlayer.Builder(this)
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_LOCAL)
                .build();
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        // 잠금 화면·알림의 이전·다음: 라디오를 듣는 동안은 채널 넘기기 (F-23.15). 그 밖에는 그대로
        Player forSession = new ForwardingPlayer(player) {
            @Override public void seekToNext() { if (radio()) radioStep(1); else super.seekToNext(); }
            @Override public void seekToNextMediaItem() { if (radio()) radioStep(1); else super.seekToNextMediaItem(); }
            @Override public void seekToPrevious() { if (radio()) radioStep(-1); else super.seekToPrevious(); }
            @Override public void seekToPreviousMediaItem() { if (radio()) radioStep(-1); else super.seekToPreviousMediaItem(); }
            // 라디오는 편성 시각을 따르므로 재생 위치를 옮길 수 없다 (F-23.3). 아래 radioCommands가 막대도 감춘다
            @Override public void seekTo(long ms) { if (!radio()) super.seekTo(ms); }
            @Override public void seekTo(int i, long ms) { if (!radio()) super.seekTo(i, ms); }
            // 시스템 재생 패널에는 곡 대신 채널: 제목은 채널 이름, 아래 줄은 채널의 대표 장르(곡·아티스트 없음), 그림은 앨범아트 대신 라디오 (F-23.18)
            // 곡 길이를 모른다고 알려 재생 시간 막대·숫자도 그리지 않게 한다 (편성 시각을 따르므로 곡 안의 위치는 의미가 없다)
            @Override public long getDuration() { return radio() ? C.TIME_UNSET : super.getDuration(); }
            @Override public long getContentDuration() { return radio() ? C.TIME_UNSET : super.getContentDuration(); }
            @NonNull @Override public MediaMetadata getMediaMetadata() {
                MediaMetadata m = super.getMediaMetadata();
                return radio() ? radioMetadata(m) : m;
            }
            // 이전·다음은 채널 넘기기라 대기열에 다음 곡이 없어도 늘 누를 수 있어야 한다. 그대로 두면 재생기가 「다음 곡 없음」으로 보고
            // 시스템이 단추를 막는다 — 조용한 채널(소리 없는 항목 하나)이나 방송 끝 무렵 마지막 곡에서 다음 채널로 못 넘어갔다 (F-23.15)
            // 꺼진 동안은 채널을 넘길 수 없다: 이전·다음을 빼고 재생(켜기)만 (F-23.15·F-23.18)
            @NonNull @Override public Player.Commands getAvailableCommands() { return radio() ? radioStepCommands(super.getAvailableCommands(), player.getPlayWhenReady()) : super.getAvailableCommands(); }
            @Override public boolean isCommandAvailable(int c) { return getAvailableCommands().contains(c); }
        };
        session = new MediaSession.Builder(this, forSession)
                .setSessionActivity(open)
                .setCallback(new MediaSession.Callback() {
                    // 알림·잠금 화면(시스템 재생 패널)이 붙을 때: 라디오면 재생 위치 막대를 빼고 허락한다
                    @NonNull @Override
                    public MediaSession.ConnectionResult onConnect(@NonNull MediaSession s, @NonNull MediaSession.ControllerInfo c) {
                        if (!s.isMediaNotificationController(c)) return MediaSession.Callback.super.onConnect(s, c);
                        return new MediaSession.ConnectionResult.AcceptedResultBuilder(s).setAvailablePlayerCommands(panelCommands()).build();
                    }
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
                noiseSync();
                if (playing) { lisSince = SystemClock.elapsedRealtime(); h.removeCallbacks(xfTick); h.post(xfTick); }
                // 다른 앱 소리(오디오 포커스)·버퍼링으로 저절로 멈췄다 이어질 때는 playWhenReady가 그대로라 아래 알림이 오지 않는다.
                // 5초 tick까지 기다리면 멈춘 지점부터 잠깐 나오다 튀므로 소리가 다시 나는 이때 바로 맞춘다 (F-23.2)
                if (playing && radio() && resyncOnResume(System.currentTimeMillis(), radioLoadedAt)) h.post(() -> radioSync(false));
                else { flushSegment(); checkCount(); saveQueue(); }
                TapeWidget.push(PlaybackService.this, player);
            }
            @Override public void onMediaItemTransition(@Nullable MediaItem item, int reason) {
                if (radio()) h.post(() -> radioSync(false));
                h.post(PlaybackService.this::noiseSync);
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
                if (radio()) h.post(PlaybackService.this::radioCommands); // 켜지고 꺼질 때 잠금 화면의 이전·다음을 보이고 감춘다 (F-23.18)
                if (play) { App.get().now.claim(NowSync.PHONE, null); if (radio()) h.post(() -> radioSync(false)); }
                else { dropTail(); if (tts != null) tts.stop(); } // 멈추면 겹치던 앞 곡과 읽던 안내도 멈춘다
            }
            @Override public void onEvents(@NonNull Player p, @NonNull Player.Events ev) { publishNow(); }
        });
        // 라디오가 켜지고 꺼질 때(화면·PC·잠금 화면 어디서든 K_RADIO가 바뀜) 시스템 재생 패널의 단추를 다시 정한다
        prefs.registerOnSharedPreferenceChangeListener(radioPrefs);
        h.post(this::radioCommands); // 라디오를 듣던 채로 서비스가 다시 떴을 때
        self = this;
        h.postDelayed(tick, 5000);
        h.post(sleepTick); // 서비스가 다시 떴을 때 돌던 수면 타이머 (F-24)
        restoreQueue();
    }

    boolean radio() { return !prefs.getString(K_RADIO, "").isEmpty(); }

    private final SharedPreferences.OnSharedPreferenceChangeListener radioPrefs = (sp, k) -> { if (K_RADIO.equals(k)) h.post(this::radioCommands); };

    /** 시스템 재생 패널에 허락하는 조작: 라디오면 재생 위치 옮기기를 뺀다 (이전·다음은 채널 넘기기로 남김) */
    /** 라디오일 때 재생기 명령에 이전·다음(채널 넘기기)을 늘 넣는다 */
    static Player.Commands withStep(Player.Commands c) {
        return c.buildUpon().addAll(Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
                Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM).build();
    }

    /** 라디오의 이전·다음: 켜져 있으면 늘 넣고, 꺼져 있으면 뺀다 (꺼진 동안은 전원만, F-23.15) */
    static Player.Commands radioStepCommands(Player.Commands c, boolean on) {
        return on ? withStep(c) : c.buildUpon().removeAll(Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
                Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM).build();
    }

    /**
     * 대기열이 넉넉한가: 남은 곡이 셋 이상이거나, 아직 넣어 둔 몇 시간치 안이면 넉넉하다.
     * 방송 시간이 곧 끝나 편성에 뒤 곡이 없는데 「남은 곡 둘 이하 = 바닥남」으로만 보면, 다시 넣을 때마다 곡 바뀜 알림이 또 다시 넣기를 불러
     * 끝없이 다시 넣느라 방송 끝 무렵 곡이 들리지 않았다 (곡 정보만 보임)
     */
    static boolean stocked(int left, long now, long loadedAt) {
        return left > 2 || now < loadedAt + RADIO_LOAD - RADIO_REFILL;
    }

    private static final long RADIO_RESUME_QUIET = 3000;

    /**
     * 소리가 다시 나기 시작할 때 편성 위치를 맞춰 볼까: 방금 대기열을 넣은 뒤라면(그 읽기로 잠깐 멈췄다 이어진 것) 보지 않는다.
     * 파일 읽기가 느려 그 사이 1.5초 넘게 밀려도 다시 넣기 → 또 밀림 … 으로 되풀이하지 않게 (어긋남은 5초 tick이 맞춘다)
     */
    static boolean resyncOnResume(long now, long loadedAt) {
        return now - loadedAt >= RADIO_RESUME_QUIET;
    }

    private Player.Commands panelCommands() {
        Player.Commands all = MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS;
        return radio() ? radioStepCommands(all.buildUpon().remove(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM).build(), player != null && player.getPlayWhenReady()) : all;
    }

    private String radioTitle = "", radioGenre = ""; // 시스템 재생 패널에 보일 채널 이름 (라디오가 켜지고 꺼질 때·채널을 넘길 때 다시 읽는다)
    private byte[] radioArt;

    private MediaMetadata radioMetadata(MediaMetadata m) {
        if (radioArt == null) {
            try (java.io.InputStream in = getResources().openRawResource(R.drawable.radio_art)) {
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                radioArt = out.toByteArray();
            } catch (java.io.IOException e) { radioArt = new byte[0]; }
        }
        MediaMetadata.Builder b = m.buildUpon().setTitle(radioTitle.isEmpty() ? "라디오" : radioTitle).setDisplayTitle(null).setSubtitle(null).setDescription(null)
                .setArtist(radioGenre.isEmpty() ? null : radioGenre).setAlbumTitle(null).setAlbumArtist(null).setArtworkUri(null).setDurationMs(null);
        if (radioArt.length > 0) b.setArtworkData(radioArt, MediaMetadata.PICTURE_TYPE_FRONT_COVER);
        return b.build();
    }

    private void readRadioTitle() {
        String cur = prefs.getString(K_RADIO, "");
        radioTitle = ""; radioGenre = "";
        if (cur.isEmpty()) { TapeWidget.setRadio(this, "", ""); return; }
        JSONObject all = App.get().db.prefs().optJSONObject("radioCh");
        String no = "";
        for (String[] c : radioOrder(all)) if (c[0].equals(cur)) { radioTitle = c[1]; no = c[2]; }
        JSONObject ch = all == null ? null : all.optJSONObject(cur);
        radioGenre = genreText(ch == null ? null : ch.optJSONObject("rule"));
        TapeWidget.setRadio(this, radioTitle.isEmpty() ? "라디오" : radioTitle, no); // 위젯도 카세트 대신 라디오 (F-18.2)
    }

    /** 채널의 대표 장르: 장르 조건 「록/메탈 · 재즈」, 없으면 OST만이면 「OST」, 그 밖엔 「모든 장르」 (js/radio.js genreText와 같은 규칙) */
    static String genreText(@Nullable JSONObject rule) {
        JSONArray g = rule == null ? null : rule.optJSONArray("genres");
        if (g != null && g.length() > 0) {
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < g.length(); i++) { if (i > 0) b.append(" · "); b.append(g.optString(i)); }
            return b.toString();
        }
        return rule != null && rule.optBoolean("ost", false) ? "OST" : "모든 장르";
    }

    private void radioCommands() {
        if (session == null) return;
        readRadioTitle();
        MediaSession.ControllerInfo c = session.getMediaNotificationControllerInfo();
        if (c != null) session.setAvailableCommands(c, MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS, panelCommands());
    }

    /**
     * 채널 번호 순서 (js/radio.js numbered와 같은 규칙): 적어 둔 번호(소수 첫째 자리까지, 89.1), 없으면 만든 순서로 가장 큰 번호의 정수 부분 다음부터.
     * 돌려주는 것: [id, 이름, 번호] 번호 순 (번호는 화면과 같게 89.1 · 7)
     */
    static List<String[]> radioOrder(JSONObject all) {
        List<Object[]> L = new ArrayList<>();
        double max = 0;
        if (all != null) for (Iterator<String> it = all.keys(); it.hasNext(); ) {
            String id = it.next();
            JSONObject c = all.optJSONObject(id);
            if (c == null || c.optString("name").isEmpty()) continue;
            double no = c.optDouble("no", 0);
            if (!(no > 0)) no = 0;
            max = Math.max(max, no);
            L.add(new Object[]{id, c.optString("name"), no, c.optLong("at", 0)});
        }
        long top = (long) Math.floor(max);
        List<Object[]> none = new ArrayList<>();
        for (Object[] c : L) if ((double) c[2] <= 0) none.add(c);
        none.sort((a, b) -> Long.compare((long) a[3], (long) b[3]));
        for (Object[] c : none) c[2] = (double) ++top;
        L.sort((a, b) -> (double) a[2] != (double) b[2] ? Double.compare((double) a[2], (double) b[2]) : Long.compare((long) a[3], (long) b[3]));
        List<String[]> out = new ArrayList<>();
        for (Object[] c : L) out.add(new String[]{(String) c[0], (String) c[1], noText((double) c[2])});
        return out;
    }

    /** 채널 번호 글자: 정수면 「7」, 아니면 「89.1」 (js의 String(no)와 같게) */
    static String noText(double no) {
        double r = Math.round(no * 10) / 10.0;
        return r == Math.rint(r) ? String.valueOf((long) r) : String.valueOf(r);
    }

    /** 다음(1)·이전(-1) 채널로. 끝에서는 처음으로 돌고, 방송 시간이 아니거나 곡이 없는 채널도 건너뛰지 않는다 (들어가면 조용할 뿐, F-23.15·F-23.19) */
    void radioStep(int dir) {
        if (!player.getPlayWhenReady()) return; // 꺼진 동안은 넘기지 않는다 (위젯 손잡이 포함, F-23.15). 켜면 듣던 채널
        String cur = prefs.getString(K_RADIO, "");
        List<String[]> L = radioOrder(App.get().db.prefs().optJSONObject("radioCh"));
        int n = L.size(), i = -1;
        for (int k = 0; k < n; k++) if (L.get(k)[0].equals(cur)) i = k;
        int base = i >= 0 ? i : dir > 0 ? -1 : n; // 듣던 채널이 지워졌으면 처음(다음)·끝(이전)부터
        for (int k = 1; k <= n; k++) {
            String[] c = L.get(((base + dir * k) % n + n) % n);
            if (c[0].equals(cur)) continue;
            prefs.edit().putString(K_RADIO, c[0]).commit();
            try { radioMeta = new JSONObject().put("ctx", new JSONObject().put("type", "radio").put("id", c[0]).put("name", c[1])).put("shuffle", false); } catch (Exception ignored) {}
            player.play();
            radioSync(true);
            publishNow();
            return;
        }
    }

    private boolean radioSoft; // 채널 설정을 고쳤다: 지금 곡이 끝나 무음(곡 뒤 쉼)에 들어서면 새 편성으로 갈아 넣는다 (F-23.5)

    /**
     * 화면이 듣는 채널의 설정을 고쳐 지금 곡 뒤 편성을 다시 짰다. 지금 곡은 그대로 두고(다시 넣으면 끊긴다) 예전 안내 예약만 지운 뒤,
     * 곡이 끝나 무음에 들어서면 그때 새 편성으로 다시 넣는다 (들리는 끊김 없음). 멈춰 있으면 다음에 틀 때 새 편성을 읽는다
     */
    static void radioEdited(String ch) {
        PlaybackService s = self;
        if (s == null || ch == null) return;
        s.h.post(() -> {
            if (s.player == null || !s.radio() || !ch.equals(s.prefs.getString(K_RADIO, ""))) return;
            s.cueGen++; // 예전 편성으로 걸어 둔 안내는 읽지 않는다
            if (!s.player.getPlayWhenReady()) return;
            s.radioSoft = true;
            s.h.removeCallbacks(s.xfTick); s.h.post(s.xfTick);
        });
    }
    /** radioSoft일 때: 지금 항목이 곡 뒤 무음(또는 조용한 항목)에 들어섰으면 새 편성으로 */
    private void radioSoftStep() {
        if (!radioSoft) return;
        if (!radio()) { radioSoft = false; return; }
        int i = player.getCurrentMediaItemIndex();
        boolean quiet = i >= 0 && i < air.size() && air.get(i).length < 3;
        if (quiet || i < 0 || i >= air.size() || player.getCurrentPosition() >= air.get(i)[2]) { radioSoft = false; radioSync(true); }
    }

    /** 화면에서 채널을 틀었다 (편성은 화면이 미리 짜 둠) → 지금 방송 지점으로 */
    static void radioKick() {
        PlaybackService s = self;
        if (s != null) s.h.post(() -> s.radioSync(true));
    }

    /**
     * 지금 곡·지점이 편성과 맞는지 보고, 어긋났거나(1.5초 넘게) 대기열이 바닥나 가면 편성의 지금부터 다시 넣는다.
     * 방송 시간이 아니거나 편성이 없으면 소리 없는 항목으로 켜 둔다(조용한 채널, F-23.19). force면 맞아도 다시 넣는다
     */
    void radioSync(boolean force) {
        if (player == null || !radio() || !player.getPlayWhenReady()) return;
        if (force) readRadioTitle(); // 채널을 넘기면 대기열보다 먼저 패널 제목을 바꿔 둔다
        long now = System.currentTimeMillis();
        int i = player.getCurrentMediaItemIndex(), n = player.getMediaItemCount();
        if (!force && n == 1 && air.size() == 1 && RADIO_QUIET_ID.equals(player.getMediaItemAt(0).mediaId)
                && now < air.get(0)[0] + air.get(0)[1]) return; // 조용히 기다리는 중 (끝나면 STATE_ENDED에서 다시 본다)
        if (!force && n == air.size() && i >= 0 && i < n && stocked(n - i, now, radioLoadedAt)) {
            long[] a = air.get(i);
            long want = now - a[0];
            if (want >= 0 && want < a[1] && Math.abs(player.getCurrentPosition() - want) <= RADIO_SLACK) return; // 맞다
        }
        // 방금 끝나 쉬는 중인 곡도 읽으려고 조금 앞에서부터
        JSONArray r = App.get().db.radioRange(prefs.getString(K_RADIO, ""), now - RADIO_GAP - 2000, now + RADIO_LOAD);
        int n0 = r.length();
        long[] st = new long[n0], du = new long[n0];
        for (int k = 0; k < n0; k++) { JSONArray it = r.optJSONArray(k); st[k] = it == null ? 0 : it.optLong(0); du[k] = it == null ? 0 : it.optLong(2); }
        if (radioSources == null) radioSources = new DefaultMediaSourceFactory(this);
        List<MediaSource> list = new ArrayList<>();
        air.clear();
        for (int k = 0; k < n0; k++) {
            // 곡 뒤 쉼: 다음 곡 시작까지 비는 시간이 쉼 길이쯤이면 그만큼 (방송 시간이 끝나 길게 비는 것·쉼 없이 짠 예전 편성은 0)
            long gap = k + 1 < n0 ? st[k + 1] - (st[k] + du[k]) : 0;
            if (gap <= 0 || (gap > RADIO_MAX_GAP && !reqGap(gap))) gap = 0;
            if (st[k] + du[k] + gap <= now) continue; // 이미 지나간 곡
            JSONArray it = r.optJSONArray(k);
            MediaItem m = it == null ? null : App.get().library.toMediaItem(it.optString(1));
            if (m == null) continue; // 파일이 없어진 곡은 건너뛴다
            MediaSource song = radioSources.createMediaSource(m);
            // 곡 끝에 소리 없는 쉼을 붙여 한 곡으로: 쉬는 동안도 재생 중이라 화면·알림이 멈춤으로 바뀌지 않는다
            list.add(gap == 0 ? song : new ConcatenatingMediaSource2.Builder().setMediaItem(m)
                    .add(song, du[k]).add(new SilenceMediaSource(gap * 1000), gap).build());
            air.add(new long[]{st[k], du[k] + gap, du[k]});
        }
        if (list.isEmpty() || air.get(0)[0] > now) { // 방송 시간이 아니다 (또는 편성이 없다)
            // 막지 않고 켜 둔 채 조용히: 첫 곡 시작까지(길어도 1분씩) 소리 없는 항목을 튼다. 끝나면 다시 편성을 보고,
            // 그사이 방송이 시작됐거나 화면이 새 곡으로 편성을 짰으면 그때부터 들린다
            cueGen++; // 조용한 동안은 읽을 안내가 없다
            if (force) noiseJump = true; // 채널을 바꿔 들어왔다 (F-23.22)
            long wait = list.isEmpty() ? RADIO_QUIET : Math.max(1000, Math.min(RADIO_QUIET, air.get(0)[0] - now));
            MediaItem quiet = new MediaItem.Builder().setMediaId(RADIO_QUIET_ID).build();
            air.clear();
            air.add(new long[]{now, wait});
            player.setRepeatMode(Player.REPEAT_MODE_OFF);
            player.setMediaSources(java.util.Collections.singletonList(new ConcatenatingMediaSource2.Builder().setMediaItem(quiet)
                    .add(new SilenceMediaSource(wait * 1000), wait).build()), 0, 0);
            player.prepare();
            return;
        }
        player.setRepeatMode(Player.REPEAT_MODE_OFF);
        long from = Math.max(0, now - air.get(0)[0]);
        player.setVolume(fadeGain(from, air.get(0)[2]) * sleepK); // 곡 뒤 쉼에서 틀면 소리 0 (F-23.20), 수면 타이머 끝이면 줄인 채 (F-24)
        radioLoadedAt = now;
        player.setMediaSources(list, 0, from);
        player.prepare();
        scheduleCues(r, now);
    }

    // ───── 라디오 안내 (F-23.13·14): 편성의 쉼 길이로 무엇을 읽을지 정하고(js/radio.js cues와 같은 규칙), 그 시각에 읽는다 ─────
    private TextToSpeech tts;
    private boolean ttsOk;
    private int cueGen; // 편성을 다시 넣으면 올려, 예전에 걸어 둔 안내는 읽지 않는다

    /** 시각 안내 문장 (js/radio.js hourText와 같음). m: 알리는 때의 분, at: 앞 곡이 끝난 시각 (두 문장을 번갈아 고름) */
    static String hourText(int h, int m, long at) {
        String p = h == 0 ? "밤" : h == 12 ? "낮" : h < 6 ? "새벽" : h < 12 ? "오전" : h < 18 ? "오후" : h < 21 ? "저녁" : "밤";
        String hm = p + " " + (h % 12 == 0 ? 12 : h % 12) + "시";
        if (m == 0) return "지금 시각 " + hm + "입니다";
        return Math.floorMod(Math.floorDiv(at, 4000L), 2L) == 1 ? "지금 시각 " + hm + " " + m + "분 지나고 있습니다" : "지금 시각 " + hm + " " + m + "분입니다";
    }
    /** 이름 뒤 주격 조사 이·가 (js/radio.js josaIga와 같음) */
    static String josaIga(String name) {
        String s = (name == null ? "" : name).replaceAll("[\\s)\\]}'\"’.!?~]+$", "");
        if (s.isEmpty()) return "가";
        char c = s.charAt(s.length() - 1);
        if (c >= 0xAC00 && c <= 0xD7A3) return (c - 0xAC00) % 28 != 0 ? "이" : "가";
        if (c >= '0' && c <= '9') return "013678".indexOf(c) >= 0 ? "이" : "가";
        if (c >= 'A' && c <= 'Z' && s.matches(".*[A-Z]{2}$")) return "LMNR".indexOf(c) >= 0 ? "이" : "가";
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) return s.matches("(?is).*(ng|[lmn])$") ? "이" : "가";
        return "가";
    }
    // 「|」 자리에서 RADIO_PAUSE만큼 쉬고 읽는다 (js/radio.js INTROS와 같음). {g}: 가수 이름 뒤 이·가
    private static final String[] INTROS = {"이어서 들으실 곡은|{a}의|{t}입니다", "지금 바로 만나보실 노래,|{a}{g} 부릅니다.|{t}", "{a}의|{t} 띄워드립니다", "{a}의|{t}"};
    private static final long RADIO_PAUSE = 200;
    /** 곡 소개 문장 (js/radio.js introText와 같음). 문장은 앞 곡이 끝난 시각(start)으로 골라 PC와 같은 말을 한다 */
    static String introText(long start, String title, String artist) {
        if (title == null || title.isEmpty()) title = "제목 없음";
        String a = artist == null ? "" : artist.split(",")[0].trim();
        if (!a.isEmpty()) a = speakTitle(a);
        String s = a.isEmpty() ? "이어서 들으실 곡은|{t}입니다" : INTROS[(int) ((start / 1000) % INTROS.length)];
        return s.replace("{a}", a).replace("{g}", josaIga(a)).replace("{t}", speakTitle(title));
    }
    /** 가수 이름·제목의 괄호와 그 안은 읽지 않는다. 다 빼면 비는 이름은 그대로 (js/radio.js speakTitle과 같음, F-23.14) */
    static String speakTitle(String t) {
        String s = t.replaceAll("\\([^)]*\\)|\\[[^\\]]*\\]|\\{[^}]*\\}|<[^>]*>|（[^）]*）|【[^】]*】|〈[^〉]*〉|《[^》]*》|［[^］]*］", " ").replaceAll("\\s+", " ").trim();
        return s.isEmpty() ? t.trim() : s;
    }
    /** 곡 뒤 쉼에서 읽을 것과 때 */
    static final class Cue { String chime, intro; long chimeAt, introAt; }

    /** 쉼 길이 gap(ms)의 끝자리로 읽을 안내와 때를 정한다 (js/radio.js partsOf·cues와 같음). 지금 규칙의 쉼이 아니면 빈 것. end: 앞 곡이 끝나는 시각 */
    static Cue cue(long end, long gap, String nextTitle, String nextArtist) { return cue(end, gap, nextTitle, nextArtist, null); }

    /** story: 다음 곡이 신청곡이면 사연 (F-25.10, 비었으면 "") */
    static Cue cue(long end, long gap, String nextTitle, String nextArtist, String story) {
        Cue out = new Cue();
        if (reqGap(gap)) {
            boolean chime = gap % 10 == 9;
            if (chime) {
                Calendar c = Calendar.getInstance(); c.setTimeInMillis(end + RADIO_PAD);
                out.chime = hourText(c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE), end); out.chimeAt = end + RADIO_PAD;
            }
            out.intro = reqText(end, nextTitle, nextArtist, story); out.introAt = end + RADIO_PAD + (chime ? RADIO_CHIME + RADIO_MID : 0);
            return out;
        }
        if (gap <= 0 || gap > RADIO_MAX_GAP) return out;
        int f = (int) (gap % 10);
        boolean chime, intro;
        if (f == 4) { if (gap != RADIO_CHIME_REST) return out; chime = true; intro = false; }
        else if (f == 1 || f == 5) {
            chime = f == 5; intro = true;
            long ms = gap - f - 2 * RADIO_PAD - (chime ? RADIO_CHIME + RADIO_MID : 0);
            if (ms < RADIO_INTRO_MIN || ms > RADIO_INTRO_MAX + 10) return out;
        } else return out;
        if (chime) {
            Calendar c = Calendar.getInstance(); c.setTimeInMillis(end + RADIO_PAD);
            out.chime = hourText(c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE), end); out.chimeAt = end + RADIO_PAD;
        }
        if (intro) { out.intro = introText(end, nextTitle, nextArtist); out.introAt = end + RADIO_PAD + (chime ? RADIO_CHIME + RADIO_MID : 0); }
        return out;
    }

    private void scheduleCues(JSONArray r, long now) {
        final int gen = ++cueGen;
        final String ch = prefs.getString(K_RADIO, "");
        for (int k = 0; k + 1 < r.length(); k++) {
            JSONArray a = r.optJSONArray(k), n = r.optJSONArray(k + 1);
            if (a == null || n == null) continue;
            long st = a.optLong(0), du = a.optLong(2), ns = n.optLong(0), end = st + du;
            if (ns < now) continue; // 이미 지나간 쉼
            if (end > now + RADIO_LOAD) break;
            Track t = App.get().library.get(n.optString(1));
            Cue c = cue(end, ns - end, t == null ? null : t.title, t == null ? null : t.artist, n.length() > 3 ? n.optString(3, "") : null);
            if (c.chime != null && c.chimeAt >= now) cueAt(gen, ch, c.chimeAt, c.chime, ns + RADIO_SAY_OVER);
            if (c.intro != null && c.introAt >= now) cueAt(gen, ch, c.introAt, c.intro, ns + RADIO_SAY_OVER);
        }
    }
    /** at에 text를 읽는다. 그사이 편성을 다시 넣었거나(gen) 채널이 바뀌었거나 멈췄으면 읽지 않는다. cutAt: 이때까지 덜 읽었으면 끊는다 (다음 곡 시작 조금 뒤) */
    private void cueAt(int gen, String ch, long at, String text, long cutAt) {
        h.postDelayed(() -> {
            if (gen != cueGen || player == null || !radio() || !player.getPlayWhenReady() || !ch.equals(prefs.getString(K_RADIO, ""))) return;
            if (!say(text)) return;
            if (cutAt > 0) h.postDelayed(() -> { if (gen == cueGen && tts != null) tts.stop(); }, Math.max(0, cutAt - System.currentTimeMillis()));
        }, Math.max(0, at - System.currentTimeMillis()));
    }
    private boolean say(String text) {
        if (tts == null || !ttsOk || text == null || text.isEmpty()) return false;
        String[] parts = text.split("\\|");
        for (int i = 0; i < parts.length; i++) {
            String p = parts[i].trim();
            if (p.isEmpty()) continue;
            String id = "radio-" + SystemClock.elapsedRealtime() + "-" + i;
            if (i > 0) tts.playSilentUtterance(RADIO_PAUSE, TextToSpeech.QUEUE_ADD, id + "-p");
            tts.speak(p, TextToSpeech.QUEUE_ADD, null, id);
        }
        return true;
    }
    /** 채널 창의 안내 미리 듣기 (폰 화면은 읽기 기능이 없어 재생 서비스가 읽는다). 읽을 수 없으면 false */
    static boolean preview(String text) {
        PlaybackService s = self;
        if (s == null || s.tts == null || !s.ttsOk) return false;
        s.h.post(() -> { if (s.tts != null) { s.tts.stop(); s.say(text); } });
        return true;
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
            if (radioMeta != null) { b.put("meta", radioMeta); radioMeta = null; }
            App.get().now.publish(NowSync.PHONE, b);
        } catch (Exception ignored) {}
    }

    /** 다른 기기(PC)의 조작을 재생기에 반영한다. 서버 스레드에서 불려도 재생기 스레드에서 처리한다 */
    // 수면 타이머 (F-24): 폰이 소리를 낼 때 끝나는 때가 되면 멈춘다. 「시간 맞춰」는 마지막 SLEEP_FADE 동안 sleepK로 소리를 줄이고,
    // 「곡 끝까지」(F-24.5)는 그때 듣던 곡(sleepItem)이 끝나면 멈춘다: 라디오는 곡 길이(뒤 쉼·안내 전)에서, 그 밖엔 다음 곡으로 넘어가기 직전에
    private static final long SLEEP_FADE = 10_000;
    private float sleepK = 1f;
    private String sleepItem = null;
    private final Runnable sleepTick = new Runnable() {
        @Override public void run() {
            NowSync ns = App.get().now;
            long at = ns.sleepAt();
            if (at <= 0) { setSleepK(1f); sleepItem = null; return; }
            long left = at - System.currentTimeMillis();
            boolean mine = ns.isOwner(NowSync.PHONE), song = ns.sleepSong();
            if (left <= 0) {
                if (mine) {
                    if (song && player != null && player.getPlayWhenReady() && !songOver()) { h.postDelayed(this, 100); return; } // 곡 끝을 기다린다
                    if (player != null) player.pause();
                    setSleepK(1f);
                    sleepItem = null;
                    ns.sleepDone(at);
                    return;
                }
                // PC가 소리를 내면 PC가 멈추고 끈다. PC 창이 닫혀 아무도 끄지 않으면 조금 뒤 여기서 끈다 (곡 끝을 기다리는 동안은 그대로)
                if (!song && left < -5000) { ns.sleepDone(at); return; }
                h.postDelayed(this, 1000);
                return;
            }
            sleepItem = null;
            setSleepK(mine && !song && left < SLEEP_FADE ? left / (float) SLEEP_FADE : 1f);
            h.postDelayed(this, left < SLEEP_FADE + 1500 ? 100 : 1000);
        }
    };

    /** 「곡 끝까지」: 시간이 됐을 때 듣던 곡이 끝났는지. 처음 부를 때 그 곡을 기억한다 */
    private boolean songOver() {
        MediaItem it = player.getCurrentMediaItem();
        String id = it == null ? null : it.mediaId;
        if (sleepItem == null) { sleepItem = id == null ? "" : id; return id == null; }
        if (id == null || !id.equals(sleepItem)) return true; // 다음 곡으로 넘어갔다
        long pos = player.getCurrentPosition(), dur = player.getDuration();
        int i = player.getCurrentMediaItemIndex();
        if (radio() && i >= 0 && i < air.size() && air.get(i).length > 2) dur = air.get(i)[2]; // 라디오: 뒤 쉼·안내 전 곡 길이
        return dur > 0 && pos >= dur - 150;
    }

    private void setSleepK(float k) {
        if (Math.abs(k - sleepK) < 0.001f) return;
        sleepK = k;
        if (player != null && fadeStart < 0) radioFade();
    }

    /** 타이머를 맞추거나 껐다 (NowSync.sleep) */
    static void sleepChanged() {
        PlaybackService s = self;
        if (s != null) s.h.post(() -> { s.h.removeCallbacks(s.sleepTick); s.sleepTick.run(); });
    }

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
            radioFade();
            radioSoftStep();
            noiseSync();
            try { maybeCrossfade(); } catch (Exception e) { dropTail(); }
            if (player.isPlaying() || fadeStart >= 0) h.postDelayed(this, 100);
        }
    };

    /** 설정의 크로스페이드 길이(ms). 꺼져 있으면 0. 화면 상태(폰 DB)를 가끔만 다시 읽는다 */
    // ───── 조용한 채널의 잡음 (F-23.22): 소리 없는 항목(RADIO_QUIET_ID)을 트는 동안 따로 둔 재생기로 잡음을 되풀이한다 ─────
    // 잡음 파일은 화면 파일과 함께 복사된 www/sfx (js/radio.js noiseUrl과 같은 파일·크기). 음악이 아니라 오디오 포커스는 잡지 않는다
    private ExoPlayer noise;
    private String noiseK = "", noiseSet = "c";
    private long noiseReadAt, noiseHoldUntil;
    private boolean noiseJump; // 채널을 바꿨다: 잡음을 잠깐 끊었다가 다른 지점부터 (같은 잡음이 그대로 이어지면 채널이 안 바뀐 것 같다)
    private static final long RADIO_NOISE_HOP = 400; // js/radio.js NOISE_HOP과 같음
    private static final float RADIO_NOISE_VOL = 0.4f; // js/radio.js NOISE_VOL과 같음

    /** 설정 값 → 잡음 열쇠 (js/radio.js noiseOf와 같음): 없으면 「지지직 끊김」(c), "off"면 끔 */
    static String noiseOf(@Nullable String v) {
        if ("off".equals(v)) return "off";
        return "a".equals(v) || "b".equals(v) || "c".equals(v) ? v : "c";
    }

    private void noiseSync() {
        if (player == null) return;
        MediaItem cur = player.getCurrentMediaItem();
        boolean quiet = radio() && player.getPlayWhenReady() && cur != null && RADIO_QUIET_ID.equals(cur.mediaId);
        String k = "off";
        if (quiet) {
            long now = SystemClock.elapsedRealtime();
            if (now - noiseReadAt > 3000) { // 다른 화면에서 설정을 바꿀 수 있어 가끔 다시 읽는다
                noiseReadAt = now;
                JSONObject pr = App.get().db.prefs();
                noiseSet = noiseOf(pr.isNull("radioNoise") ? null : pr.optString("radioNoise"));
            }
            k = noiseSet;
        }
        if ("off".equals(k)) { noiseJump = false; noiseHoldUntil = 0; if (noise != null && noise.getPlayWhenReady()) noise.pause(); return; }
        if (noise == null) {
            noise = new ExoPlayer.Builder(this)
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), false)
                    .build();
            noise.setRepeatMode(Player.REPEAT_MODE_ONE);
        }
        if (!k.equals(noiseK)) {
            noiseK = k;
            noise.setMediaItem(MediaItem.fromUri("asset:///www/sfx/radio-noise-" + k + ".wav"));
            noise.prepare();
        }
        noise.setVolume(RADIO_NOISE_VOL);
        long el = SystemClock.elapsedRealtime();
        if (noiseJump) { noiseJump = false; noise.pause(); noiseHoldUntil = el + RADIO_NOISE_HOP; return; }
        if (noiseHoldUntil > 0) {
            if (el < noiseHoldUntil) return; // 끊긴 사이
            noiseHoldUntil = 0;
            long d = noise.getDuration();
            if (d > 1000) noise.seekTo((long) (Math.random() * (d - 500)));
        }
        if (!noise.getPlayWhenReady()) noise.play();
    }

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

    /** 곡의 pos 지점에서 낼 음량 비율 (js/radio.js fadeGain과 같음): 곡 안은 원래 음량, 곡 뒤 쉼은 0. 앞뒤 페이드는 하지 않는다 (F-23.20) */
    static float fadeGain(long pos, long dur) {
        if (dur <= 0) return 1f;
        return pos < dur ? 1f : 0f;
    }

    /** 라디오 곡 뒤 쉼(붙여 둔 무음)은 곡 길이를 넘으니 0, 그 밖엔 원래 음량 (F-23.20). 수면 타이머 끝 10초는 줄인다 (F-24) */
    private void radioFade() {
        if (fadeStart >= 0) return; // 크로스페이드 중 (라디오에선 하지 않는다)
        int i = player.getCurrentMediaItemIndex();
        float g = 1f;
        if (radio() && i >= 0 && i < air.size() && air.get(i).length > 2) g = fadeGain(player.getCurrentPosition(), air.get(i)[2]);
        g *= sleepK;
        if (Math.abs(player.getVolume() - g) > 0.001f) player.setVolume(g);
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
        boolean idle = player == null || !player.getPlayWhenReady() || player.getMediaItemCount() == 0;
        // 앱을 끄면서 라디오가 멈춰 있으면 라디오도 끝: 다음에 열 때 지난번 채널이 골라져 있지 않게 (프로세스가 살아 있어도)
        if (idle && radio()) {
            cueGen++;
            prefs.edit().putString(K_RADIO, "").commit();
            if (player != null) player.clearMediaItems();
        }
        if (idle) stopSelf();
    }

    @Override public void onDestroy() {
        self = null;
        h.removeCallbacks(sleepTick);
        if (prefs != null) prefs.unregisterOnSharedPreferenceChangeListener(radioPrefs);
        h.removeCallbacks(tick);
        h.removeCallbacks(xfTick);
        dropTail();
        if (noise != null) { noise.release(); noise = null; }
        if (player != null) {
            finishListen(); saveQueue(); TapeWidget.push(this, null);
            try { App.get().now.publish(NowSync.PHONE, new JSONObject().put("playing", false).put("pos", player.getCurrentPosition())); } catch (Exception ignored) {}
        }
        if (session != null) { session.release(); session = null; }
        if (player != null) { player.release(); player = null; }
        if (tts != null) { tts.shutdown(); tts = null; }
        super.onDestroy();
    }
}
