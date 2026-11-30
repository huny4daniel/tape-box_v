package io.github.huny4daniel.musiccollection;

import static org.junit.Assert.assertEquals;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import java.util.ArrayList;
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

    @Test public void f23_15_noChannels() {
        assertEquals(0, PlaybackService.radioOrder(null).size());
    }
}
