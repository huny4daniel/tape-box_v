package io.github.huny4daniel.musiccollection;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.List;

/** 가사 규칙: 글 없는 시간 가사는 가사로 치지 않고, 만든 싱크 가사에 원본 글자가 얼마나 들어 있는지 센다 */
public class LyricsRulesTest {
    // F-12.1 PC가 만든 시간 가사가 있으면 태그 가사보다 먼저 쓴다 (원본 글자가 거의 다 들어 있을 때)
    @Test public void f12_1_madeLyricsComeFirst() {
        List<Id3Lyrics.Line> made = Id3Lyrics.parseLrc("[00:01.00]하늘이 파랗다\n[00:03.00]바람이 분다");
        assertTrue("태그 가사가 없으면 만든 가사", Id3Lyrics.useMade(made, null));
        assertTrue("태그 가사와 글자가 같으면 만든 가사", Id3Lyrics.useMade(made, "하늘이 파랗다\n바람이 분다"));
        assertFalse("줄이 빠진 만든 가사는 쓰지 않음", Id3Lyrics.useMade(Id3Lyrics.parseLrc("[00:01.00]하늘이 파랗다"), "하늘이 파랗다\n바람이 분다\n구름이 간다"));
        assertFalse("글 없는 만든 가사는 쓰지 않음", Id3Lyrics.useMade(Id3Lyrics.parseLrc("[00:01.00]\n[00:02.00]"), "하늘"));
        assertFalse(Id3Lyrics.useMade(null, "하늘"));
    }

    // F-12.2 시간만 있는 LRC는 가사로 치지 않는다
    @Test public void timeOnlyLrcHasNoText() {
        List<Id3Lyrics.Line> l = Id3Lyrics.parseLrc("[00:01.00]\n[00:02.00]\n[00:03.00]");
        assertFalse(Id3Lyrics.hasText(l));
        assertTrue(Id3Lyrics.hasText(Id3Lyrics.parseLrc("[00:01.00]하늘\n[00:02.00]")));
        assertFalse(Id3Lyrics.hasText(null));
    }

    @Test public void lettersIgnoreSpacesAndMarks() {
        assertEquals(6, Id3Lyrics.letters("하늘이, 파랗다!"));
        assertEquals(4, Id3Lyrics.letters("a b-c d"));
        List<Id3Lyrics.Line> l = Id3Lyrics.parseLrc("[00:01.00]하늘이 파랗다\n[00:03.00]\n[00:05.00]바람이 분다");
        assertEquals(11, Id3Lyrics.letters(l));
    }
}
