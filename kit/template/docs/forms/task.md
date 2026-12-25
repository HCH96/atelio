---
id: F01-01
title: 동전 줍기
grade: 보통
grade_reason: 위험한 항목은 없지만 테스트로 확인해야 함
depends:
files: src/coin.js
specs: docs/specs/성장/F01_동전_줍기.md
cause:
---

## 범위
- 동전 수를 가진 상태와 줍기 명령을 만든다
- 화면은 만들지 않는다

## 완료 조건
- C1 [테스트] 동전 0개에서 주우면 1개가 된다 (R1)
- C2 [테스트] 동전 999개에서 주우면 999개 그대로다 (R2)
