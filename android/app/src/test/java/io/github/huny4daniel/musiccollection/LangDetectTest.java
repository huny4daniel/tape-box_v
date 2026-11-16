package io.github.huny4daniel.musiccollection;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 가사 글자로 곡 언어 짐작 (화면 js/lang.js의 ofLyrics와 같은 규칙) */
public class LangDetectTest {
    @Test public void koreanWithEnglishLines() {
        assertEquals("ko", LangDetect.ofLyrics("Oh baby baby I love you so much tonight 너를 사랑해 정말로 오늘 밤에"));
    }
    @Test public void japaneseWithEnglishLines() {
        assertEquals("ja", LangDetect.ofLyrics("Hello my friend so long time no see 君のことをずっと待っていたんだよ"));
    }
    @Test public void english() {
        assertEquals("en", LangDetect.ofLyrics("I want to hold your hand, and when I touch you I feel happy inside"));
    }
    @Test public void chineseIsEtc() {
        assertEquals("etc", LangDetect.ofLyrics("我爱你就像老鼠爱大米不管有多少风雨我都会依然陪着你我想你想着你"));
    }
    @Test public void tooShortIsUnknown() {
        assertNull(LangDetect.ofLyrics("짧은 글"));
        assertNull(LangDetect.ofLyrics(null));
    }
    @Test public void lrcTagsIgnored() {
        assertEquals("ko", LangDetect.ofLrc("[ar:Artist Name Here]\n[00:01.00]너를 사랑해 정말로\n[00:05.00]오늘 밤에 너와 함께 걷고 싶어 이 길을"));
    }
    @Test public void validValues() {
        assertTrue(LangDetect.valid("ja"));
        assertFalse(LangDetect.valid("fr"));
        assertFalse(LangDetect.valid(null));
    }
}
