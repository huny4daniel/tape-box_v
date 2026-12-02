#!/usr/bin/env bash
# Gradle을 돌리되, 라이브러리 받기가 막혀 실패했을 때만 잠시 쉬고 다시 돌린다.
# Maven Central이 가끔 429(요청이 너무 많음)로 거절해 릴리즈가 통째로 실패했다 (v1.7.0).
# 시험이 진짜로 실패한 경우는 다시 돌리지 않고 바로 실패로 끝낸다.
set -o pipefail
log=$(mktemp)
tries=4
for i in $(seq 1 "$tries"); do
  ./gradlew "$@" 2>&1 | tee "$log"
  code=$?
  [ "$code" -eq 0 ] && exit 0
  if ! grep -qE "Could not (GET|HEAD|download|resolve)|status code (429|5[0-9][0-9])|Read timed out|Connection reset" "$log"; then
    exit "$code"
  fi
  [ "$i" -eq "$tries" ] && break
  wait=$((i * 30))
  echo "::warning::라이브러리 받기 실패 ($i/$tries), ${wait}초 뒤 다시 시도"
  sleep "$wait"
done
exit "$code"
