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
