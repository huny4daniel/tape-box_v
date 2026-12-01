package io.github.huny4daniel.musiccollection;

import static org.junit.Assert.assertEquals;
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

    @Test public void f23_18_panelGenre() throws Exception {
        assertEquals("록/메탈 · 재즈", PlaybackService.genreText(new JSONObject("{\"genres\":[\"록/메탈\",\"재즈\"]}")));
        assertEquals("OST", PlaybackService.genreText(new JSONObject("{\"ost\":true}")));
        assertEquals("모든 장르", PlaybackService.genreText(null));
    }

    // 안내 문장·읽을 것 (F-23.13·14): js/radio.js cues·introText와 같은 규칙 (tests/model_test.js F-23.13·14)
    private static long at(int h, int m) { Calendar c = Calendar.getInstance(); c.set(2026, 11, 1, h, m, 0); c.set(Calendar.MILLISECOND, 0); return c.getTimeInMillis(); }

    @Test public void f23_13_chimeAfterHourWithMinute() {
        // 2시 59분~3시 3분 곡: 곡 -2초- 「오후 3시 3분입니다」 -2초- 곡
        long s = at(14, 59), d = 240_000, end = s + d;
        long[] p = PlaybackService.restParts(s, d, true, false, s);
        assertEquals(7500, p[0]); assertEquals(2000, p[1]);
        PlaybackService.Cue c = PlaybackService.cue(s, d, p[0], s, end + p[0], "곡", "가수");
        assertEquals("오후 3시 3분입니다", c.chime); assertEquals(end + 2000, c.chimeAt); assertNull(c.intro);
        // 2시 59분 50초에 끝남: 알림 자리가 59분 → 이번엔 없음 (곡 -3초- 곡)
        long s2 = at(15, 0) - 10_000 - 180_000;
        assertEquals(3000, PlaybackService.restParts(s2, 180_000, true, false, s2)[0]);
        // 다음 곡(2시 59분 53초~3시 2분 53초) 뒤에는 알림: 앞 곡 알림 자리 뒤에 3시가 지났다
        long e2 = s2 + 180_000, s3 = e2 + 3000, since = PlaybackService.sinceAfter(e2, s3);
        long[] p3 = PlaybackService.restParts(s3, 180_000, true, false, since);
        assertEquals(7500, p3[0]);
        assertEquals("오후 3시 2분입니다", PlaybackService.cue(s3, 180_000, 7500, since, 0, "곡", "가수").chime);
        // 정각이 없으면 쉼만
        assertEquals(3000, PlaybackService.restParts(at(14, 10), 180_000, true, false, at(14, 10))[0]);
        assertNull(PlaybackService.cue(at(14, 10), 180_000, 3000, at(14, 10), 0, "곡", "가수").chime);
        // 알리는 때가 00분이면 분 없이
        long z = at(23, 57) - 2000;
        assertEquals("자정입니다", PlaybackService.cue(z, 180_000, 7500, z, 0, "곡", "").chime);
        assertEquals("오후 3시 1분입니다", PlaybackService.hourText(15, 1));
        assertEquals("오전 12시 4분입니다", PlaybackService.hourText(0, 4));
    }

    @Test public void f23_14_introSameAsScreen() {
        long s = at(14, 0), d = 180_000, end = s + d, ns = end + 12_000; // 곡 -2초- 소개 8초 -2초- 곡
        PlaybackService.Cue c = PlaybackService.cue(s, d, 12_000, s, ns, "스물셋", "아이유, 다른 가수");
        assertNull(c.chime);
        String[] intros = {"다음 곡은|아이유의|스물셋", "이어서|아이유의|스물셋 듣겠습니다", "아이유,|스물셋", "이번에 들으실 곡은|아이유의|스물셋입니다"};
        assertEquals(intros[(int) ((ns / 1000) % 4)], c.intro); assertEquals(end + 2000, c.introAt);
        assertEquals("다음 곡은|스물셋", PlaybackService.introText(ns, "스물셋", ""));
        assertEquals("봄날", PlaybackService.speakTitle("봄날 (Spring Day) [Live]"));
        assertEquals("사랑 다시", PlaybackService.speakTitle("사랑（Remix）다시"));
        assertEquals("(Intro)", PlaybackService.speakTitle("(Intro)"));
        // 둘 다: 곡 -2초- 시각 -1초- 소개 -2초- 곡
        long s2 = at(14, 58);
        long[] both = PlaybackService.restParts(s2, d, true, true, s2);
        assertEquals(16_500, both[0]); assertEquals(2000, both[1]); assertEquals(6500, both[2]);
        PlaybackService.Cue cb = PlaybackService.cue(s2, d, both[0], s2, s2 + d + both[0], "스물셋", "아이유");
        assertEquals("오후 3시 1분입니다", cb.chime); assertEquals(s2 + d + 6500, cb.introAt);
    }

    @Test public void f23_20_fadeSameAsScreen() {
        long d = 200_000;
        assertEquals(0f, PlaybackService.fadeGain(0, d), 1e-6);
        assertEquals(0.5f, PlaybackService.fadeGain(2500, d), 1e-6);
        assertEquals(1f, PlaybackService.fadeGain(100_000, d), 1e-6);
        assertEquals(0.5f, PlaybackService.fadeGain(d - 2500, d), 1e-6);
        assertEquals(0f, PlaybackService.fadeGain(d + 1000, d), 1e-6);
    }

    @Test public void f23_15_noChannels() {
        assertEquals(0, PlaybackService.radioOrder(null).size());
    }
}
