# 특정 구현에 허용한 설계 예외 검토하기

레거시 주문 어댑터만 내부 수수료 함수를 직접 호출할 수 있다고 가정해요. 검토자는 어떤 어댑터에서 어떤 함수로 향하는 호출을 허용했는지, 그 사유와 만료 시각을 함께 기록해요. 다음 세션에서는 두 구현과 호출 근거를 다시 확인해요.

## 승인 기록

먼저 현재 소스로 인덱스를 생성하세요. `calls`는 [컴파일러 분석](precise-analysis.md)을 설정하고 최신 JavaScript, TypeScript 또는 Go 분석 결과를 반영해야 해요. 양쪽 정의와 정확한 호출이 확인돼야 하며 불확실한 호출이 섞여 있으면 보류해요. 직접 관계를 소스 카드에 적지 마세요.

```sh
llmnav resolve orders.adapter --json
llmnav resolve fees.internal --json
```

검토 후 두 결과를 각각 `consumer`와 `provider`에 넣어 저장소 안에 `approval.json`을 작성하세요. 아래 값은 예시예요.

```json
{
  "consumer": {"repo":"shop","id":"orders.adapter","view":"<어댑터 뷰>"},
  "provider": {"repo":"shop","id":"fees.internal","view":"<수수료 함수 뷰>"},
  "relation": "calls",
  "reviewer": "billing-owner",
  "reason": "레거시 주문 변환을 마칠 때까지 내부 수수료 함수를 직접 호출한다.",
  "expiresAt": "2030-01-01T00:00:00Z",
  "files": ["config/legacy-pricing.json"]
}
```

```sh
llmnav exception-approve --file approval.json
```

- `relation`은 `calls` 또는 로컬 카드에 이미 선언된 `policy`, `workflow`, `fallback`, `mirror`, `migration`, `test`, `replaces`, `deprecated-by` 중 하나예요. 방향이 반대거나 다른 저장소에 있는 대상에는 적용할 수 없어요.
- `expiresAt`에는 미래의 UTC 시각을 초 또는 밀리초 단위로 적으세요. 만료 시각부터 효력이 없어요.
- `files`는 추가 전제 파일을 최대 32개까지 지정하는 선택 항목이에요. 동작에 영향을 주는 별도 설정과 정책 파일을 포함하세요. 선언하지 않은 외부 조건 변화는 감지할 수 없어요.
- 결과의 `receipt`가 승인 ID예요. 검토자와 사유는 평문으로 남으니 비밀값을 넣지 마세요.

## 적용 직전 재검토

코드가 바뀌었다면 분석과 인덱스를 갱신하고 양쪽 대상을 다시 선택하세요. `review.json`에 현재 참조와 원래 승인 ID를 넣어요.

```json
{
  "receipt": "<승인 ID>",
  "consumer": {"repo":"shop","id":"orders.adapter","view":"<현재 어댑터 뷰>"},
  "provider": {"repo":"shop","id":"fees.internal","view":"<현재 함수 뷰>"},
  "relation": "calls"
}
```

```sh
llmnav exception-review --file review.json
```

조회가 성공해도 `applicable`이 `true`인 경우에만 기존 예외를 적용하세요. 오류, 알 수 없는 결과, 도구 부재 시에는 수동 검토로 돌리세요.

| 결과 | 의미 |
| --- | --- |
| `applicable` | 양쪽의 소스 파일, 계약, 경로, 레지스트리 항목, 관계와 추가 전제가 일치해요. 관련 없는 다른 파일만 바뀌었다면 새 뷰에서도 유지될 수 있어요. |
| `scope-mismatch` | 저장소, 대상 ID, 방향 또는 관계 종류가 달라요. 후속 모듈은 별도 검토가 필요해요. |
| `consumer-changed`, `provider-changed` | 한쪽 구현의 근거가 바뀌었어요. 같은 파일 안의 무관한 편집도 재검토를 유발할 수 있어요. |
| `relation-changed`, `dependencies-changed` | 관계의 근거나 지정한 추가 파일 내용이 바뀌었어요. |
| `unverified` | 관계나 파일을 확인할 수 없거나 현재 시각이 승인 시각보다 일러요. |
| `expired`, `revoked` | 만료됐거나 명시적으로 철회된 승인입니다. |

오래된 참조나 손상된 승인 기록은 오류로 처리해요. `approved`와 `current`를 따로 반환하며 원래 승인 기록은 갱신하지 않아요. 이 도구는 로컬 검토 내역을 대조해요. 검토자 신원을 인증하거나 코드 실행을 차단하지 않아요. 호스트가 승인 권한과 파일 접근을 관리해야 해요.

## 철회, 이관과 롤백

```sh
llmnav exception-revoke <승인-ID>
llmnav exception-import --file legacy-exceptions.md
llmnav resume <가져온-목록-ID>
```

철회 표시는 `.llmnav/local/exceptions/revoked/`에 남아요. 승인 원본과 철회 표시를 함께 보관하세요. 로컬 기록을 지우거나 이전 백업으로 교체하면 철회 사실을 잃을 수 있어요. Markdown 목록은 [미검증 인수인계](handoff.md)로 가져오며 체크 표시가 있어도 승인 권한이 생기지 않아요. 1.4로 돌아간 경우 예외 자동 적용을 중지하고 수동 검토 절차를 사용하세요.

ESM에서는 `approveException`, `reviewException`, `revokeException`을 사용해요. MCP의 `llmnav_exception`은 `review.json`과 같은 입력을 받으며 조회만 지원해요.

## 효과 측정

저장소에서 `node benchmarks/exception-evaluation.js reviews.json`을 실행하세요. 각 사례에 고유한 `caseId`와 사람이 검토한 `scenario`, 실제 예외 적용 여부인 `applied`를 넣어요.

```json
[
  {"caseId":"adapter-01","scenario":"expired","applied":false},
  {"caseId":"adapter-02","scenario":"unrelated","applied":true}
]
```

`expired`, `revoked`, `consumer`, `provider`, `relation`은 각각 만료, 철회, 소비자 변경, 제공자 변경, 관계 변경 사례예요. 여기에서 적용한 건을 `invalidReuse`로 세요. `unrelated`는 무관한 변경 사례이며 승인을 유지하지 못한 비율을 `unnecessaryReviewRate`로 따로 계산해요. 여섯 유형이 모두 있고 잘못된 적용이 0건일 때만 `meetsSafetyTarget`이 참이에요. 위 예시는 형식 설명용이에요.
