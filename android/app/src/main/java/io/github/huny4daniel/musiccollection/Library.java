package io.github.huny4daniel.musiccollection;

import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Log;

import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

/** 폰의 음악을 MediaStore에서 읽어 곡 목록을 만든다. 화면과 재생기는 모두 여기의 곡 id를 쓴다. */
public class Library {
    private static final String TAG = "Library";
    private final Context ctx;
    private final Db db;
    private volatile List<Track> tracks = Collections.emptyList();
    private volatile Map<String, Track> byId = Collections.emptyMap();
    private volatile Map<String, Track> albumRep = Collections.emptyMap();
    private volatile boolean scanned = false;
    /** 지난 스캔의 곡 구성 (id·파일·폴더). 같으면 화면을 다시 읽게 할 필요가 없다 */
    private long signature = 0;
    /** 음악이 든 폴더마다 곡 수 (제외한 폴더도 포함) */
    private volatile Map<String, Integer> folderCounts = Collections.emptyMap();
    private final Map<String, JSONObject> lyricsCache = Collections.synchronizedMap(new LinkedHashMap<String, JSONObject>(64, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, JSONObject> e) { return size() > 64; }
    });

    public Library(Context ctx, Db db) { this.ctx = ctx.getApplicationContext(); this.db = db; }

    public boolean isScanned() { return scanned; }
    public List<Track> all() { return tracks; }
    public int size() { return tracks.size(); }
    public Track get(String id) { return id == null ? null : byId.get(id); }
    public Track albumRep(String albumKey) { return albumRep.get(albumKey); }

    /** 라이브러리를 다시 읽는다. 곡 구성(곡·파일 위치·폴더)이 지난번과 달라졌으면 true */
    public synchronized boolean scan() {
        long t0 = System.currentTimeMillis();
        List<String> proj = new ArrayList<>(List.of(
                MediaStore.Audio.Media._ID, MediaStore.Audio.Media.TITLE, MediaStore.Audio.Media.ARTIST,
                MediaStore.Audio.Media.ALBUM, MediaStore.Audio.Media.ALBUM_ID, MediaStore.Audio.Media.DURATION,
                MediaStore.Audio.Media.TRACK, MediaStore.Audio.Media.YEAR, MediaStore.Audio.Media.DATE_ADDED,
                MediaStore.Audio.Media.DATE_MODIFIED, MediaStore.Audio.Media.MIME_TYPE, MediaStore.Audio.Media.SIZE,
                "album_artist", MediaStore.Audio.Media.DATA, MediaStore.Audio.Media.RELATIVE_PATH));
        boolean hasGenre = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R;
        if (hasGenre) proj.add(MediaStore.Audio.Media.GENRE);

        List<Track> list = new ArrayList<>();
        Map<String, Track> ids = new HashMap<>();
        Map<Long, Track> byMedia = new HashMap<>();
        Map<String, Track> byPath = new HashMap<>();
        Map<String, Integer> folders = new TreeMap<>();
        FolderFilter filter = FolderFilter.load(db);
        try (Cursor c = ctx.getContentResolver().query(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, proj.toArray(new String[0]),
                MediaStore.Audio.Media.IS_MUSIC + " != 0", null, null)) {
            if (c != null) while (c.moveToNext()) {
                Track t = new Track();
                t.mediaId = c.getLong(0);
                t.title = nz(c.getString(1));
                t.artist = cleanArtist(c.getString(2));
                t.album = nz(c.getString(3));
                t.albumKey = String.valueOf(c.getLong(4));
                t.duration = c.getLong(5);
                int tr = c.getInt(6);
                t.disc = Math.max(1, tr / 1000); t.track = tr % 1000;
                t.year = c.getInt(7);
                long added = c.getLong(8) * 1000, mod = c.getLong(9) * 1000;
                // 기기로 옮긴 날보다 파일을 받은 날이 이를 수 있어 둘 중 이른 쪽을 수집한 날로 본다
                t.addedAt = (added > 0 && mod > 0) ? Math.min(added, mod) : Math.max(added, mod);
                t.mime = c.getString(10) == null ? "audio/mpeg" : c.getString(10);
                t.size = c.getLong(11);
                t.albumArtist = cleanArtist(c.getString(12));
                String path = c.getString(13);
                t.path = path;
                String folder = FolderFilter.norm(c.getString(14));
                if (hasGenre) t.genre = nz(c.getString(15));
                if (t.duration < 1000) continue;
                folders.merge(folder, 1, Integer::sum);
                if (!filter.includes(folder)) continue;
                t.id = keyOf(t);
                Track kept = ids.get(t.id); // 같은 곡이 두 번 들어 있으면 하나만
                if (kept == null) { ids.put(t.id, t); list.add(t); kept = t; }
                byMedia.put(t.mediaId, kept);
                if (path != null && !path.isEmpty()) byPath.put(PlaylistImport.normPath(path), kept);
            }
        } catch (SecurityException e) {
            Log.w(TAG, "no permission", e);
        }

        // 태그를 고쳐 키가 바뀐 곡은 번호를 새로 받기 전에 예전 기록을 잇는다 (F-19)
        int relinked = relink(db, list);

        // 처음 보는 곡에 수집 번호를 붙인다
        Map<String, Db.Meta> meta = db.allMeta();
        List<Track> fresh = new ArrayList<>();
        for (Track t : list) if (!meta.containsKey(t.id)) fresh.add(t);
        fresh.sort((a, b) -> a.addedAt != b.addedAt ? Long.compare(a.addedAt, b.addedAt)
                : a.album.equals(b.album) ? Integer.compare(a.disc * 1000 + a.track, b.disc * 1000 + b.track) : a.album.compareTo(b.album));
        db.assignNumbers(fresh);
        db.updateSeen(list, System.currentTimeMillis());

        PlaylistImport.importAll(ctx, db, byMedia, byPath);

        mergeAlbums(list);
        Map<String, Track> rep = new HashMap<>();
        for (Track t : list) if (!rep.containsKey(t.albumKey)) rep.put(t.albumKey, t);
        long sig = 17;
        for (Track t : list) sig = sig * 31 + (t.id + "" + t.mediaId + "" + t.path).hashCode();
        for (Map.Entry<String, Integer> e : folders.entrySet()) sig = sig * 31 + (e.getKey() + "" + e.getValue()).hashCode();
        boolean changed = !scanned || sig != signature;
        signature = sig;
        tracks = list; byId = ids; albumRep = rep; folderCounts = folders; scanned = true;
        Log.i(TAG, "scanned " + list.size() + " tracks (" + fresh.size() + " new, " + relinked + " relinked) in " + (System.currentTimeMillis() - t0) + "ms" + (changed ? " · changed" : ""));
        return changed;
    }

    /** 같은 파일로 볼 길이 차이. 태그만 고치면 길이는 그대로지만, 디코더에 따라 조금 다르게 잴 수 있다 */
    static final long RELINK_DURATION_SLACK_MS = 2000;

    /**
     * 같은 파일의 태그를 고쳐 키가 바뀐 곡을 찾아 예전 기록을 옮긴다 (ADR-0006). 옮긴 곡 수를 돌려준다.
     * 이번 스캔의 곡 경로가 예전에 다른 키로 본 경로와 같고, 그 예전 키가 이번 스캔에 없고 기록이 있을 때만 잇는다.
     * 같은 이름으로 다른 곡을 받은 경우를 거르려고 길이도 비슷해야 한다. 경로가 다르면 사용자가 직접 고른다 (F-19.4)
     */
    static int relink(Db db, List<Track> list) {
        Map<String, Track> nowById = new HashMap<>();
        for (Track t : list) nowById.put(t.id, t);
        Map<String, Db.Meta> meta = db.allMeta();
        Map<String, Db.Seen> byPath = new HashMap<>(); // 경로마다 그 경로에서 마지막으로 본, 지금은 없는 예전 곡
        for (Db.Seen s : db.seen().values()) {
            if (s.path == null || s.path.isEmpty() || nowById.containsKey(s.key) || !meta.containsKey(s.key)) continue;
            String p = PlaylistImport.normPath(s.path);
            Db.Seen cur = byPath.get(p);
            if (cur == null || s.seenAt > cur.seenAt) byPath.put(p, s);
        }
        if (byPath.isEmpty()) return 0;
        int n = 0;
        for (Track t : list) {
            if (t.path == null || t.path.isEmpty()) continue;
            Db.Seen old = byPath.remove(PlaylistImport.normPath(t.path));
            if (old == null || Math.abs(old.duration - t.duration) > RELINK_DURATION_SLACK_MS) continue;
            if (db.mergeRecords(old.key, t.id)) n++;
        }
        return n;
    }

    /**
     * MediaStore는 앨범명·앨범 아티스트가 같아도 파일이 든 폴더가 다르면 ALBUM_ID를 따로 준다.
     * 같은 앨범을 다른 때 받아 폴더가 갈린 경우를 하나로 묶는다. 남기는 키는 가장 먼저 수집한 쪽이라
     * 그 앨범에 걸어 둔 설정이 그대로 이어진다.
     */
    static void mergeAlbums(List<Track> list) {
        Map<String, Long> firstAt = new HashMap<>();   // 앨범 키 → 가장 이른 수집 시각
        for (Track t : list) firstAt.merge(t.albumKey, t.addedAt, Math::min);
        // 앨범을 곡 단위가 아니라 키 단위로 통째로 합친다 (한 앨범이 일부만 옮겨 가 쪼개지지 않게)
        Map<String, String> parent = new HashMap<>();
        Map<String, String> seen = new HashMap<>();    // 앨범명+앨범 아티스트 → 처음 본 키
        for (Track t : list) {
            String id = albumIdentity(t);
            if (id == null) continue;
            String other = seen.putIfAbsent(id, t.albumKey);
            if (other == null || other.equals(t.albumKey)) continue;
            String a = root(parent, t.albumKey), b = root(parent, other);
            if (a.equals(b)) continue;
            if (earlier(a, b, firstAt)) parent.put(b, a); else parent.put(a, b);
        }
        if (parent.isEmpty()) return;
        for (Track t : list) t.albumKey = root(parent, t.albumKey);
    }

    private static String root(Map<String, String> parent, String k) {
        String p;
        while ((p = parent.get(k)) != null) k = p;
        return k;
    }

    private static String albumIdentity(Track t) {
        if (t.album.isEmpty()) return null;
        String who = !t.albumArtist.isEmpty() ? t.albumArtist : t.artist;
        if (who.isEmpty()) return null;
        return t.album.toLowerCase(Locale.ROOT) + "\u0001" + who.toLowerCase(Locale.ROOT);
    }

    private static boolean earlier(String a, String b, Map<String, Long> firstAt) {
        if (a.equals(b)) return false;
        int c = Long.compare(firstAt.get(a), firstAt.get(b));
        return c != 0 ? c < 0 : a.compareTo(b) < 0;
    }

    private static String nz(String s) { return s == null ? "" : s.trim(); }
    private static String cleanArtist(String s) {
        s = nz(s);
        return "<unknown>".equalsIgnoreCase(s) ? "" : s;
    }

    /** 곡 키: 제목·아티스트·앨범·길이(초)로 만든다. 같은 파일이면 어디로 옮겨도 같다. */
    static String keyOf(Track t) {
        String raw = t.title.toLowerCase(Locale.ROOT) + "\u0001" + t.artist.toLowerCase(Locale.ROOT) + "\u0001"
                + t.album.toLowerCase(Locale.ROOT) + "\u0001" + Math.round(t.duration / 1000.0);
        try {
            byte[] h = MessageDigest.getInstance("SHA-1").digest(raw.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 8; i++) sb.append(String.format(Locale.ROOT, "%02x", h[i]));
            return sb.toString();
        } catch (Exception e) { return Integer.toHexString(raw.hashCode()); }
    }

    /** 설정 화면의 폴더 목록: 폴더마다 곡 수와 지금 꺼져 있는지 */
    public String foldersJson() throws JSONException {
        FolderFilter f = FolderFilter.load(db);
        JSONArray arr = new JSONArray(), off = new JSONArray();
        for (Map.Entry<String, Integer> e : folderCounts.entrySet()) {
            arr.put(new JSONObject().put("path", e.getKey()).put("count", e.getValue()));
            if (!f.includes(e.getKey())) off.put(e.getKey());
        }
        return new JSONObject().put("folders", arr).put("off", off).put("autoNew", f.autoNew).toString();
    }

    /** 폴더 설정을 저장하고 다시 읽는다. 지금 있는 폴더들을 "아는 폴더"로 남긴다 */
    public void setFolders(List<String> off, boolean autoNew) {
        FolderFilter.save(db, off, new ArrayList<>(folderCounts.keySet()), autoNew);
        scan();
    }

    public String libraryJson() throws JSONException {
        Map<String, Db.Meta> meta = db.allMeta();
        JSONArray arr = new JSONArray();
        for (Track t : tracks) {
            Db.Meta m = meta.get(t.id);
            JSONObject o = new JSONObject();
            o.put("id", t.id); o.put("n", m == null ? 0 : m.no);
            o.put("title", t.title); o.put("artist", t.artist); o.put("albumArtist", t.albumArtist);
            o.put("album", t.album); o.put("albumKey", t.albumKey);
            if (t.year > 0) o.put("year", t.year);
            if (t.genre != null && !t.genre.isEmpty()) o.put("genre", t.genre);
            o.put("track", t.track); o.put("disc", t.disc); o.put("duration", t.duration);
            o.put("addedAt", m != null && m.addedAt > 0 ? m.addedAt : t.addedAt);
            if (m != null) {
                o.put("plays", m.plays); o.put("listenedMs", m.listenedMs);
                if (m.firstPlayed > 0) o.put("firstPlayed", m.firstPlayed);
                if (m.lastPlayed > 0) o.put("lastPlayed", m.lastPlayed);
                if (m.fav) { o.put("fav", true); o.put("favAt", m.favAt); }
                if (m.memo != null && !m.memo.isEmpty()) o.put("memo", m.memo);
                if (m.lang != null) o.put("lang", m.lang);
                if (m.lyrLang != null) o.put("lyrLang", m.lyrLang);
            }
            arr.put(o);
        }
        return new JSONObject().put("tracks", arr).toString();
    }

    public JSONObject lyrics(String id) throws JSONException {
        JSONObject cached = lyricsCache.get(id);
        if (cached != null) return cached;
        Track t = get(id);
        JSONObject res = new JSONObject();
        String[] made = t == null ? null : db.lyrics(id);
        List<Id3Lyrics.Line> madeLines = made == null ? null : Id3Lyrics.parseLrc(made[0]);
        Id3Lyrics.Result r = t == null ? null : Id3Lyrics.read(ctx, t.uri());
        String plain = r == null || r.plain == null || r.plain.trim().isEmpty() ? null : r.plain;
        // 만든 싱크 가사는 원본 가사가 거의 다 들어 있을 때만 쓴다 (정렬하다 줄이 빠진 것이면 원본을 보여 준다)
        boolean madeOk = madeLines != null && Id3Lyrics.hasText(madeLines)
                && (plain == null || Id3Lyrics.letters(madeLines) >= Id3Lyrics.letters(plain) * 0.85);
        if (madeOk) {
            JSONArray a = new JSONArray();
            for (Id3Lyrics.Line l : madeLines) a.put(new JSONArray().put(l.ms).put(l.text));
            res.put("synced", a);
            res.put("plain", plain == null ? JSONObject.NULL : plain); // 화면이 싱크 가사를 못 쓸 때를 위해 원본도 함께
            res.put("source", made[1] == null ? "made" : made[1]);
            res.put("check", "1".equals(made[2])); // 확인 필요 곡: 가사 화면에 되돌리기 버튼이 보인다
        } else if (t != null) {
            if (r.synced != null && Id3Lyrics.hasText(r.synced)) {
                JSONArray a = new JSONArray();
                for (Id3Lyrics.Line l : r.synced) a.put(new JSONArray().put(l.ms).put(l.text));
                res.put("synced", a);
            } else res.put("synced", JSONObject.NULL);
            res.put("plain", r.plain == null || r.plain.trim().isEmpty() ? JSONObject.NULL : r.plain);
            res.put("source", "file");
        }
        if (t != null) { // 가사 글자로 곡 언어를 짐작해 남긴다 (추천 컬렉션이 다음부터 이 값을 쓴다)
            StringBuilder sb = new StringBuilder();
            JSONArray syn = res.optJSONArray("synced");
            if (syn != null) for (int i = 0; i < syn.length(); i++) sb.append(syn.getJSONArray(i).optString(1)).append(' ');
            else if (!res.isNull("plain")) sb.append(res.optString("plain"));
            String g = LangDetect.ofLyrics(sb.toString());
            res.put("lang", g == null ? JSONObject.NULL : g);
            db.setLyrLang(id, g);
        }
        lyricsCache.put(id, res);
        return res;
    }

    // ───── 빠진 곡의 기록 가져오기 (F-19.4, F-19.5) ─────

    /** 곡 id의 「예전 곡의 기록 가져오기」에 보일 빠진 곡 목록. 이 곡이 컬렉션에 없으면 null */
    public JSONArray missingFor(String id) throws JSONException {
        Track t = get(id);
        if (t == null) return null;
        return missingFor(t, byId.keySet(), db.allMeta(), db.seen());
    }

    /**
     * 기록이 남아 있지만 이번 스캔에 없는 곡을, 이 곡과 비슷한 순서로 늘어놓는다 (F-19.5).
     * 이름을 아는 곡은 점수 순, 이름을 모르는 곡(본 곡 기록이 생기기 전에 빠진 곡)은 뒤에 재생 횟수 순.
     * 항목: {id, n, plays, lastPlayed, known, title, artist, album, duration} (이름 모르면 known=false, 이름 칸 없음)
     */
    static JSONArray missingFor(Track t, java.util.Set<String> present, Map<String, Db.Meta> meta, Map<String, Db.Seen> seen) throws JSONException {
        List<Object[]> rows = new ArrayList<>(); // [key, Meta, Seen 또는 null, 점수]
        for (Map.Entry<String, Db.Meta> e : meta.entrySet()) {
            String k = e.getKey();
            if (k.equals(t.id) || present.contains(k)) continue;
            Db.Seen sn = seen.get(k);
            rows.add(new Object[]{k, e.getValue(), sn, sn == null ? -1.0 : similarity(t, sn)});
        }
        rows.sort((x, y) -> {
            double a = (double) x[3], b = (double) y[3];
            if (a != b) return Double.compare(b, a);
            Db.Meta ma = (Db.Meta) x[1], mb = (Db.Meta) y[1];
            if (ma.plays != mb.plays) return Integer.compare(mb.plays, ma.plays);
            return Integer.compare(ma.no, mb.no);
        });
        JSONArray out = new JSONArray();
        for (Object[] r : rows) {
            Db.Meta m = (Db.Meta) r[1]; Db.Seen sn = (Db.Seen) r[2];
            JSONObject o = new JSONObject().put("id", r[0]).put("n", m.no).put("plays", m.plays).put("known", sn != null);
            if (m.lastPlayed > 0) o.put("lastPlayed", m.lastPlayed);
            if (sn != null) o.put("title", nz(sn.title)).put("artist", nz(sn.artist)).put("album", nz(sn.album)).put("duration", sn.duration);
            out.put(o);
        }
        return out;
    }

    /** 0 이상. 길이가 비슷할수록, 제목·아티스트·앨범이 비슷할수록 크다 (제목 > 아티스트 > 앨범) */
    static double similarity(Track t, Db.Seen s) {
        long d = Math.abs(t.duration - s.duration);
        double dur = d <= RELINK_DURATION_SLACK_MS ? 3 : d <= 10_000 ? 1.5 : d <= 30_000 ? 0.5 : 0;
        return dur + 3 * textSim(t.title, s.title) + 2 * textSim(t.artist, s.artist) + textSim(t.album, s.album);
    }

    /** 두 글이 얼마나 비슷한지 0~1. 띄어쓰기·문장부호·대소문자는 보지 않고, 같으면 1, 한쪽이 다른 쪽을 품으면 0.8, 그 외는 두 글자 묶음이 겹치는 정도 */
    static double textSim(String a, String b) {
        a = simple(a); b = simple(b);
        if (a.isEmpty() || b.isEmpty()) return 0;
        if (a.equals(b)) return 1;
        if (a.contains(b) || b.contains(a)) return 0.8;
        List<String> ga = grams(a), gb = grams(b);
        int total = ga.size() + gb.size(), hit = 0;
        for (String g : gb) if (ga.remove(g)) hit++;
        return 0.8 * 2.0 * hit / total;
    }

    /** 두 글자 묶음 (한 글자면 그 글자 하나) */
    private static List<String> grams(String s) {
        List<String> out = new ArrayList<>();
        if (s.length() == 1) out.add(s);
        for (int i = 0; i + 1 < s.length(); i++) out.add(s.substring(i, i + 2));
        return out;
    }

    private static String simple(String s) {
        return s == null ? "" : s.toLowerCase(Locale.ROOT).replaceAll("[\\s\\p{Punct}\\p{IsPunctuation}]+", "");
    }

    /** 빠진 곡(from)의 기록을 이 곡(id)으로 옮긴다 (F-19.4). 이 곡이 없거나, from이 지금 컬렉션에 있거나, 기록이 없으면 false */
    public boolean adopt(String id, String from) {
        if (get(id) == null || from == null || get(from) != null) return false;
        if (!db.mergeRecords(from, id)) return false;
        forgetLyrics(id); // 예전 곡의 가사로 바뀌었을 수 있다
        return true;
    }

    public void forgetLyrics(String id) { lyricsCache.remove(id); }
    public void forgetAllLyrics() { lyricsCache.clear(); }

    /** 재생기에 넣을 항목. 화면에서는 id만 넘기고 여기서 파일·표시 정보를 채운다. */
    public MediaItem toMediaItem(String id) {
        Track t = get(id);
        if (t == null) return null;
        MediaMetadata md = new MediaMetadata.Builder()
                .setTitle(t.title).setArtist(t.artist).setAlbumTitle(t.album)
                .setAlbumArtist(t.albumArtist.isEmpty() ? null : t.albumArtist)
                .setArtworkUri(Uri.parse("http://127.0.0.1:" + WebServer.PORT + "/api/art/" + t.albumKey + "?s=640"))
                .setIsPlayable(true).setIsBrowsable(false)
                .build();
        return new MediaItem.Builder().setMediaId(t.id).setUri(t.uri()).setMimeType(t.mime).setMediaMetadata(md).build();
    }
}
