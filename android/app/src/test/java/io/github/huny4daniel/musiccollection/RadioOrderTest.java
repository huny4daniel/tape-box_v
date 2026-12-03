package io.github.huny4daniel.musiccollection;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertNull;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;

/** 잠금 화면에서 채널을 넘기는 순서 (F-23.15). 화면의 js/radio.js numbered와 같은 규칙이어야 한다 (tests/model_test.js F-23.5) */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, application = android.app.Application.class) // App(서버를 띄움) 대신 빈 Application
public class RadioOrderTest {
    @Test public void f23_15_orderByNumberThenCreatedForMissing() throws Exception {
        JSONObject all = new JSONObject("{\"a\":{\"name\":\"가\",\"at\":30},\"b\":{\"name\":\"나\",\"no\":5,\"at\":10},"
                + "\"c\":{\"name\":\"다\",\"at\":20},\"d\":{\"name\":\"라\",\"no\":2,\"at\":40},\"f\":{\"at\":1}}");
        List<String> ids = new ArrayList<>();
        for (String[] c : PlaybackService.radioOrder(all)) ids.add(c[0]);
        assertEquals(List.of("d", "b", "c", "a"), ids);
    }

    // 소수 번호 (CH 89.1): 순서는 숫자 크기로, 번호가 없는 채널은 가장 큰 번호의 정수 부분 다음
    @Test public void f23_5_decimalNumbers() throws Exception {
        JSONObject all = new JSONObject("{\"a\":{\"name\":\"가\",\"no\":7.5,\"at\":1},\"b\":{\"name\":\"나\",\"no\":7,\"at\":2},"
                + "\"c\":{\"name\":\"다\",\"at\":3},\"d\":{\"name\":\"라\",\"no\":10.1,\"at\":4}}");
        List<String> got = new ArrayList<>();
        for (String[] c : PlaybackService.radioOrder(all)) got.add(c[0] + ":" + c[2]);
        assertEquals(List.of("b:7", "a:7.5", "d:10.1", "c:11"), got);
    }

    @Test public void f23_18_panelGenre() throws Exception {
        assertEquals("록/메탈 · 재즈", PlaybackService.genreText(new JSONObject("{\"genres\":[\"록/메탈\",\"재즈\"]}")));
        assertEquals("OST", PlaybackService.genreText(new JSONObject("{\"ost\":true}")));
        assertEquals("모든 장르", PlaybackService.genreText(null));
    }

    // 안내 문장·읽을 것 (F-23.13·14): js/radio.js cues·introText와 같은 규칙 (tests/model_test.js F-23.13·14)
    private static long at(int h, int m) { Calendar c = Calendar.getInstance(); c.set(2026, 11, 1, h, m, 0); c.set(Calendar.MILLISECOND, 0); return c.getTimeInMillis(); }

    @Test public void f23_13_chimeByGapMark() {
        // 쉼 끝자리 4 = 시각 알림: 곡 -2초- 「지금 시각 오후 3시 3분…」 -2초- 곡 (js/radio.js에서 짠 편성)
        long end = at(15, 3);
        PlaybackService.Cue c = PlaybackService.cue(end, 9504, "곡", "가수");
        assertEquals(PlaybackService.hourText(15, 3, end), c.chime); assertTrue(c.chime.startsWith("지금 시각 오후 3시 3분"));
        assertEquals(end + 2000, c.chimeAt); assertNull(c.intro);
        // 끝자리 0이면 쉼만, 예전 규칙의 쉼(7500, 시각 자리를 늘리기 전 7502)도 읽지 않는다
        assertNull(PlaybackService.cue(end, 3000, "곡", "가수").chime);
        assertNull(PlaybackService.cue(end, 7500, "곡", "가수").chime);
        assertNull(PlaybackService.cue(end, 7502, "곡", "가수").chime);
        // 알리는 때가 00분이면 분 없이, 두 문장을 번갈아, 때를 부르는 말 (tests/model_test.js와 같은 값)
        assertEquals("지금 시각 밤 12시입니다", PlaybackService.cue(at(23, 59) + 58_000, 9504, "곡", "").chime);
        assertEquals("지금 시각 오전 7시 30분 지나고 있습니다", PlaybackService.hourText(7, 30, 4000));
        assertEquals("지금 시각 저녁 6시 10분입니다", PlaybackService.hourText(18, 10, 0));
        assertEquals("지금 시각 새벽 3시 5분입니다", PlaybackService.hourText(3, 5, 0));
        assertEquals("지금 시각 오후 3시입니다", PlaybackService.hourText(15, 0, 4000));
        assertEquals("지금 시각 밤 10시 1분입니다", PlaybackService.hourText(22, 1, 0));
        assertEquals("지금 시각 밤 12시 4분입니다", PlaybackService.hourText(0, 4, 0));
        assertEquals("지금 시각 낮 12시입니다", PlaybackService.hourText(12, 0, 0));
    }

