# Luma Link

휴대폰 화면이나 손전등의 **점멸**을 다른 휴대폰 카메라로 읽는 브라우저 기술 시연. 한 장에 메시지를 담는 QR 방식이 아닙니다.

- [시연 사이트](https://luma-optical-link.hoonex.chatgpt.site/)
- [선행 발표에서 이어진 탐구](docs/follow-up-study.md)
- [연구 기록](docs/research-log.md) · [논문 심층 비교](docs/literature-review.md) · [재전송 모형](docs/repeat-schedule.md)
- [수신 검증 이력](docs/camera-validation.md) · [폰 두 대 테스트 카드](docs/field-test-card.md)
- [야간 후속 탐구 요약](docs/overnight-validation.md)
- [공간 그리드 v3 설계·검증](docs/spatial-grid-v3.md) · [v2](docs/spatial-grid-v2.md)

## 사용
두 기기에서 사이트를 엽니다. 받는 쪽에서 **받기 → 카메라 켜기**, 보내는 쪽에서 메시지를 입력하고 **전송 시작**을 누릅니다. 후면과 전면을 선택할 수 있습니다. 화면 모드가 기본이며, 색이 뭉개지면 흑백 모드를 비교할 수 있습니다. 패킷 검사와 UTF-8 검증을 통과한 메시지만 표시하며, 발신자를 인증하지는 않습니다.

전송 방법에서 **공간 그리드 v3**를 고르면 화면에 네 모서리 표식과 24×24 격자가 뜨고, 받는 쪽은 그 사각형만 읽습니다. 네 표식으로 원근·기울기(±12°)를 보정하고, 프레임 안 리드솔로몬(17+5)과 프레임 사이 리드솔로몬으로 반사·흔들림·프레임 누락을 견딥니다. 64바이트 메시지가 9프레임(약 1.5초), 11바이트 이하는 한 프레임(약 0.2초)입니다. 자세한 원리는 [공간 그리드 v3](docs/spatial-grid-v3.md)에 있고, 이전 18×18 방식은 [공간 그리드 v2](docs/spatial-grid-v2.md)에 남겨 두었습니다. v2 기호와는 호환되지 않으므로 양쪽 기기가 같은 버전 페이지를 열어야 합니다.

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

배포본(`https://lumalink.agfvrd.workers.dev`)이 실제로 v3로 서는지 확인하려면 `python3 tools/grid_live_check.py` — 라이브 페이지가 그린 기호를 독립 모델로 다시 읽고, 가짜 카메라로 390×844·1280×800 수신까지 확인합니다.

`dist/`가 실행 소스, `tests/`가 검증 코드입니다. 실기기 영상·개인 메시지·배포 설정은 커밋하지 않습니다.
