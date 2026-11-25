package io.github.huny4daniel.musiccollection;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import androidx.test.core.app.ApplicationProvider;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import java.util.ArrayList;
import java.util.List;

/**
 * F-19 스캔 때 태그를 고친 곡의 기록 잇기. 실제 스캔(MediaStore) 대신 스캔 결과(곡 목록)를 넘겨
 * Library.relink → 수집 번호 붙이기 → 본 곡 기록 순서를 그대로 밟는다.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, application = android.app.Application.class)
public class RelinkTest {
    private Db db;

    @Before public void open() {
        android.content.Context c = ApplicationProvider.getApplicationContext();
        c.deleteDatabase("collection.db");
        db = new Db(c);
    }

    @After public void close() { db.close(); }

    private static Track track(String title, String path, long durationMs) {
        Track t = new Track();
        t.title = title; t.artist = "가수"; t.album = "앨범"; t.duration = durationMs; t.path = path; t.addedAt = 1000;
        t.id = Library.keyOf(t);
        return t;
    }

    /** Library.scan의 기록 부분과 같은 순서로 한 번 스캔한다. 이어진 곡 수를 돌려준다 */
    private int scan(Track... ts) {
        List<Track> list = new ArrayList<>(List.of(ts));
        int n = Library.relink(db, list);
        List<Track> fresh = new ArrayList<>();
        for (Track t : list) if (!db.allMeta().containsKey(t.id)) fresh.add(t);
        db.assignNumbers(fresh);
        db.updateSeen(list, System.currentTimeMillis());
        return n;
    }

    @Test public void f19_1_같은_파일의_태그를_고치면_번호와_기록이_이어진다() {
        Track before = track("오타", "/storage/emulated/0/Music/a.mp3", 200_000);
        Track other = track("다른 곡", "/storage/emulated/0/Music/b.mp3", 180_000);
        scan(before, other);
        db.recordPlay(before.id, 60000, true);
        int no = db.allMeta().get(before.id).no;

        Track after = track("고친 제목", "/storage/emulated/0/Music/a.mp3", 200_000);
        assertEquals(1, scan(after, other));
        Db.Meta m = db.allMeta().get(after.id);
        assertEquals("새 번호를 받지 않는다", no, m.no);
        assertEquals(1, m.plays);
        assertNull(db.allMeta().get(before.id));
        assertEquals("다음 곡 번호도 그대로", 2, db.allMeta().size());
    }

    @Test public void f19_1_경로_표기가_조금_달라도_같은_파일() {
        Track before = track("오타", "/storage/emulated/0/Music/a.mp3", 200_000);
        scan(before);
        Track after = track("고친 제목", "/storage/emulated/0/Music//./a.mp3", 200_000);
        assertEquals(1, scan(after));
    }

    @Test public void f19_3_경로가_다르면_새_곡으로_보고_예전_기록은_남긴다() {
        Track before = track("오타", "/storage/emulated/0/Music/a.mp3", 200_000);
        scan(before);
        db.recordPlay(before.id, 60000, true);
        int no = db.allMeta().get(before.id).no;

        Track after = track("고친 제목", "/storage/emulated/0/Download/a.mp3", 200_000);
        assertEquals(0, scan(after));
        assertEquals(no + 1, db.allMeta().get(after.id).no);
        assertEquals("예전 기록은 빠진 곡에 그대로", 1, db.allMeta().get(before.id).plays);
        assertTrue("빠진 곡 이름도 남는다", db.seen().containsKey(before.id));
    }

    @Test public void 예전_키가_이번_스캔에도_있으면_잇지_않는다() {
        Track before = track("오타", "/storage/emulated/0/Music/a.mp3", 200_000);
        scan(before);
        // 예전 곡은 다른 곳으로 옮겨졌고, 그 자리에 다른 곡이 들어왔다
        Track moved = track("오타", "/storage/emulated/0/Music/old/a.mp3", 200_000);
        Track newcomer = track("새 곡", "/storage/emulated/0/Music/a.mp3", 200_000);
        assertEquals(0, scan(moved, newcomer));
        assertTrue(db.allMeta().containsKey(before.id));
        assertTrue(db.allMeta().containsKey(newcomer.id));
    }

    @Test public void 길이가_많이_다르면_다른_곡으로_본다() {
        // 지운 파일과 같은 이름으로 전혀 다른 곡을 받은 경우
        Track before = track("트랙01", "/storage/emulated/0/Music/track01.mp3", 200_000);
        scan(before);
        Track other = track("다른 곡", "/storage/emulated/0/Music/track01.mp3", 250_000);
        assertEquals(0, scan(other));
        assertTrue(db.allMeta().containsKey(before.id));
    }

    @Test public void 한_번_이은_곡은_다시_잇지_않는다() {
        Track before = track("오타", "/storage/emulated/0/Music/a.mp3", 200_000);
        scan(before);
        Track after = track("고친 제목", "/storage/emulated/0/Music/a.mp3", 200_000);
        assertEquals(1, scan(after));
        assertEquals(0, scan(after));
        assertFalse(db.seen().containsKey(before.id));
    }

    // ───── 빠진 곡 고르기 (F-19.5) ─────

    private static List<String> ids(org.json.JSONArray a) {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < a.length(); i++) out.add(a.optJSONObject(i).optString("id"));
        return out;
    }

    private org.json.JSONArray missing(Track now) throws Exception {
        java.util.Set<String> present = new java.util.HashSet<>(List.of(now.id));
        return Library.missingFor(now, present, db.allMeta(), db.seen());
    }

    @Test public void f19_5_길이와_이름이_비슷한_곡이_위에() throws Exception {
        Track near = track("봄날의 노래", "/m/1.mp3", 200_000);
        Track sameLenOtherName = track("전혀 다른", "/m/2.mp3", 200_500);
        Track sameNameOtherLen = track("봄날의 노래 (Live)", "/m/3.mp3", 260_000);
        Track far = track("겨울", "/m/4.mp3", 90_000);
        scan(far, sameNameOtherLen, sameLenOtherName, near);
        Track now = track("봄날의 노래!", "/m/new.mp3", 200_000);
        scan(now);
        List<String> order = ids(missing(now));
        // 태그만 고치면 길이는 그대로라, 길이가 같은 곡이 제목만 비슷한 곡보다 위에 온다
        assertEquals(List.of(near.id, sameLenOtherName.id, sameNameOtherLen.id, far.id), order);
    }

    @Test public void f19_5_이름_모르는_곡은_뒤에_재생_횟수_순() throws Exception {
        Track known = track("아무 곡", "/m/1.mp3", 90_000);
        scan(known);
        // 본 곡 기록이 생기기 전에 빠진 곡: 기록(meta)만 있고 이름이 없다
        List<Track> ghosts = new ArrayList<>();
        for (String k : new String[]{"ghost1", "ghost2"}) { Track g = new Track(); g.id = k; g.addedAt = 1; ghosts.add(g); }
        db.assignNumbers(ghosts);
        db.recordPlay("ghost2", 1000, true);
        Track now = track("새 곡", "/m/new.mp3", 200_000);
        scan(now);

        org.json.JSONArray a = missing(now);
        assertEquals(List.of(known.id, "ghost2", "ghost1"), ids(a));
        assertTrue(a.getJSONObject(0).getBoolean("known"));
        assertEquals("아무 곡", a.getJSONObject(0).getString("title"));
        assertFalse(a.getJSONObject(1).getBoolean("known"));
        assertFalse(a.getJSONObject(1).has("title"));
        assertEquals(1, a.getJSONObject(1).getInt("plays"));
        assertTrue(a.getJSONObject(1).getInt("n") > 0);
    }

    @Test public void f19_5_지금_있는_곡과_자기_자신은_목록에_없다() throws Exception {
        Track a = track("하나", "/m/1.mp3", 200_000), b = track("둘", "/m/2.mp3", 200_000);
        scan(a, b);
        java.util.Set<String> present = new java.util.HashSet<>(List.of(a.id, b.id));
        assertEquals(0, Library.missingFor(a, present, db.allMeta(), db.seen()).length());
    }

    @Test public void f19_4_고른_곡의_기록을_가져오면_목록에서_사라진다() throws Exception {
        Track old = track("예전", "/m/old.mp3", 200_000);
        scan(old);
        db.recordPlay(old.id, 60000, true);
        int no = db.allMeta().get(old.id).no;
        Track now = track("새 이름", "/m/elsewhere/new.mp3", 200_000);
        scan(now);
        assertEquals(List.of(old.id), ids(missing(now)));

        assertTrue(db.mergeRecords(old.id, now.id)); // Library.adopt가 부르는 것
        assertEquals(no, db.allMeta().get(now.id).no);
        assertEquals(1, db.allMeta().get(now.id).plays);
        assertEquals(0, missing(now).length());
    }

    @Test public void 비슷한_글_비교() {
        assertEquals(1.0, Library.textSim("Hello, World", "hello world"), 1e-9);
        assertEquals(0.8, Library.textSim("봄날", "봄날 (Live)"), 1e-9);
        assertEquals(0.0, Library.textSim("", "x"), 1e-9);
        assertTrue(Library.textSim("사랑의 노래", "사랑 노래") > Library.textSim("사랑의 노래", "이별"));
    }

    @Test public void 본_곡_기록에는_마지막_경로와_이름이_남는다() {
        Track t = track("제목", "/storage/emulated/0/Music/a.mp3", 200_000);
        scan(t);
        Db.Seen s = db.seen().get(t.id);
        assertEquals("/storage/emulated/0/Music/a.mp3", s.path);
        assertEquals("제목", s.title);
        assertEquals("가수", s.artist);
        assertEquals(200_000L, s.duration);
    }
}