    @Test public void f23_14_introSameAsScreen() {
        long end = at(14, 3), gap = 2000 + 4830 + 2000 + 1; // 끝자리 1 = 소개, 소개 자리 4.83초
        PlaybackService.Cue c = PlaybackService.cue(end, gap, "스물셋", "아이유, 다른 가수");
        assertNull(c.chime);
        String[] intros = {"이어서 들으실 곡은|아이유의|스물셋입니다", "지금 바로 만나보실 노래,|아이유가 부릅니다.|스물셋", "아이유의|스물셋 띄워드립니다", "아이유의|스물셋"};
        assertEquals(intros[(int) ((end / 1000) % 4)], c.intro); assertEquals(end + 2000, c.introAt); // 문장은 앞 곡 끝 시각으로
        assertEquals("이어서 들으실 곡은|스물셋입니다", PlaybackService.introText(end, "스물셋", ""));
        assertEquals("지금 바로 만나보실 노래,|성시경이 부릅니다.|거리에서", PlaybackService.introText(1000, "거리에서", "성시경"));
        String[] names = {"아이유", "성시경", "Queen", "Coldplay", "BTS", "AKMU", "2NE1", "Eminem", "Ed Sheeran"}, ga = {"가", "이", "이", "가", "가", "가", "이", "이", "이"};
        for (int i = 0; i < names.length; i++) assertEquals(names[i], ga[i], PlaybackService.josaIga(names[i]));
        assertEquals("봄날", PlaybackService.speakTitle("봄날 (Spring Day) [Live]"));
        assertEquals("사랑 다시", PlaybackService.speakTitle("사랑（Remix）다시"));
        assertEquals("(Intro)", PlaybackService.speakTitle("(Intro)"));
        // 가수 이름의 괄호 안도 읽지 않는다 (tests/model_test.js F-23.14 괄호)
        assertEquals("아이유의|스물셋 띄워드립니다", PlaybackService.introText(2000, "스물셋 (Live) [Remastered]", "아이유 (IU)"));
        assertEquals("지금 바로 만나보실 노래,|이소라가 부릅니다.|널", PlaybackService.introText(1000, "널 〈Acoustic〉", "이소라《Sora》"));
        // 끝자리 5 = 둘 다: 곡 -2초- 시각(5.5초) -1초- 소개 -2초- 곡
        long e2 = at(15, 1);
        PlaybackService.Cue cb = PlaybackService.cue(e2, 2000 + 5500 + 1000 + 5000 + 2000 + 5, "스물셋", "아이유");
        assertTrue(cb.chime.startsWith("지금 시각 오후 3시 1분")); assertEquals(e2 + 2000, cb.chimeAt); assertEquals(e2 + 8500, cb.introAt);
        assertNull(PlaybackService.cue(e2, 2000 + 3500 + 1000 + 5000 + 2000 + 3, "스물셋", "아이유").chime); // 늘리기 전의 둘 다 쉼
        // 소개 자리가 너무 짧거나 긴 쉼은 지금 규칙이 아니다
        assertNull(PlaybackService.cue(end, 2000 + 500 + 2000 + 1, "곡", "가수").intro);
    }

    @Test public void f23_15_stepAlwaysAvailable() {
        // 대기열에 다음 곡이 없어도(조용한 채널·방송 끝 무렵) 잠금 화면·위젯의 이전·다음이 막히지 않는다
        androidx.media3.common.Player.Commands c = PlaybackService.withStep(androidx.media3.common.Player.Commands.EMPTY);
        assertTrue(c.contains(androidx.media3.common.Player.COMMAND_SEEK_TO_NEXT));
        assertTrue(c.contains(androidx.media3.common.Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM));
        assertTrue(c.contains(androidx.media3.common.Player.COMMAND_SEEK_TO_PREVIOUS));
        assertTrue(c.contains(androidx.media3.common.Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM));
    }

    @Test public void f23_19_noRefillLoopNearOffAir() {
        // 방송이 곧 끝나 남은 곡이 둘 이하여도, 방금 넣은 대기열이면 다시 넣지 않는다 (다시 넣기가 끝없이 돌아 소리가 안 났다)
        long t = at(20, 53), loaded = t - 60_000;
        assertTrue(PlaybackService.stocked(2, t, loaded));
        assertTrue(PlaybackService.stocked(1, t, loaded));
        assertTrue(PlaybackService.stocked(3, t, 0));
        assertFalse(PlaybackService.stocked(2, loaded + 6 * 3600_000L - 30 * 60_000L, loaded)); // 넣어 둔 몇 시간치가 바닥나 감 → 다시 채움
    }

