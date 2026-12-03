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

    // F-03.1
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

    // F-17.1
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

    // F-02.1 끝까지 들은 곡은 재생 횟수와 달별·시간대별 기록이 오른다. 다 듣지 않은 재생은 들은 시간만
    @Test public void f02_1_기록이_곡에_붙음() throws Exception {
        Track t = new Track(); t.id = "t1"; t.addedAt = 1;
        db.assignNumbers(java.util.Collections.singletonList(t));
        db.recordPlay("t1", 200000, true);
        db.recordPlay("t1", 1000, false);
        Db.Meta m = db.allMeta().get("t1");
        assertEquals(1, m.plays);
        assertEquals(201000, m.listenedMs);
        assertTrue(m.firstPlayed > 0 && m.lastPlayed >= m.firstPlayed);
        assertEquals(list(new JSONArray().put("t1")), list(db.monthlyTop(30).getJSONObject(0).getJSONArray("items")));
        JSONArray hours = db.hourPlays().getJSONArray("t1");
        int sum = 0; for (int i = 0; i < 24; i++) sum += hours.getInt(i);
        assertEquals(1, sum);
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

    // F-23 라디오 편성표: 저장된 끝이 내가 본 끝과 같을 때만 이어 붙는다 (두 화면이 같이 짜도 하나로 남는다)
    private static JSONArray air(long... sid) { // start, dur 쌍 (곡 id는 순서대로 t0, t1 …)
        JSONArray a = new JSONArray();
        for (int i = 0; i + 1 < sid.length; i += 2) a.put(new JSONArray().put(sid[i]).put("t" + i / 2).put(sid[i + 1]));
        return a;
    }

    @Test public void f23_1_radioExtendOnlyFromSeenEnd() throws Exception {
        assertEquals(0, db.radioEnd("c1"));
        assertTrue(db.radioExtend("c1", 0, air(1000, 180_000, 181_000, 200_000)));
        assertEquals(381_000, db.radioEnd("c1"));
        assertFalse("다른 화면이 먼저 붙였는데 또 붙임", db.radioExtend("c1", 0, air(1000, 100_000)));
        assertTrue(db.radioExtend("c1", 381_000, air(381_000, 60_000)));
        assertEquals(0, db.radioEnd("c2")); // 채널마다 따로
        // 구간 읽기: 걸쳐 있는 곡도 (2분 지점은 첫 곡 안)
        JSONArray r = db.radioRange("c1", 120_000, 200_000);
        assertEquals(2, r.length());
        assertEquals("t0", r.getJSONArray(0).getString(1));
        assertEquals(1000, r.getJSONArray(0).getLong(0));
        assertEquals(180_000, r.getJSONArray(0).getLong(2));
    }

    @Test public void f23_1_radioCutKeepsEarlier() throws Exception {
        db.radioExtend("c1", 0, air(0, 100, 100, 100, 200, 100));
        db.radioCut("c1", 100); // 지금 곡(0~100) 다음부터 다시 짜려고 자른다
        assertEquals(100, db.radioEnd("c1"));
        assertEquals(1, db.radioRange("c1", 0, 1000).length());
    }

    // 최근 90일 많이 들은 곡 (F-02.5): 날마다 센 것은 그대로, 날마다 세기 전 달 기록은 날 수로 나눠 기간에 든 만큼
    @Test public void f02_5_recentPlaysNinetyDays() throws Exception {
        android.database.sqlite.SQLiteDatabase w = db.getWritableDatabase();
        java.util.Calendar c = java.util.Calendar.getInstance(); c.clear(); c.set(2026, 11, 4, 12, 0); // 2026-12-04 낮
        long now = c.getTimeInMillis(); // 90일 = 2026-09-06 ~ 12-04
        w.execSQL("DELETE FROM day_plays"); w.execSQL("DELETE FROM month_plays");
        w.execSQL("INSERT OR REPLACE INTO kv (k, v) VALUES ('dayPlaysFrom', '2026-12-01')"); // 12월 1일부터 날마다 셈
        w.execSQL("INSERT INTO day_plays (day, key, plays) VALUES ('2026-12-02', 'a', 3), ('2026-12-03', 'b', 1)");
        // 12월 달 기록에는 날마다 센 것도 들어 있다 (a 3번 + 그 전 0번)
        w.execSQL("INSERT INTO month_plays (month, key, plays, last) VALUES ('2026-12', 'a', 3, 0), ('2026-12', 'b', 1, 0)");
        w.execSQL("INSERT INTO month_plays (month, key, plays, last) VALUES ('2026-11', 'c', 30, 0)"); // 11월 통째로 기간 안 → 30
        w.execSQL("INSERT INTO month_plays (month, key, plays, last) VALUES ('2026-09', 'd', 30, 0)"); // 9월 6~30일 = 25일 → 25
        w.execSQL("INSERT INTO month_plays (month, key, plays, last) VALUES ('2026-08', 'e', 30, 0)"); // 기간 밖
        JSONObject r = db.recentPlays(now, 90);
        assertEquals(3, r.getLong("a"));
        assertEquals(1, r.getLong("b"));
        assertEquals(30, r.getLong("c"));
        assertEquals(25, r.getLong("d"));
        assertFalse(r.has("e"));
        // 날마다 센 곡은 기록할 때 같이 오른다
        db.recordPlay("t1", 1000, true);
        assertTrue(db.recentPlays(System.currentTimeMillis(), 90).optLong("t1") >= 1);
    }

    // 라디오 신청곡 (F-25)
    @Test public void f25_4_oneRequestPerChannelPerDay() throws Exception {
        assertTrue(db.radioReqAdd("c1", "2026-12-05", "t0", "생일") > 0);
        assertTrue("같은 채널·같은 방송 날에 또 받음", db.radioReqAdd("c1", "2026-12-05", "t1", "") < 0);
        assertTrue("다른 채널은 받아야 함", db.radioReqAdd("c2", "2026-12-05", "t1", "") > 0);
        assertTrue("다른 방송 날은 받아야 함", db.radioReqAdd("c1", "2026-12-06", "t1", "") > 0);
        JSONArray q = db.radioReqs("2026-12-05");
        assertEquals(3, q.length());
        assertEquals("wait", q.getJSONObject(0).getString("state"));
        assertEquals("생일", q.getJSONObject(0).getString("story"));
        assertEquals(1, db.radioReqs("2026-12-06").length());
    }

    @Test public void f25_5_claimOnceThenDone() throws Exception {
        long rid = db.radioReqAdd("c1", "2026-12-05", "t1", "가".repeat(150));
        assertEquals("사연은 100자까지", 100, db.radioReqs("").getJSONObject(0).getString("story").length());
        assertTrue(db.radioReqClaim(rid));
        assertFalse("두 화면이 같은 신청을 맡음", db.radioReqClaim(rid));
        db.radioExtend("c1", 0, air(1000, 180_000, 200_000, 180_000));
        db.radioReqDone(rid, "ok", 200_000L, null);
        JSONObject o = db.radioReqs("").getJSONObject(0);
        assertEquals("ok", o.getString("state"));
        assertEquals(200_000, o.getLong("start"));
        // 편성을 읽으면 신청곡 자리에 사연이 함께 온다 (폰·PC가 같은 안내를 읽게)
        JSONArray r = db.radioRange("c1", 0, 1_000_000);
        assertEquals(3, r.getJSONArray(0).length());
        assertEquals(4, r.getJSONArray(1).length());
        assertEquals("가".repeat(100), r.getJSONArray(1).getString(3));
    }

    @Test public void f25_9_failKeepsReason() throws Exception {
        long rid = db.radioReqAdd("c1", "2026-12-05", "t1", "");
        db.radioReqClaim(rid);
        db.radioReqDone(rid, "fail", null, "채널 성격과 맞지 않는 곡이에요");
        JSONObject o = db.radioReqs("").getJSONObject(0);
        assertEquals("fail", o.getString("state"));
        assertEquals("채널 성격과 맞지 않는 곡이에요", o.getString("reason"));
        assertFalse(o.has("start"));
    }
}
