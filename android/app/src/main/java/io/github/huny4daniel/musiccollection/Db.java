package io.github.huny4daniel.musiccollection;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 폰에 남는 모든 기록: 곡별 수집 번호·재생 기록·아끼는 곡·메모, 재생목록, 설정.
 * 곡 기록은 곡 키로 저장하므로 파일을 옮기거나 지웠다 다시 넣어도 이어진다.
 * 컬렉션에서 빠진 곡의 기록도 지우지 않는다 (수집 번호는 다시 쓰지 않음).
 */
public class Db extends SQLiteOpenHelper {
    public static class Meta {
        public int no, plays;
        public long addedAt, firstPlayed, lastPlayed, listenedMs, favAt;
        public boolean fav;
        public String memo;
        public String lang, lyrLang; // 곡 언어: 직접 고른 값 · 가사로 짐작한 값
    }

    public Db(Context c) { super(c, "collection.db", null, 12); }

    @Override public void onConfigure(SQLiteDatabase db) { db.enableWriteAheadLogging(); }

    // 디버그 빌드: 개발 중 이전 커밋으로 돌아가 DB 버전이 낮아져도 그대로 연다 (스키마 추가분은 CREATE IF NOT EXISTS라 다시 올려도 안전)
    @Override public void onDowngrade(SQLiteDatabase db, int o, int n) {
        if (!BuildConfig.DEBUG) super.onDowngrade(db, o, n);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY, no INTEGER NOT NULL, added_at INTEGER, plays INTEGER DEFAULT 0," +
                " first_played INTEGER DEFAULT 0, last_played INTEGER DEFAULT 0, listened_ms INTEGER DEFAULT 0," +
                " fav INTEGER DEFAULT 0, fav_at INTEGER DEFAULT 0, memo TEXT, lang TEXT, lyr_lang TEXT)");
        db.execSQL("CREATE UNIQUE INDEX meta_no ON meta(no)");
        db.execSQL("CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT, descr TEXT, created INTEGER, updated INTEGER, items TEXT, cover TEXT, rule TEXT)");
        db.execSQL("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT)");
        createLyrics(db);
        createRejected(db);
        createBoxes(db);
        createMonthPlays(db);
        createHourPlays(db);
        createRadio(db);
        createRadioReq(db);
        createDayPlays(db);
    }

    @Override public void onUpgrade(SQLiteDatabase db, int o, int n) {
        if (o < 2) createLyrics(db);
        else if (o < 3) db.execSQL("ALTER TABLE lyrics ADD COLUMN chk INTEGER DEFAULT 0");
        if (o < 3) createRejected(db);
        if (o < 4) createBoxes(db);
        if (o < 5) createMonthPlays(db);
        if (o < 6) addColumn(db, "playlists", "cover", "TEXT"); // 테이프 꾸미기 (대표 배경)
        if (o < 7) { // 곡 언어: 직접 고른 값 · 가사로 짐작한 값. 이미 받아 둔 가사는 지금 한 번 훑는다
            addColumn(db, "meta", "lang", "TEXT");
            addColumn(db, "meta", "lyr_lang", "TEXT");
            try (Cursor c = db.rawQuery("SELECT key, lrc FROM lyrics", null)) {
                while (c.moveToNext()) {
                    String g = LangDetect.ofLrc(c.getString(1));
                    if (g != null) db.execSQL("UPDATE meta SET lyr_lang = ? WHERE key = ?", new Object[]{g, c.getString(0)});
                }
            }
        }
        if (o < 10) createRadio(db); // 라디오 편성표 (F-23, ADR-0009)
        if (o < 11) createRadioReq(db); // 라디오 신청곡 (F-25)
        if (o < 12) createDayPlays(db); // 최근 90일 많이 들은 곡 (F-02.5): 오늘부터 날마다 센다. 그 전 기록은 달 기록을 나눠 센다
        if (o < 9) addColumn(db, "playlists", "rule", "TEXT"); // 조건 테이프: 곡을 고르는 조건 (JSON). 곡 목록은 화면이 조건으로 채워 넣는다
        if (o < 8) { // 시간대 컬렉션: 지금까지는 시각을 따로 남기지 않았으니, 달마다 마지막으로 들은 시각(없으면 마지막으로 들은 때)으로 처음 값을 채운다
            createHourPlays(db);
            if (android.database.DatabaseUtils.queryNumEntries(db, "hour_plays") == 0) {
                String hour = "CAST(strftime('%H', COL / 1000, 'unixepoch', 'localtime') AS INTEGER)";
                db.execSQL("INSERT INTO hour_plays (key, hour, plays) SELECT key, " + hour.replace("COL", "last") + " AS h, COUNT(*) FROM month_plays WHERE last > 0 GROUP BY key, h");
                db.execSQL("INSERT OR IGNORE INTO hour_plays (key, hour, plays) SELECT key, " + hour.replace("COL", "last_played") + ", 1 FROM meta" +
                        " WHERE last_played > 0 AND key NOT IN (SELECT key FROM month_plays)");
            }
        }
    }

    /** 칸이 없을 때만 더한다 (디버그 빌드에서 버전을 내렸다 다시 올려도 안전하게) */
    private static void addColumn(SQLiteDatabase db, String table, String col, String type) {
        try (Cursor c = db.rawQuery("PRAGMA table_info(" + table + ")", null)) {
            while (c.moveToNext()) if (col.equals(c.getString(1))) return;
        }
        db.execSQL("ALTER TABLE " + table + " ADD COLUMN " + col + " " + type);
    }

    /** 히스토리 상자: 달마다(yyyy-MM) 곡별로 「한 번 들었다」로 센 횟수. 그 달에 가장 많이 들은 30곡을 만든다 */
    private static void createMonthPlays(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS month_plays (month TEXT NOT NULL, key TEXT NOT NULL, plays INTEGER DEFAULT 0, last INTEGER DEFAULT 0, PRIMARY KEY (month, key))");
    }

    /** 날마다(yyyy-MM-dd) 곡별로 「한 번 들었다」로 센 횟수 (홈 「가장 많이 들은 곡」 최근 90일). 세기 시작한 날을 kv에 남긴다 */
    private static void createDayPlays(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS day_plays (day TEXT NOT NULL, key TEXT NOT NULL, plays INTEGER DEFAULT 0, PRIMARY KEY (day, key))");
        db.execSQL("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)");
        db.execSQL("INSERT OR IGNORE INTO kv (k, v) VALUES ('dayPlaysFrom', ?)", new Object[]{dayOf(System.currentTimeMillis())});
    }

    private static String dayOf(long t) {
        java.util.Calendar c = java.util.Calendar.getInstance(); c.setTimeInMillis(t);
        return String.format(java.util.Locale.ROOT, "%04d-%02d-%02d", c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH) + 1, c.get(java.util.Calendar.DAY_OF_MONTH));
    }

    /** yyyy-MM-dd(또는 yyyy-MM → 1일)의 0시 (이 폰 시간대) */
    private static long dayStart(String d) {
        String[] p = d.split("-");
        java.util.Calendar c = java.util.Calendar.getInstance(); c.clear();
        c.set(Integer.parseInt(p[0]), Integer.parseInt(p[1]) - 1, p.length > 2 ? Integer.parseInt(p[2]) : 1);
        return c.getTimeInMillis();
    }

    /** 오늘을 넣어 최근 days일 동안 곡별로 들은 횟수 {곡 키: 횟수}. 날마다 세기 전(dayPlaysFrom 전)의 날은 달 기록을
     *  그 달에서 날마다 세기 전 날 수로 고르게 나눠 그중 기간에 든 날만큼 센다 (어림, 기간이 지나면 저절로 정확해짐) */
    public synchronized JSONObject recentPlays(long now, int days) throws JSONException {
        java.util.Calendar c = java.util.Calendar.getInstance(); c.setTimeInMillis(now);
        c.set(java.util.Calendar.HOUR_OF_DAY, 0); c.set(java.util.Calendar.MINUTE, 0); c.set(java.util.Calendar.SECOND, 0); c.set(java.util.Calendar.MILLISECOND, 0);
        c.add(java.util.Calendar.DAY_OF_MONTH, -(days - 1));
        long start = c.getTimeInMillis();
        String startDay = dayOf(start), from = startDay;
        SQLiteDatabase r = getReadableDatabase();
        try (Cursor k = r.rawQuery("SELECT v FROM kv WHERE k = 'dayPlaysFrom'", null)) { if (k.moveToFirst() && k.getString(0) != null) from = k.getString(0); }
        java.util.HashMap<String, Double> sum = new java.util.HashMap<>();
        try (Cursor q = r.rawQuery("SELECT key, SUM(plays) FROM day_plays WHERE day >= ? GROUP BY key", new String[]{startDay.compareTo(from) > 0 ? startDay : from})) {
            while (q.moveToNext()) sum.merge(q.getString(0), (double) q.getLong(1), Double::sum);
        }
        if (from.compareTo(startDay) > 0) {
            long fromMs = dayStart(from);
            try (Cursor q = r.rawQuery("SELECT m.month, m.key, m.plays - IFNULL((SELECT SUM(d.plays) FROM day_plays d WHERE d.key = m.key AND substr(d.day, 1, 7) = m.month), 0)" +
                    " FROM month_plays m WHERE m.month >= ? AND m.month <= ?", new String[]{startDay.substring(0, 7), from.substring(0, 7)})) {
                while (q.moveToNext()) {
                    long ms = dayStart(q.getString(0));
                    java.util.Calendar e = java.util.Calendar.getInstance(); e.setTimeInMillis(ms); e.add(java.util.Calendar.MONTH, 1);
                    long end = Math.min(e.getTimeInMillis(), fromMs); // 그 달에서 날마다 세기 전까지
                    long lo = Math.max(ms, start);
                    if (end <= ms || end <= lo || q.getLong(2) <= 0) continue;
                    double part = Math.round((end - lo) / 86_400_000.0) / (double) Math.max(1, Math.round((end - ms) / 86_400_000.0));
                    sum.merge(q.getString(1), q.getLong(2) * part, Double::sum);
                }
            }
        }
        JSONObject out = new JSONObject();
        for (java.util.Map.Entry<String, Double> en : sum.entrySet()) { long n = Math.round(en.getValue()); if (n > 0) out.put(en.getKey(), n); }
        return out;
    }

    /** 라디오 편성표 (F-23, ADR-0009): 채널마다 [시작 시각, 곡 키, 길이]. 짜는 것은 화면(js/radio.js)이 한다 */
    private static void createRadio(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS radio_air (ch TEXT NOT NULL, start INTEGER NOT NULL, id TEXT NOT NULL, dur INTEGER NOT NULL, PRIMARY KEY (ch, start))");
    }

    /** 채널 편성의 끝 시각 (편성이 없으면 0) */
    public synchronized long radioEnd(String ch) {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT MAX(start + dur) FROM radio_air WHERE ch = ?", new String[]{ch})) {
            return c.moveToFirst() && !c.isNull(0) ? c.getLong(0) : 0;
        }
    }

    /** [from, to)에 걸친 편성. [[시작, 곡 키, 길이(, 신청곡이면 사연)], …] 시작 순 (F-25: 신청곡 안내를 폰·PC가 같이 읽는다) */
    public synchronized JSONArray radioRange(String ch, long from, long to) {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT a.start, a.id, a.dur, r.rid, r.story FROM radio_air a LEFT JOIN radio_req r ON r.ch = a.ch AND r.start = a.start AND r.song = a.id AND r.state = 'ok'" +
                " WHERE a.ch = ? AND a.start + a.dur > CAST(? AS INTEGER) AND a.start < CAST(? AS INTEGER) ORDER BY a.start", // 글자로 넘긴 값을 숫자로 (안 바꾸면 늘 숫자 < 글자)
                new String[]{ch, String.valueOf(from), String.valueOf(to)})) {
            while (c.moveToNext()) {
                JSONArray it = new JSONArray().put(c.getLong(0)).put(c.getString(1)).put(c.getLong(2));
                if (!c.isNull(3)) it.put(c.isNull(4) ? "" : c.getString(4));
                out.put(it);
            }
        }
        return out;
    }

    /** 라디오 신청곡 (F-25): 채널·방송 날(yyyy-MM-dd)마다 하나. state: wait(발표 전) → doing(화면이 편성 중) → ok(start에 편성) / fail(reason) */
    private static void createRadioReq(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS radio_req (rid INTEGER PRIMARY KEY AUTOINCREMENT, ch TEXT NOT NULL, day TEXT NOT NULL, song TEXT NOT NULL, story TEXT," +
                " at INTEGER, state TEXT NOT NULL DEFAULT 'wait', claimed INTEGER DEFAULT 0, start INTEGER, reason TEXT, UNIQUE (ch, day))");
    }

    public static final int STORY_MAX = 100;

    /** 신청하기. 같은 채널·같은 방송 날에 이미 있으면 -1 (F-25.4). 한 달 넘게 지난 것은 이때 지운다 (지난 공지는 30일치) */
    public synchronized long radioReqAdd(String ch, String day, String song, String story) {
        SQLiteDatabase w = getWritableDatabase();
        long now = System.currentTimeMillis();
        w.execSQL("DELETE FROM radio_req WHERE at < ?", new Object[]{now - 31 * 86_400_000L});
        android.content.ContentValues v = new android.content.ContentValues();
        v.put("ch", ch); v.put("day", day); v.put("song", song);
        String st = story == null ? "" : story.trim();
        v.put("story", st.length() > STORY_MAX ? st.substring(0, STORY_MAX) : st);
        v.put("at", now); v.put("state", "wait");
        return w.insertWithOnConflict("radio_req", null, v, SQLiteDatabase.CONFLICT_IGNORE);
    }

    /** since(yyyy-MM-dd) 이후 방송 날의 신청들 (방송 날·채널 순) */
    public synchronized JSONArray radioReqs(String since) throws JSONException {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT rid, ch, day, song, story, at, state, start, reason FROM radio_req WHERE day >= ? ORDER BY day, at", new String[]{since == null ? "" : since})) {
            while (c.moveToNext()) {
                JSONObject o = new JSONObject().put("rid", c.getLong(0)).put("ch", c.getString(1)).put("day", c.getString(2)).put("song", c.getString(3))
                        .put("story", c.isNull(4) ? "" : c.getString(4)).put("at", c.getLong(5)).put("state", c.getString(6));
                if (!c.isNull(7)) o.put("start", c.getLong(7));
                if (!c.isNull(8)) o.put("reason", c.getString(8));
                out.put(o);
            }
        }
        return out;
    }

    /** 이 신청의 발표(편성 넣기)를 부른 화면이 맡는다. 대기 중이거나, 맡은 화면이 5분 넘게 끝내지 못했을 때만 (화면이 꺼진 경우) */
    public synchronized boolean radioReqClaim(long rid) {
        long now = System.currentTimeMillis();
        android.content.ContentValues v = new android.content.ContentValues();
        v.put("state", "doing"); v.put("claimed", now);
        return getWritableDatabase().update("radio_req", v, "rid = ? AND (state = 'wait' OR (state = 'doing' AND claimed < ?))",
                new String[]{String.valueOf(rid), String.valueOf(now - 300_000)}) > 0;
    }

    /** 발표 결과. state가 wait이면 다음에 다시 맡는다 */
    public synchronized void radioReqDone(long rid, String state, Long start, String reason) {
        android.content.ContentValues v = new android.content.ContentValues();
        v.put("state", state);
        if (start == null) v.putNull("start"); else v.put("start", start);
        if (reason == null) v.putNull("reason"); else v.put("reason", reason);
        getWritableDatabase().update("radio_req", v, "rid = ? AND state = 'doing'", new String[]{String.valueOf(rid)});
    }

    /** 저장된 끝이 seenEnd와 같을 때만 items를 이어 붙인다. 다르면 다른 화면이 먼저 붙인 것이므로 붙이지 않는다 (false).
     *  이틀 넘게 지난 편성은 이때 지운다 (아무도 다시 듣지 않는다) */
    public synchronized boolean radioExtend(String ch, long seenEnd, JSONArray items) throws JSONException {
        SQLiteDatabase w = getWritableDatabase();
        w.beginTransaction();
        try {
            if (radioEnd(ch) != seenEnd) return false;
            for (int i = 0; i < items.length(); i++) {
                JSONArray it = items.getJSONArray(i);
                long start = it.getLong(0), dur = it.getLong(2);
                if (start < seenEnd || dur <= 0) throw new JSONException("편성이 겹침: " + start);
                w.execSQL("INSERT INTO radio_air (ch, start, id, dur) VALUES (?, ?, ?, ?)", new Object[]{ch, start, it.getString(1), dur});
            }
            w.execSQL("DELETE FROM radio_air WHERE ch = ? AND start + dur < ?", new Object[]{ch, seenEnd - 2 * 86_400_000L});
            w.setTransactionSuccessful();
            return true;
        } finally {
            w.endTransaction();
        }
    }

    /** from부터 뒤의 편성을 지운다 (조건이 바뀌면 지금 곡 다음부터 다시 짠다. 채널을 지우면 0부터) */
    public synchronized void radioCut(String ch, long from) {
        getWritableDatabase().execSQL("DELETE FROM radio_air WHERE ch = ? AND start >= ?", new Object[]{ch, from});
    }

    /** 시간대 컬렉션: 곡별로 몇 시(0~23)에 「한 번 들었다」로 센 횟수 */
    private static void createHourPlays(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS hour_plays (key TEXT NOT NULL, hour INTEGER NOT NULL, plays INTEGER DEFAULT 0, PRIMARY KEY (key, hour))");
    }

    /** 곡별 시간대 재생 횟수. {곡 키: [0시 횟수, 1시 횟수, … 23시 횟수]} (들은 적 있는 곡만) */
    public synchronized JSONObject hourPlays() throws JSONException {
        JSONObject out = new JSONObject();
        java.util.HashMap<String, int[]> by = new java.util.HashMap<>();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT key, hour, plays FROM hour_plays WHERE plays > 0", null)) {
            while (c.moveToNext()) {
                int h = c.getInt(1); if (h < 0 || h > 23) continue;
                int[] a = by.get(c.getString(0));
                if (a == null) { a = new int[24]; by.put(c.getString(0), a); }
                a[h] += c.getInt(2);
            }
        }
        for (java.util.Map.Entry<String, int[]> e : by.entrySet()) {
            JSONArray a = new JSONArray(); for (int v : e.getValue()) a.put(v);
            out.put(e.getKey(), a);
        }
        return out;
    }

    private static String monthOf(long t) {
        java.util.Calendar c = java.util.Calendar.getInstance(); c.setTimeInMillis(t);
        return String.format(java.util.Locale.ROOT, "%04d-%02d", c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH) + 1);
    }

    /** 달마다 가장 많이 들은 곡 (최근 달부터). [{month:"2026-11", items:[곡 키…]}] */
    public synchronized JSONArray monthlyTop(int limit) throws JSONException {
        JSONArray out = new JSONArray();
        java.util.LinkedHashMap<String, JSONArray> by = new java.util.LinkedHashMap<>();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT month, key FROM month_plays ORDER BY month DESC, plays DESC, last DESC", null)) {
            while (c.moveToNext()) {
                JSONArray a = by.get(c.getString(0));
                if (a == null) { a = new JSONArray(); by.put(c.getString(0), a); }
                if (a.length() < limit) a.put(c.getString(1));
            }
        }
        for (java.util.Map.Entry<String, JSONArray> e : by.entrySet()) out.put(new JSONObject().put("month", e.getKey()).put("items", e.getValue()));
        return out;
    }

    /**
     * 연말 결산: 해마다 곡별로 들은 횟수(달별 기록을 더한 것)와 달마다 들은 횟수 (최근 해부터).
     * [{year:"2026", items:[가장 많이 들은 곡 키 limit개], plays:[[곡 키, 횟수]…(많이 들은 순)], months:{"01": 횟수…}}]
     */
    public synchronized JSONArray yearly(int limit) throws JSONException {
        java.util.LinkedHashMap<String, JSONObject> by = new java.util.LinkedHashMap<>();
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT substr(month, 1, 4) AS y, key, SUM(plays) AS p, MAX(last) AS l FROM month_plays" +
                " WHERE plays > 0 GROUP BY y, key ORDER BY y DESC, p DESC, l DESC", null)) {
            while (c.moveToNext()) {
                JSONObject o = by.get(c.getString(0));
                if (o == null) { o = new JSONObject().put("year", c.getString(0)).put("items", new JSONArray()).put("plays", new JSONArray()).put("months", new JSONObject()); by.put(c.getString(0), o); }
                JSONArray items = o.getJSONArray("items");
                if (items.length() < limit) items.put(c.getString(1));
                o.getJSONArray("plays").put(new JSONArray().put(c.getString(1)).put(c.getInt(2)));
            }
        }
        try (Cursor c = db.rawQuery("SELECT month, SUM(plays) FROM month_plays GROUP BY month", null)) {
            while (c.moveToNext()) {
                String m = c.getString(0); if (m == null || m.length() < 7) continue;
                JSONObject o = by.get(m.substring(0, 4));
                if (o != null) o.getJSONObject("months").put(m.substring(5, 7), c.getInt(1));
            }
        }
        JSONArray out = new JSONArray();
        for (JSONObject o : by.values()) out.put(o);
        return out;
    }

    /** PC가 음원에 맞춰 만들어 보낸 시간 가사(LRC). 파일 태그보다 먼저 쓴다 */
    private static void createLyrics(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS lyrics (key TEXT PRIMARY KEY, lrc TEXT NOT NULL, source TEXT, updated INTEGER, chk INTEGER DEFAULT 0)");
    }

    /** 듣다가 되돌린 곡. PC 생성기가 연결될 때 받아 가서 다시 만들거나 되살리지 않게 한다 */
    private static void createRejected(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS lyrics_rejected (key TEXT PRIMARY KEY, at INTEGER)");
    }

    /** 테이프 상자: 재생목록 id를 담아 두는 묶음. 테이프 하나는 상자 하나에만 들어간다 (createBox·updateBox가 지킨다) */
    private static void createBoxes(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS boxes (id TEXT PRIMARY KEY, name TEXT, created INTEGER, updated INTEGER, items TEXT)");
    }

    // ───── 곡 기록 ─────
    public synchronized Map<String, Meta> allMeta() {
        Map<String, Meta> out = new HashMap<>();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT key,no,added_at,plays,first_played,last_played,listened_ms,fav,fav_at,memo,lang,lyr_lang FROM meta", null)) {
            while (c.moveToNext()) {
                Meta m = new Meta();
                m.no = c.getInt(1); m.addedAt = c.getLong(2); m.plays = c.getInt(3);
                m.firstPlayed = c.getLong(4); m.lastPlayed = c.getLong(5); m.listenedMs = c.getLong(6);
                m.fav = c.getInt(7) != 0; m.favAt = c.getLong(8); m.memo = c.getString(9);
                m.lang = c.getString(10); m.lyrLang = c.getString(11);
                out.put(c.getString(0), m);
            }
        }
        return out;
    }

    /** 처음 보는 곡에 다음 수집 번호를 붙인다. tracks는 수집한 순서(addedAt)대로 정렬해서 넘긴다. */
    public synchronized void assignNumbers(List<Track> tracks) {
        if (tracks.isEmpty()) return;
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            int no = 0;
            try (Cursor c = db.rawQuery("SELECT IFNULL(MAX(no),0) FROM meta", null)) { if (c.moveToFirst()) no = c.getInt(0); }
            for (Track t : tracks) {
                ContentValues v = new ContentValues();
                v.put("key", t.id); v.put("no", ++no); v.put("added_at", t.addedAt);
                db.insertWithOnConflict("meta", null, v, SQLiteDatabase.CONFLICT_IGNORE);
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }

    public synchronized void recordPlay(String key, long listenedMs, boolean counted) {
        long now = System.currentTimeMillis();
        getWritableDatabase().execSQL(
                "UPDATE meta SET listened_ms = listened_ms + ?, plays = plays + ?," +
                        " last_played = CASE WHEN ? = 1 THEN ? ELSE last_played END," +
                        " first_played = CASE WHEN ? = 1 AND IFNULL(first_played,0) = 0 THEN ? ELSE first_played END WHERE key = ?",
                new Object[]{Math.max(0, listenedMs), counted ? 1 : 0, counted ? 1 : 0, now, counted ? 1 : 0, now, key});
        if (counted) { // ON CONFLICT … DO UPDATE(UPSERT)는 SQLite 3.24부터라 Android 10(3.22)에서는 안 된다 → 두 번에 나눠
            SQLiteDatabase db = getWritableDatabase();
            String month = monthOf(now);
            db.execSQL("INSERT OR IGNORE INTO month_plays (month, key, plays, last) VALUES (?, ?, 0, ?)", new Object[]{month, key, now});
            db.execSQL("UPDATE month_plays SET plays = plays + 1, last = ? WHERE month = ? AND key = ?", new Object[]{now, month, key});
            String day = dayOf(now);
            db.execSQL("INSERT OR IGNORE INTO day_plays (day, key, plays) VALUES (?, ?, 0)", new Object[]{day, key});
            db.execSQL("UPDATE day_plays SET plays = plays + 1 WHERE day = ? AND key = ?", new Object[]{day, key});
            java.util.Calendar cal = java.util.Calendar.getInstance(); cal.setTimeInMillis(now);
            int hour = cal.get(java.util.Calendar.HOUR_OF_DAY);
            db.execSQL("INSERT OR IGNORE INTO hour_plays (key, hour, plays) VALUES (?, ?, 0)", new Object[]{key, hour});
            db.execSQL("UPDATE hour_plays SET plays = plays + 1 WHERE key = ? AND hour = ?", new Object[]{key, hour});
        }
    }

    /** 설정 → 기록 초기화: 고른 것만 지운다 (수집 번호·메모·테이프·상자는 그대로) */
    public synchronized void resetRecords(boolean plays, boolean favs, boolean history) {
        ContentValues v = new ContentValues();
        if (plays) { v.put("plays", 0); v.put("listened_ms", 0); }
        if (favs) { v.put("fav", 0); v.put("fav_at", 0); }
        if (history) { v.put("first_played", 0); v.put("last_played", 0); }
        if (v.size() > 0) getWritableDatabase().update("meta", v, null, null);
        if (plays) getWritableDatabase().delete("month_plays", null, null); // 히스토리 상자도 들은 횟수에서 나온다
        if (plays) getWritableDatabase().delete("hour_plays", null, null); // 시간대 컬렉션도
        if (plays) getWritableDatabase().delete("day_plays", null, null); // 최근 90일 많이 들은 곡도
        if (history) { try { mergePrefs(new JSONObject().put("tapePlayed", JSONObject.NULL)); } catch (JSONException ignored) {} } // 최근 들은 테이프
    }

    public synchronized void setFav(String key, boolean fav) {
        ContentValues v = new ContentValues();
        v.put("fav", fav ? 1 : 0); v.put("fav_at", fav ? System.currentTimeMillis() : 0);
        getWritableDatabase().update("meta", v, "key = ?", new String[]{key});
    }

    public synchronized void setMemo(String key, String memo) {
        ContentValues v = new ContentValues();
        v.put("memo", memo);
        getWritableDatabase().update("meta", v, "key = ?", new String[]{key});
    }

    /** 곡 화면에서 고른 언어 (null이면 「자동」) */
    public synchronized void setLang(String key, String lang) {
        ContentValues v = new ContentValues();
        v.put("lang", LangDetect.valid(lang) ? lang : null);
        getWritableDatabase().update("meta", v, "key = ?", new String[]{key});
    }

    /** 가사 글자로 짐작한 언어. 바뀐 때만 쓴다 */
    public synchronized void setLyrLang(String key, String lang) {
        getWritableDatabase().execSQL("UPDATE meta SET lyr_lang = ? WHERE key = ? AND lyr_lang IS NOT ?", new Object[]{lang, key, lang});
    }

    // ───── 재생목록 ─────
    private static JSONObject plRow(Cursor c) throws JSONException {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(0)); o.put("name", c.getString(1)); o.put("desc", c.getString(2) == null ? "" : c.getString(2));
        o.put("created", c.getLong(3)); o.put("updated", c.getLong(4));
        o.put("items", new JSONArray(c.getString(5) == null ? "[]" : c.getString(5)));
        o.put("cover", c.getString(6) == null ? "" : c.getString(6));
        if (c.getColumnCount() > 7 && c.getString(7) != null) { try { o.put("rule", new JSONObject(c.getString(7))); } catch (JSONException ignored) {} }
        return o;
    }

    public synchronized JSONArray playlists() throws JSONException {
        JSONArray a = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT id,name,descr,created,updated,items,cover,rule FROM playlists ORDER BY created", null)) {
            while (c.moveToNext()) a.put(plRow(c));
        }
        return a;
    }

    public synchronized JSONObject playlist(String id) throws JSONException {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT id,name,descr,created,updated,items,cover,rule FROM playlists WHERE id = ?", new String[]{id})) {
            return c.moveToFirst() ? plRow(c) : null;
        }
    }

    public synchronized JSONObject createPlaylist(String name, JSONArray items) throws JSONException {
        String id = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        long now = System.currentTimeMillis();
        ContentValues v = new ContentValues();
        v.put("id", id); v.put("name", name); v.put("descr", ""); v.put("created", now); v.put("updated", now);
        v.put("items", (items == null ? new JSONArray() : items).toString());
        getWritableDatabase().insert("playlists", null, v);
        return playlist(id);
    }

    public synchronized JSONObject updatePlaylist(String id, JSONObject patch) throws JSONException {
        ContentValues v = new ContentValues();
        if (patch.has("name")) v.put("name", patch.getString("name"));
        if (patch.has("desc")) v.put("descr", patch.getString("desc"));
        if (patch.has("items")) v.put("items", patch.getJSONArray("items").toString());
        if (patch.has("cover")) v.put("cover", patch.getString("cover"));
        if (patch.has("rule")) { if (patch.isNull("rule")) v.putNull("rule"); else v.put("rule", patch.getJSONObject("rule").toString()); } // null이면 보통 테이프로
        v.put("updated", System.currentTimeMillis());
        getWritableDatabase().update("playlists", v, "id = ?", new String[]{id});
        return playlist(id);
    }

    public synchronized void deletePlaylist(String id) {
        getWritableDatabase().delete("playlists", "id = ?", new String[]{id});
        try { takeOutOfBoxes(java.util.Collections.singleton(id), null); } catch (JSONException ignored) {} // 지운 테이프는 상자에서도 뺀다
    }

    /**
     * (디버그 빌드) 원래 앱의 곡 기록·재생목록으로 통째로 바꾼다. tracks는 /api/library 의 tracks, playlists는 /api/playlists 모양.
     * 수집 번호까지 그대로 옮기고, 원래 앱에 없던 곡은 다음 스캔 때 뒤에 번호를 받는다.
     */
    /** (디버그 빌드) 원래 앱의 곡 기록·테이프·상자로 바꾼다. boxes가 null이면(상자 기능이 없는 옛 원래 앱) 상자는 그대로 둔다 */
    public synchronized void replaceFromRelease(JSONArray tracks, JSONArray playlists, JSONArray boxes) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("meta", null, null);
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject t = tracks.getJSONObject(i);
                if (t.optInt("n", 0) <= 0) continue;
                ContentValues v = new ContentValues();
                v.put("key", t.getString("id")); v.put("no", t.getInt("n")); v.put("added_at", t.optLong("addedAt", 0));
                v.put("plays", t.optInt("plays", 0)); v.put("first_played", t.optLong("firstPlayed", 0)); v.put("last_played", t.optLong("lastPlayed", 0));
                v.put("listened_ms", t.optLong("listenedMs", 0)); v.put("fav", t.optBoolean("fav", false) ? 1 : 0); v.put("fav_at", t.optLong("favAt", 0));
                String memo = t.optString("memo", "");
                if (!memo.isEmpty()) v.put("memo", memo);
                if (LangDetect.valid(t.optString("lang", ""))) v.put("lang", t.getString("lang"));
                if (LangDetect.valid(t.optString("lyrLang", ""))) v.put("lyr_lang", t.getString("lyrLang"));
                db.insertWithOnConflict("meta", null, v, SQLiteDatabase.CONFLICT_REPLACE);
            }
            db.delete("playlists", null, null);
            for (int i = 0; i < playlists.length(); i++) {
                JSONObject p = playlists.getJSONObject(i);
                ContentValues v = new ContentValues();
                v.put("id", p.getString("id")); v.put("name", p.optString("name", "")); v.put("descr", p.optString("desc", ""));
                v.put("created", p.optLong("created", 0)); v.put("updated", p.optLong("updated", 0));
                v.put("items", p.optJSONArray("items") == null ? "[]" : p.getJSONArray("items").toString());
                v.put("cover", p.optString("cover", ""));
                db.insertWithOnConflict("playlists", null, v, SQLiteDatabase.CONFLICT_REPLACE);
            }
            if (boxes != null) { // 상자는 테이프 id로 묶여 있고, 테이프 id를 그대로 가져왔으니 그대로 맞는다
                db.delete("boxes", null, null);
                for (int i = 0; i < boxes.length(); i++) {
                    JSONObject b = boxes.getJSONObject(i);
                    ContentValues v = new ContentValues();
                    v.put("id", b.getString("id")); v.put("name", b.optString("name", ""));
                    v.put("created", b.optLong("created", 0)); v.put("updated", b.optLong("updated", 0));
                    v.put("items", b.optJSONArray("items") == null ? "[]" : b.getJSONArray("items").toString());
                    db.insertWithOnConflict("boxes", null, v, SQLiteDatabase.CONFLICT_REPLACE);
                }
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }

    // ───── 테이프 상자 ─────
    private static JSONObject boxRow(Cursor c) throws JSONException {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(0)); o.put("name", c.getString(1));
        o.put("created", c.getLong(2)); o.put("updated", c.getLong(3));
        o.put("items", new JSONArray(c.getString(4) == null ? "[]" : c.getString(4)));
        return o;
    }

    public synchronized JSONArray boxes() throws JSONException {
        JSONArray a = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT id,name,created,updated,items FROM boxes ORDER BY created", null)) {
            while (c.moveToNext()) a.put(boxRow(c));
        }
        return a;
    }

    public synchronized JSONObject box(String id) throws JSONException {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT id,name,created,updated,items FROM boxes WHERE id = ?", new String[]{id})) {
            return c.moveToFirst() ? boxRow(c) : null;
        }
    }

    /*
     * 상자 규칙 (화면이 어떻게 보내든 여기서 지킨다)
     *  - 상자에는 내가 만든 테이프(playlists 표에 있는 것)만 들어간다. 시스템·히스토리·임의 테이프, 지운 테이프 id는 버린다
     *  - 한 테이프는 한 상자에만 들어간다. 어떤 상자에 넣으면 다른 상자에서는 빠진다
     */
    private java.util.LinkedHashSet<String> boxableIds(JSONArray items) {
        java.util.LinkedHashSet<String> want = new java.util.LinkedHashSet<>(), ok = new java.util.LinkedHashSet<>();
        if (items != null) for (int i = 0; i < items.length(); i++) { String s = items.optString(i, ""); if (!s.isEmpty()) want.add(s); }
        if (want.isEmpty()) return ok;
        java.util.HashSet<String> mine = new java.util.HashSet<>();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT id FROM playlists", null)) { while (c.moveToNext()) mine.add(c.getString(0)); }
        for (String s : want) if (mine.contains(s)) ok.add(s);
        return ok;
    }

    /** ids를 exceptBox가 아닌 모든 상자에서 뺀다 */
    private void takeOutOfBoxes(java.util.Set<String> ids, String exceptBox) throws JSONException {
        if (ids.isEmpty()) return;
        JSONArray all = boxes();
        for (int i = 0; i < all.length(); i++) {
            JSONObject b = all.getJSONObject(i);
            if (b.getString("id").equals(exceptBox)) continue;
            JSONArray its = b.getJSONArray("items"), keep = new JSONArray();
            for (int k = 0; k < its.length(); k++) if (!ids.contains(its.optString(k))) keep.put(its.get(k));
            if (keep.length() == its.length()) continue;
            ContentValues v = new ContentValues();
            v.put("items", keep.toString()); v.put("updated", System.currentTimeMillis());
            getWritableDatabase().update("boxes", v, "id = ?", new String[]{b.getString("id")});
        }
    }

    public synchronized JSONObject createBox(String name, JSONArray items) throws JSONException {
        String id = "b" + UUID.randomUUID().toString().replace("-", "").substring(0, 11);
        long now = System.currentTimeMillis();
        java.util.LinkedHashSet<String> ids = boxableIds(items);
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            takeOutOfBoxes(ids, id);
            ContentValues v = new ContentValues();
            v.put("id", id); v.put("name", name); v.put("created", now); v.put("updated", now);
            v.put("items", new JSONArray(ids).toString());
            db.insert("boxes", null, v);
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        return box(id);
    }

    public synchronized JSONObject updateBox(String id, JSONObject patch) throws JSONException {
        if (box(id) == null) return null;
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues v = new ContentValues();
            if (patch.has("name")) v.put("name", patch.getString("name"));
            if (patch.has("items")) {
                java.util.LinkedHashSet<String> ids = boxableIds(patch.getJSONArray("items"));
                takeOutOfBoxes(ids, id);
                v.put("items", new JSONArray(ids).toString());
            }
            v.put("updated", System.currentTimeMillis());
            db.update("boxes", v, "id = ?", new String[]{id});
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        return box(id);
    }

    public synchronized void deleteBox(String id) {
        getWritableDatabase().delete("boxes", "id = ?", new String[]{id});
    }

    /**
     * 다른 플레이어에서 가져온 재생목록을 맞춘다. 처음 보면 만들고, 이후엔 이 앱에서 고치지 않은 동안만 원본을 따라간다.
     * 이 앱에서 지운 재생목록은 다시 만들지 않는다. 바뀐 게 있으면 true.
     */
    /** 가져온 테이프를 그 이름의 상자에 넣는다 (없으면 만든다). 다른 상자에 있었으면 거기서 빠진다 (createBox·updateBox가 지킨다) */
    public synchronized void putInBoxByName(String plId, String boxName) throws JSONException {
        JSONArray all = boxes();
        JSONObject target = null;
        for (int i = 0; i < all.length() && target == null; i++) if (all.getJSONObject(i).optString("name").equals(boxName)) target = all.getJSONObject(i);
        if (target == null) { createBox(boxName, new JSONArray().put(plId)); return; }
        JSONArray its = target.getJSONArray("items");
        for (int k = 0; k < its.length(); k++) if (plId.equals(its.optString(k))) return;
        its.put(plId);
        updateBox(target.getString("id"), new JSONObject().put("items", its));
    }

    /** 가져온 원본(sourceKey)의 테이프 id, 아직 안 가져왔으면 null */
    public synchronized String importedPlaylistId(String sourceKey) {
        try { String rec = get("import:" + sourceKey, null); return rec == null ? null : new JSONObject(rec).getString("id"); } catch (Exception e) { return null; }
    }

    public synchronized boolean syncImportedPlaylist(String sourceKey, String name, List<String> items) throws JSONException {
        String k = "import:" + sourceKey;
        String rec = get(k, null);
        JSONArray arr = new JSONArray(items);
        if (rec == null) {
            JSONObject pl = createPlaylist(name, arr);
            put(k, new JSONObject().put("id", pl.getString("id")).put("at", pl.getLong("updated")).toString());
            return true;
        }
        JSONObject r = new JSONObject(rec);
        JSONObject pl = playlist(r.getString("id"));
        if (pl == null || pl.getLong("updated") != r.getLong("at")) return false; // 지웠거나 이 앱에서 고친 목록
        if (pl.getString("name").equals(name) && pl.getJSONArray("items").toString().equals(arr.toString())) return false;
        pl = updatePlaylist(pl.getString("id"), new JSONObject().put("name", name).put("items", arr));
        put(k, r.put("at", pl.getLong("updated")).toString());
        return true;
    }

    // ───── 만든 가사 ─────
    /** [lrc, source, chk("1": PC 생성기가 확인 필요로 판정)] 또는 null */
    public synchronized String[] lyrics(String key) {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT lrc, source, chk FROM lyrics WHERE key = ?", new String[]{key})) {
            return c.moveToFirst() ? new String[]{c.getString(0), c.getString(1), c.getInt(2) == 1 ? "1" : "0"} : null;
        }
    }

    public synchronized void setLyrics(String key, String lrc, String source, boolean check) {
        ContentValues v = new ContentValues();
        v.put("key", key); v.put("lrc", lrc); v.put("source", source); v.put("updated", System.currentTimeMillis()); v.put("chk", check ? 1 : 0);
        SQLiteDatabase w = getWritableDatabase();
        w.insertWithOnConflict("lyrics", null, v, SQLiteDatabase.CONFLICT_REPLACE);
        w.delete("lyrics_rejected", "key = ?", new String[]{key}); // PC가 다시 만들어 보냈으면 되돌림은 풀린다
    }

    public synchronized void clearLyrics() {
        SQLiteDatabase w = getWritableDatabase();
        w.delete("lyrics", null, null);
        w.delete("lyrics_rejected", null, null);
    }

    /** 만든 가사를 지우고 되돌린 곡으로 남긴다 */
    public synchronized void rejectLyrics(String key) {
        SQLiteDatabase w = getWritableDatabase();
        w.delete("lyrics", "key = ?", new String[]{key});
        ContentValues v = new ContentValues();
        v.put("key", key); v.put("at", System.currentTimeMillis());
        w.insertWithOnConflict("lyrics_rejected", null, v, SQLiteDatabase.CONFLICT_REPLACE);
    }

    /** [{id, at(ms)}] */
    public synchronized JSONArray rejectedLyrics() throws JSONException {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT key, at FROM lyrics_rejected", null)) {
            while (c.moveToNext()) out.put(new JSONObject().put("id", c.getString(0)).put("at", c.getLong(1)));
        }
        return out;
    }

    public synchronized void deleteLyrics(String key) {
        getWritableDatabase().delete("lyrics", "key = ?", new String[]{key});
    }

    // ───── 화면 상태 (기기를 가리지 않는 것: js/prefs.js) ─────
    public synchronized JSONObject prefs() {
        try { return new JSONObject(get("ui_prefs", "{}")); } catch (JSONException e) { return new JSONObject(); }
    }

    /** 바뀐 부분만 합친다: null이면 지우고, 객체끼리는 한 단계 아래까지 합친다(그 안의 null도 지움), 나머지는 바꾼다 */
    public synchronized JSONObject mergePrefs(JSONObject patch) throws JSONException {
        JSONObject cur = prefs();
        java.util.Iterator<String> it = patch.keys();
        while (it.hasNext()) {
            String k = it.next();
            Object v = patch.get(k);
            if (v == JSONObject.NULL) { cur.remove(k); continue; }
            JSONObject old = cur.optJSONObject(k);
            if (v instanceof JSONObject && old != null) {
                JSONObject pv = (JSONObject) v;
                java.util.Iterator<String> it2 = pv.keys();
                while (it2.hasNext()) { String kk = it2.next(); Object vv = pv.get(kk); if (vv == JSONObject.NULL) old.remove(kk); else old.put(kk, vv); }
            } else cur.put(k, v);
        }
        put("ui_prefs", cur.toString());
        return cur;
    }

    // ───── 설정 ─────
    public synchronized String get(String k, String def) {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT v FROM kv WHERE k = ?", new String[]{k})) {
            return c.moveToFirst() ? c.getString(0) : def;
        }
    }

    public synchronized void put(String k, String v) {
        ContentValues cv = new ContentValues();
        cv.put("k", k); cv.put("v", v);
        getWritableDatabase().insertWithOnConflict("kv", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }
}
