package io.github.huny4daniel.musiccollection;

/** 가사 글자로 곡 언어를 짐작한다. 화면(js/lang.js의 ofLyrics)과 같은 규칙: "ko"·"ja"·"en"·"etc" 또는 null(모름) */
public final class LangDetect {
    private LangDetect() {}

    public static String ofLyrics(String s) {
        if (s == null) return null;
        int h = 0, k = 0, c = 0, l = 0;
        for (int i = 0; i < s.length(); ) {
            int u = s.codePointAt(i);
            i += Character.charCount(u);
            if ((u >= 0xac00 && u <= 0xd7a3) || (u >= 0x3131 && u <= 0x318e)) h++;
            else if ((u >= 0x3041 && u <= 0x30ff) || (u >= 0x31f0 && u <= 0x31ff) || (u >= 0xff66 && u <= 0xff9d)) k++;
            else if ((u >= 0x4e00 && u <= 0x9fff) || (u >= 0x3400 && u <= 0x4dbf)) c++;
            else if ((u >= 0x41 && u <= 0x5a) || (u >= 0x61 && u <= 0x7a) || (u >= 0xc0 && u <= 0x24f)) l++;
        }
        int n = h + k + c + l;
        if (n < 20) return null;
        if (k >= 10 && k >= n * 0.05) return "ja";
        if (h >= n * 0.1) return "ko";
        if (c >= n * 0.3) return "etc";
        return l >= n * 0.5 ? "en" : null;
    }

    /** LRC의 [mm:ss.xx] 같은 꼬리표를 빼고 글만 */
    public static String ofLrc(String lrc) {
        return lrc == null ? null : ofLyrics(lrc.replaceAll("\\[[^\\]]*\\]", " "));
    }

    /** 곡 화면에서 직접 고를 수 있는 값 */
    public static boolean valid(String v) {
        return "ko".equals(v) || "ja".equals(v) || "en".equals(v) || "etc".equals(v);
    }
}
