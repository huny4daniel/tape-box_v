# Changelog

이 파일은 [Keep a Changelog](https://keepachangelog.com/ko/1.1.0/) 형식을 따르며,
버전은 [Semantic Versioning](https://semver.org/lang/ko/)을 따른다.

## [Unreleased]

### Added
- 프로젝트 초기 구조
- PC 프로그램 창을 내리면 화면 오른쪽 아래에 카세트와 재생 조작만 있는 미니 재생바가 늘 위에 뜬다. 끌면 화면 가장자리에 달라붙고, 카세트를 누르면 원래 창으로 돌아간다. 가장자리의 손잡이로 접어 둘 수 있고, X로 프로그램을 끈다
- PC에서 음량 막대 위에 마우스를 올리고 휠을 굴려 음량을 조절할 수 있다

### Fixed
- PC에서 쓰던 중 폰 연결이 끊기면 프로그램을 다시 켜야만 돌아오던 문제. 몇 초 안에 끊김을 알리고, 폰을 다시 찾아 화면을 그대로 이어 쓴다
- 연결이 끊긴 동안 폰과 PC가 각자 다른 곡을 틀었다가 다시 연결되면 양쪽에서 함께 소리가 나던 문제. 폰이 재생 중이면 폰 소리만 남고 PC는 폰의 곡을 비춘다

<!--
릴리즈할 때 위 내용을 아래 형식의 버전 섹션으로 옮기고, [Unreleased]는 비워 둔다.
쓰지 않는 하위 항목은 지운다: Added / Changed / Deprecated / Removed / Fixed / Security

## [0.1.0] - YYYY-MM-DD

### Added
- ...
-->
