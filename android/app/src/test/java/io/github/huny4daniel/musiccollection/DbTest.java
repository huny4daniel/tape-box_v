package io.github.huny4daniel.musiccollection;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import androidx.test.core.app.ApplicationProvider;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import java.util.ArrayList;
import java.util.List;

/**
 * 폰 DB 규칙 시험: 화면이 무엇을 보내든 DB가 지키는 것들.
 *
 *     android> gradlew testDebugUnitTest
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, application = android.app.Application.class) // App(서버를 띄움) 대신 빈 Application
public class DbTest {
    private Db db;

    @Before public void open() {
        android.content.Context c = ApplicationProvider.getApplicationContext();
        c.deleteDatabase("collection.db");
        db = new Db(c);
    }

    @After public void close() { db.close(); }

    private static JSONArray arr(String... s) { JSONArray a = new JSONArray(); for (String x : s) a.put(x); return a; }

    private static List<String> list(JSONArray a) {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < a.length(); i++) out.add(a.optString(i));
        return out;
    }

    private String boxOf(String plId) throws Exception {
        String found = null;
        JSONArray all = db.boxes();
        for (int i = 0; i < all.length(); i++) {
            if (list(all.getJSONObject(i).getJSONArray("items")).contains(plId)) {
                assertNull("테이프가 두 상자에 들어 있음: " + plId, found);
                found = all.getJSONObject(i).getString("name");
            }
        }
        return found;
    }

    @Test public void 상자에는_내가_만든_테이프만_한번씩() throws Exception {
        String p1 = db.createPlaylist("하나", arr()).getString("id");
        JSONObject b = db.createBox("상자", arr(p1, "liked", "top", "hist-2026-10", "tmp-1", "없는id", p1));
        assertEquals(List.of(p1), list(b.getJSONArray("items")));
    }

    @Test public void 다른_상자에_넣으면_원래_상자에서_빠진다() throws Exception {
        String p1 = db.createPlaylist("하나", arr()).getString("id");
        String p2 = db.createPlaylist("둘", arr()).getString("id");
        JSONObject a = db.createBox("가", arr(p1, p2));
        JSONObject b = db.createBox("나", arr(p1));
        assertEquals("나", boxOf(p1));
        assertEquals(List.of(p2), list(db.box(a.getString("id")).getJSONArray("items")));

        db.updateBox(a.getString("id"), new JSONObject().put("items", arr(p2, p1)));
        assertEquals("가", boxOf(p1));
        assertEquals(List.of(), list(db.box(b.getString("id")).getJSONArray("items")));
        assertEquals("순서는 보낸 그대로", List.of(p2, p1), list(db.box(a.getString("id")).getJSONArray("items")));
    }

    @Test public void 상자_이름만_바꾸면_테이프는_그대로() throws Exception {
        String p1 = db.createPlaylist("하나", arr()).getString("id");
        String id = db.createBox("가", arr(p1)).getString("id");
        JSONObject b = db.updateBox(id, new JSONObject().put("name", "새 이름"));
        assertEquals("새 이름", b.getString("name"));
        assertEquals(List.of(p1), list(b.getJSONArray("items")));
        assertNull("없는 상자", db.updateBox("없음", new JSONObject().put("name", "x")));
    }

    @Test public void 테이프를_지우면_상자에서도_빠진다() throws Exception {
        String p1 = db.createPlaylist("하나", arr()).getString("id");
        String p2 = db.createPlaylist("둘", arr()).getString("id");
        String b = db.createBox("가", arr(p1, p2)).getString("id");
        db.deletePlaylist(p1);
        assertEquals(List.of(p2), list(db.box(b).getJSONArray("items")));
    }

    @Test public void 이름으로_상자에_넣기() throws Exception {
        String p1 = db.createPlaylist("하나", arr()).getString("id");
        db.putInBoxByName(p1, "가");
        assertEquals("가", boxOf(p1));
        db.putInBoxByName(p1, "나");
        assertEquals("나", boxOf(p1));
        db.putInBoxByName(p1, "나");
        assertEquals(1, db.box(db.boxes().getJSONObject(1).getString("id")).getJSONArray("items").length());
    }

    @Test public void 화면_상태_합치기() throws Exception {
        db.mergePrefs(new JSONObject("{\"tapePlayed\":{\"p1\":1},\"libSort\":{\"albums\":\"recent\"},\"col\":{\"sort\":\"new\"}}"));
        JSONObject p = db.mergePrefs(new JSONObject("{\"tapePlayed\":{\"p2\":2},\"libSort\":{\"albums\":null,\"artists\":\"plays\"},\"col\":null}"));
        assertEquals(1, p.getJSONObject("tapePlayed").getInt("p1"));
        assertEquals(2, p.getJSONObject("tapePlayed").getInt("p2"));
        assertFalse(p.getJSONObject("libSort").has("albums"));
        assertEquals("plays", p.getJSONObject("libSort").getString("artists"));
        assertFalse(p.has("col"));
        assertEquals(p.toString(), db.prefs().toString());
    }

    @Test public void 최근_들은_기록_초기화는_최근_들은_테이프도_지운다() throws Exception {
        db.mergePrefs(new JSONObject("{\"tapePlayed\":{\"p1\":1},\"boxHidden\":{\"sys\":true}}"));
        db.resetRecords(false, false, false);
        assertTrue(db.prefs().has("tapePlayed"));
        db.resetRecords(false, false, true);
        assertFalse(db.prefs().has("tapePlayed"));
        assertTrue("다른 화면 상태는 그대로", db.prefs().getJSONObject("boxHidden").getBoolean("sys"));
    }

    @Test public void 히스토리는_달마다_많이_들은_30곡() throws Exception {
        List<Track> ts = new ArrayList<>();
        for (int i = 0; i < 35; i++) { Track t = new Track(); t.id = "t" + i; t.addedAt = i; ts.add(t); }
        db.assignNumbers(ts);
        for (int i = 0; i < 35; i++) for (int k = 0; k <= i; k++) db.recordPlay("t" + i, 30000, true); // t34가 가장 많이
        db.recordPlay("t0", 1000, false); // 다 듣지 않은 재생은 세지 않는다
        JSONArray h = db.monthlyTop(30);
        assertEquals(1, h.length());
        List<String> items = list(h.getJSONObject(0).getJSONArray("items"));
        assertEquals(30, items.size());
        assertEquals("t34", items.get(0));
        assertEquals("t5", items.get(29));
        assertFalse(items.contains("t0"));

        db.resetRecords(true, false, false);
        assertEquals("들은 횟수를 지우면 히스토리도", 0, db.monthlyTop(30).length());
    }

    // ───── F-19 기록 잇기 ─────

    private void addTracks(String... ids) {
        List<Track> ts = new ArrayList<>();
        for (int i = 0; i < ids.length; i++) { Track t = new Track(); t.id = ids[i]; t.addedAt = 1000 + i; ts.add(t); }
        db.assignNumbers(ts);
    }

    private void plays(String key, int n) { for (int i = 0; i < n; i++) db.recordPlay(key, 60000, true); }

    private void sql(String s, Object... args) { db.getWritableDatabase().execSQL(s, args); }

    @Test public void f19_2_재생_횟수는_더하고_메모와_번호는_예전_곡() throws Exception {
        addTracks("old", "new");
        plays("old", 5); plays("new", 2);
        db.setMemo("old", "예전 메모"); db.setMemo("new", "새 메모");
        int oldNo = db.allMeta().get("old").no;

        assertTrue(db.mergeRecords("old", "new"));
        Db.Meta m = db.allMeta().get("new");
        assertEquals(7, m.plays);
        assertEquals(7 * 60000L, m.listenedMs);
        assertEquals("예전 메모", m.memo);
        assertEquals(oldNo, m.no);
        assertEquals(1000L, m.addedAt);
        assertNull("예전 곡 기록은 없어진다", db.allMeta().get("old"));
    }

    @Test public void f19_2_예전_곡에_값이_없으면_새_곡의_값() throws Exception {
        addTracks("old", "new");
        db.setMemo("new", "새 메모");
        db.setLang("new", "ko");
        db.setFav("new", true);
        db.mergeRecords("old", "new");
        Db.Meta m = db.allMeta().get("new");
        assertEquals("새 메모", m.memo);
        assertEquals("ko", m.lang);
        assertTrue("아끼는 곡은 꺼짐을 값 없음으로 본다", m.fav);
    }

    @Test public void f19_2_처음_들은_때는_이른_쪽_마지막은_늦은_쪽() throws Exception {
        addTracks("old", "new");
        sql("UPDATE meta SET first_played = 100, last_played = 200 WHERE key = 'old'");
        sql("UPDATE meta SET first_played = 50, last_played = 150 WHERE key = 'new'");
        db.mergeRecords("old", "new");
        Db.Meta m = db.allMeta().get("new");
        assertEquals(50L, m.firstPlayed);
        assertEquals(200L, m.lastPlayed);

        addTracks("old2", "new2");
        sql("UPDATE meta SET first_played = 100, last_played = 200 WHERE key = 'old2'");
        db.mergeRecords("old2", "new2");
        assertEquals("들은 적 없는 쪽(0)은 무시", 100L, db.allMeta().get("new2").firstPlayed);
    }

    @Test public void f19_2_달별_시간대별_기록은_더한다() throws Exception {
        addTracks("old", "new");
        plays("old", 3); plays("new", 1);
        sql("INSERT INTO month_plays (month, key, plays, last) VALUES ('2025-01', 'old', 4, 10)");
        db.mergeRecords("old", "new");

        int sum = 0, months = 0;
        try (android.database.Cursor c = db.getReadableDatabase().rawQuery("SELECT key, plays FROM month_plays", null)) {
            while (c.moveToNext()) { assertEquals("new", c.getString(0)); sum += c.getInt(1); months++; }
        }
        assertEquals(8, sum);
        assertEquals(2, months);
        JSONObject h = db.hourPlays();
        assertFalse(h.has("old"));
        int hs = 0; JSONArray a = h.getJSONArray("new"); for (int i = 0; i < 24; i++) hs += a.getInt(i);
        assertEquals(4, hs);
    }

    @Test public void f19_2_가사는_예전_곡_우선() throws Exception {
        addTracks("old", "new", "old2", "new2");
        db.setLyrics("old", "[00:01]예전", "pc", false);
        db.setLyrics("new", "[00:01]새", "pc", false);
        db.setLyrics("new2", "[00:01]새만", "pc", false);
        db.mergeRecords("old", "new");
        db.mergeRecords("old2", "new2");
        assertEquals("[00:01]예전", db.lyrics("new")[0]);
        assertNull(db.lyrics("old"));
        assertEquals("예전 곡에 가사가 없으면 새 곡의 것", "[00:01]새만", db.lyrics("new2")[0]);
    }

    @Test public void f19_2_되돌린_가사도_예전_곡을_따른다() throws Exception {
        addTracks("old", "new");
        db.rejectLyrics("old");
        db.setLyrics("new", "[00:01]새", "pc", false);
        db.mergeRecords("old", "new");
        assertNull(db.lyrics("new"));
        assertEquals("new", db.rejectedLyrics().getJSONObject(0).getString("id"));
        assertEquals(1, db.rejectedLyrics().length());
    }

    @Test public void f19_2_테이프에는_예전_곡_자리_하나만() throws Exception {
        addTracks("old", "new");
        String both = db.createPlaylist("둘 다", arr("a", "new", "old", "b")).getString("id");
        String oldOnly = db.createPlaylist("예전만", arr("old", "c")).getString("id");
        String newOnly = db.createPlaylist("새것만", arr("new")).getString("id");
        db.mergeRecords("old", "new");
        assertEquals(List.of("a", "new", "b"), list(db.playlist(both).getJSONArray("items")));
        assertEquals(List.of("new", "c"), list(db.playlist(oldOnly).getJSONArray("items")));
        assertEquals(List.of("new"), list(db.playlist(newOnly).getJSONArray("items")));
    }

    @Test public void f19_2_새_곡_기록이_없으면_그대로_옮긴다() throws Exception {
        addTracks("old");
        plays("old", 2);
        int oldNo = db.allMeta().get("old").no;
        assertTrue(db.mergeRecords("old", "new"));
        assertEquals(oldNo, db.allMeta().get("new").no);
        assertEquals(2, db.allMeta().get("new").plays);
        assertNull(db.allMeta().get("old"));
    }

    @Test public void f19_2_예전_곡_기록이_없거나_같은_곡이면_아무것도_안_한다() throws Exception {
        addTracks("new");
        assertFalse(db.mergeRecords("없음", "new"));
        assertFalse(db.mergeRecords("new", "new"));
        assertTrue(db.allMeta().containsKey("new"));
    }
}
