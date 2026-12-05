# Luma Link

휴대폰 화면이나 손전등의 **점멸**을 다른 휴대폰 카메라로 읽는 브라우저 기술 시연. 한 장에 메시지를 담는 QR 방식이 아닙니다.

- [시연 사이트](https://luma-optical-link.hoonex.chatgpt.site/)
- [선행 발표에서 이어진 탐구](docs/follow-up-study.md)
- [연구 기록](docs/research-log.md) · [논문 심층 비교](docs/literature-review.md) · [재전송 모형](docs/repeat-schedule.md)
- [수신 검증 이력](docs/camera-validation.md) · [폰 두 대 테스트 카드](docs/field-test-card.md)
- [야간 후속 탐구 요약](docs/overnight-validation.md)
- [공간 그리드 v2 설계·검증](docs/spatial-grid-v2.md)

## 사용
두 기기에서 사이트를 엽니다. 받는 쪽에서 **받기 → 카메라 켜기**, 보내는 쪽에서 메시지를 입력하고 **전송 시작**을 누릅니다. 후면과 전면을 선택할 수 있습니다. 화면 모드가 기본이며, 색이 뭉개지면 흑백 모드를 비교할 수 있습니다. 패킷 검사와 UTF-8 검증을 통과한 메시지만 표시하며, 발신자를 인증하지는 않습니다.

전송 방법에서 **공간 그리드 v2**를 고르면 화면에 세 모서리 표식과 4×4 격자가 뜨고, 받는 쪽은 그 사각형만 읽습니다. 배경 사람이 움직이거나 카메라가 흔들려도 표식 안쪽만 보므로 기본 점멸 모드보다 약 10배 빠르고(약 11 B/s) 배경 변화에 훨씬 강합니다. 세 모서리 표식이 모두 화면에 들어와야 하며, 자세한 원리는 [공간 그리드 v2](docs/spatial-grid-v2.md)에 있습니다.

점멸하는 화면이나 플래시를 사람의 눈에 가까이 향하지 마세요. 번쩍이는 빛에 민감한 사람 주변에서는 실행하지 마세요. 실제 전송 가능 거리와 성공률은 기기, 조명, 자세에 따라 달라집니다.

## 로컬 실행과 테스트
별도 패키지 설치가 필요 없는 정적 사이트입니다. 카메라 권한은 HTTPS 또는 localhost에서 사용합니다.

```bash
python3 -m http.server 8080 --directory dist
node tests/soft-pulse.cjs
node tests/dual-erasure.cjs
node tests/focus.cjs
```

전체 빠른 확인: `bash scripts/test.sh`. 느린 합성 시나리오 묶음: `bash scripts/test.sh --field`. 손떨림·노출·프레임 공백을 겹친 비교: `node scripts/stress-optical.cjs`. 공간 그리드까지 포함한 전체 검사(합성 카메라·실제 페이지·캔버스 재검증): `bash test.sh`. 사용자 영상은 저장소에 들어 있지 않습니다. 본인 영상이 있다면 [비공개 재생 비교 도구](docs/private-optical-replay.md)로 영상과 원문을 공개하지 않고 같은 프레임을 여러 수신판에 비교할 수 있습니다.

`dist/`가 실행 소스, `tests/`가 검증 코드입니다. 실기기 영상·개인 메시지·배포 설정은 커밋하지 않습니다.
