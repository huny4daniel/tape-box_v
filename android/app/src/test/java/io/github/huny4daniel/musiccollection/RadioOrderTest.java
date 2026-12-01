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

    @Test public void f23_13_chimeByGapLength() {
        long s = at(14, 59), d = 240_000, end = s + d;
        String[] c = PlaybackService.cueTexts(s, d, 6000, end + 6000, "곡", "가수"); // 쉼 3초 + 알림 3초
        assertEquals("오후 3시입니다", c[0]); assertNull(c[1]);
        String[] none = PlaybackService.cueTexts(s, d, 3000, end + 3000, "곡", "가수"); // 쉼만
        assertNull(none[0]); assertNull(none[1]);
        assertEquals("자정입니다", PlaybackService.cueTexts(at(23, 57), 180_000, 6000, 0, "곡", "")[0]);
    }

    @Test public void f23_14_introSameAsScreen() {
        long s = at(14, 0), d = 180_000, ns = s + d + 9000;
        String[] c = PlaybackService.cueTexts(s, d, 9000, ns, "스물셋", "아이유, 다른 가수"); // 쉼 3초 + 소개 6초
        assertNull(c[0]);
        String[] intros = {"다음 곡은 아이유의 스물셋", "이어서 아이유의 스물셋 듣겠습니다", "아이유, 스물셋", "이번에 들으실 곡은 아이유의 스물셋입니다"};
        assertEquals(intros[(int) ((ns / 1000) % 4)], c[1]);
        assertEquals("다음 곡은 스물셋", PlaybackService.introText(ns, "스물셋", ""));
        String[] both = PlaybackService.cueTexts(at(14, 58), d, 12_000, 0, "스물셋", "아이유"); // 쉼 + 알림 + 소개
        assertEquals("오후 3시입니다", both[0]);
    }

    @Test public void f23_15_noChannels() {
        assertEquals(0, PlaybackService.radioOrder(null).size());
    }
}