    @Test public void f23_15_noStepWhileOff() {
        // 꺼진 동안 잠금 화면·위젯에는 이전·다음 없이 재생(켜기)만 (F-23.15·F-23.18). 켜져 있으면 늘 넘길 수 있다
        androidx.media3.common.Player.Commands base = new androidx.media3.common.Player.Commands.Builder()
                .addAll(androidx.media3.common.Player.COMMAND_PLAY_PAUSE, androidx.media3.common.Player.COMMAND_SEEK_TO_NEXT).build();
        androidx.media3.common.Player.Commands off = PlaybackService.radioStepCommands(base, false), on = PlaybackService.radioStepCommands(base, true);
        assertTrue(off.contains(androidx.media3.common.Player.COMMAND_PLAY_PAUSE));
        assertFalse(off.contains(androidx.media3.common.Player.COMMAND_SEEK_TO_NEXT));
        assertFalse(off.contains(androidx.media3.common.Player.COMMAND_SEEK_TO_PREVIOUS));
        assertTrue(on.contains(androidx.media3.common.Player.COMMAND_SEEK_TO_PREVIOUS));
        assertTrue(on.contains(androidx.media3.common.Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM));
    }

    @Test public void f23_2_resyncWhenSoundResumes() {
        // 다른 앱 소리·버퍼링으로 저절로 멈췄다 이어지면 바로 편성 위치를 맞춘다 (#3). 방금 대기열을 넣느라 멈춘 것이면 다시 넣지 않는다
        long loaded = at(20, 0);
        assertTrue(PlaybackService.resyncOnResume(loaded + 60_000, loaded));
        assertTrue(PlaybackService.resyncOnResume(loaded + 3000, loaded));
        assertFalse(PlaybackService.resyncOnResume(loaded + 500, loaded));
        assertTrue(PlaybackService.resyncOnResume(loaded, 0)); // 아직 넣은 적 없음
    }

    @Test public void f23_22_noiseKeySameAsScreen() {
        // js/radio.js noiseOf와 같음: 없으면 지지직 끊김(c), off면 끔
        assertEquals("c", PlaybackService.noiseOf(null));
        assertEquals("c", PlaybackService.noiseOf("zz"));
        assertEquals("off", PlaybackService.noiseOf("off"));
        assertEquals("a", PlaybackService.noiseOf("a"));
        assertEquals("b", PlaybackService.noiseOf("b"));
    }

    @Test public void f23_20_fadeSameAsScreen() {
        long d = 200_000;
        assertEquals(1f, PlaybackService.fadeGain(0, d), 1e-6); // 앞뒤 페이드 없음
        assertEquals(1f, PlaybackService.fadeGain(5000, d), 1e-6);
        assertEquals(1f, PlaybackService.fadeGain(100_000, d), 1e-6);
        assertEquals(1f, PlaybackService.fadeGain(d - 1000, d), 1e-6);
        assertEquals(0f, PlaybackService.fadeGain(d + 1000, d), 1e-6);
    }

    @Test public void f23_15_noChannels() {
        assertEquals(0, PlaybackService.radioOrder(null).size());
    }

    // 신청곡 안내 (F-25.10): js/radio.js reqText·partsOf와 같은 규칙 (tests/model_test.js F-25.10)
    @Test public void f25_10_requestIntroText() {
        assertEquals("청취자 분께서 신청하신 곡입니다.|오늘 생일이에요|아이유의|스물셋", PlaybackService.reqText(2000, "스물셋 (Live)", "아이유 (IU)", "오늘 생일이에요"));
        assertEquals("청취자 분께서 신청하신 곡입니다.|오늘 생일이에요|아이유가 부릅니다.|스물셋", PlaybackService.reqText(1000, "스물셋", "아이유", "오늘 생일이에요"));
        assertEquals("청취자 분께서 신청하신 곡입니다.|아이유의|스물셋", PlaybackService.reqText(2000, "스물셋", "아이유", ""));
        assertEquals("청취자 분께서 신청하신 곡입니다.|a b|널", PlaybackService.reqText(2000, "널", "", "a|b"));
    }

    @Test public void f25_10_requestGapReadsStory() {
        long end = 1_000_000;
        long gap = 2000 + 30_000 + 2000 + 7; // 안내 자리 30초, 끝자리 7 = 신청곡 안내만
        assertTrue(PlaybackService.reqGap(gap));
        assertFalse(PlaybackService.reqGap(gap + 1));
        assertFalse("예전 규칙의 표시(3)", PlaybackService.reqGap(2000 + 30_000 + 2000 + 3));
        PlaybackService.Cue c = PlaybackService.cue(end, gap, "스물셋", "아이유", "생일");
        assertNull(c.chime);
        assertTrue(c.intro.startsWith("청취자 분께서 신청하신 곡입니다.|생일|"));
        assertEquals(end + 2000, c.introAt);
        // 끝자리 9 = 시각 알림과 함께
        PlaybackService.Cue c7 = PlaybackService.cue(end, 2000 + 5500 + 1000 + 20_000 + 2000 + 9, "스물셋", "아이유", "");
        assertTrue(c7.chime != null && c7.intro != null);
        assertEquals(end + 2000 + 5500 + 1000, c7.introAt);
    }
}
