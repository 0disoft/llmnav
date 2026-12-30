# 변경된 근거에 의존하는 결정만 다시 확인하기

예를 들어 수수료 테스트 로그가 바뀌면 그 테스트를 근거로 삼은 재사용 보고서와 인수인계 목록을 다시 확인해야 해요. LLMNav는 영수증에 기록된 연결을 따라 영향을 받는 결정을 찾아요. 원래 테스트를 실행하거나 승인 기간을 연장하지 않아요.

## 1. 확인할 결정 목록 만들기

기존 영수증을 골라 프로젝트 안에 `decisions.json`으로 저장하세요. 아래 예시에서 필요한 유형만 남기고 실제 ID로 바꿔 주세요. 한 목록에는 1~256개를 넣을 수 있어요.

```json
[
  {"kind":"verification","receipt":"<일반 검증 ID>"},
  {"kind":"reuse","receipt":"<재사용 보고서 ID>"},
  {"kind":"handoff","receipt":"<인수인계 ID>"},
  {"kind":"failure","receipt":"<실패 기록 ID>","scenario":"<record.scenario>","view":"<record.targetRef.view>"},
  {"kind":"exception","receipt":"<설계 예외 승인 ID>"},
  {"kind":"merge","receipt":"<병합 최종 결정 ID>"},
  {"kind":"combination","receipt":"<저장소 조합 결과 ID>"}
]
```

- 일반 검증은 `record-verification`의 `id`를 써요. 특정 계획이나 조합의 문맥이 필요한 검증은 상위 보고서나 조합 결과를 지정하세요. 원래의 검증 문맥을 임의로 채우지 않아요.
- 실패 기록은 당시의 시나리오 해시와 뷰가 필요해요. 기존 실패가 아직 유효한지 확인하며 새 접근법에 대한 경고 여부는 [실패 검토](failure.md)로 확인하세요.
- 병합은 양쪽 부모 기록, 공통 기준과 사용한 예외까지 추적해요. 별도의 승인 갱신은 없어요.
- 외부 저장소 조합이 있으면 색인을 만들 때와 조회할 때 모두 [호스트의 저장소 목록](combination.md)을 지정하세요.

```sh
llmnav decision-index --file decisions.json --repositories /opt/llmnav/roots.json
```

로컬 결정만 확인할 때는 `--repositories`를 생략하세요. 출력의 `receipt`가 이후 사용할 목록 ID예요. `index`는 파생 색인의 ID예요. `complete`가 거짓이면 목록만 보존하고 전체 재검증을 사용해요. 원본이 추가됐거나 새 기준 시점이 필요하면 목록을 갱신해 다시 실행하세요.

## 2. 변경 후 재검증하기

```sh
llmnav revalidate <목록-ID> --repositories /opt/llmnav/roots.json
llmnav revalidate <목록-ID> --mode incremental --repositories /opt/llmnav/roots.json
llmnav revalidate <목록-ID> --mode full --repositories /opt/llmnav/roots.json
```

| 모드 | 동작 |
| --- | --- |
| `compare` | 기본값이에요. 선별한 결정을 다시 확인한 뒤, 별도로 전체를 계산해 결과 요약 해시를 비교해요. |
| `incremental` | 근거가 바뀐 결정만 다시 확인해요. 목록을 만든 시점이 비교 기준이에요. |
| `full` | 색인을 사용하지 않고 목록 전체를 확인해요. |

결과에서 `mode`는 실제 실행 방식을, `reason`은 전체 재검증으로 전환한 이유를 나타내요. `checks`에 이번 판정 결과와 원본 영수증 ID가 들어 있어요. `skipped`는 선별 검사에서 제외한 항목이에요. 새 승인이나 성공 판정으로 간주하지 마세요. `changed`에는 달라진 근거의 키가, `shadowCount`에는 대조용으로 별도 계산한 결정 수가 나와요. 전체 대조와 일치하지 않은 항목은 `missed`로 확인해요.

입력 파일과 로그의 내용, 참조 뷰, 실행 환경, 승인 시각과 만료 경계, 철회 표시, 외부 저장소 연결 상태를 검사해요. 같은 근거를 공유하는 결정은 함께 다시 확인해요. 전체 탐색 뷰에 의존하는 결정은 무관한 소스 변경에도 재검증될 수 있어요. 이전 참조를 새 참조로 자동 교체하지 않아요.

## 안전장치와 롤백

- 누락되거나 손상된 근거, 순환, 2,048개를 초과하는 연결 기록, 1 MiB가 넘는 파생 기록, 검사 도중 입력 변경이 있으면 전체 계산을 사용해요. 목록 자체가 손상된 경우에는 범위를 알 수 없어 오류로 중단해요. 원래 목록 파일로 다시 시작하세요.
- 대조 결과가 다르면 전체 결과를 반환해요. CLI와 ESM은 해당 색인에 폐기 표시를 남겨 다시 사용하지 않아요. 원인을 해결한 뒤 색인을 새로 만드세요.
- ESM에서는 `buildDecisionIndex(root, items, {repositories})`의 `receipt`를 `revalidateDecisions(root, receipt, {mode, repositories})`에 전달하세요.
- MCP의 `llmnav_revalidate`는 `{receipt}`로 기본적으로 전체 대조를 수행해요. 읽기 전용이므로 불일치를 발견하면 호스트에서 해당 색인 사용을 중단하고 CLI로 대조해 폐기 표시를 남기세요. 전용 서버에서 [캐시](decision-cache.md)를 켜면 캐시 대조 불일치 시 해당 핸들만 중단돼요.
- 원본 영수증은 수정하지 않아요. 1.7로 돌아가면 `.llmnav/local/revalidation/`을 사용하지 않고 개별 조회 명령으로 확인하세요.

## 재현 실험

저장소에서 `node benchmarks/decision-revalidation.js`를 실행하세요. 임시 폴더에 합성 검증 기록 120개를 만들고 각 입력 파일을 10개씩 공유하게 해요. 기준 상태에서 파일 1개, 3개, 6개를 바꾼 세 경우의 선별 판정을 각각 전체 재검증과 비교해요.

`missed`는 전체 결과와 달라진 결정 수, `reduction`은 전체 대비 선별 판정 건수 감소율이에요. 누락 0건과 40% 이상 감소가 목표예요. 이 실험의 건수에는 근거 파일을 다시 읽는 비용이나 대조용 전체 판정이 포함되지 않아요. 실행 시간과 실제 저장소의 절감률은 별도 측정이 필요해요.

## 3. 다시 확인할 이유와 다음 행동 보기

`llmnav revalidate <목록-ID> --explain`을 실행하세요. ESM은 `revalidateDecisions(root, receipt, { explain: true })`, MCP는 서버를 `llmnav mcp --explain-revalidation`으로 시작한 뒤 기존처럼 `llmnav_revalidate`에 `{ "receipt": "<목록-ID>" }`를 보내세요.

예를 들어 테스트 로그를 바꾼 뒤 다음과 같은 항목이 `guidance`에 나타나요.

```json
{"input":"test-evidence","decisions":["handoff:<인수인계 ID>","reuse:<보고서 ID>"],"action":"rerun-tests"}
```

| 입력 또는 상황 | 권장 행동 | 확인할 내용 |
| --- | --- | --- |
| 테스트 근거, 소스 파일, 실행 환경 또는 검증 실패 | `rerun-tests` | 같은 조건에서 테스트를 다시 실행하고 검증 기록을 새로 만드세요. |
| 선택과 연결된 저장소 뷰 변경 | `reviewSelection` | 원래 선택 영수증으로 `reviewSelection` 또는 `llmnav reselect`를 실행하세요. ID가 분할됐다면 후보별 역할과 제약을 비교한 뒤 직접 선택하세요. |
| 그 밖의 뷰 변경 또는 근거 변경 | `review-contract`, `review-evidence` | 관련 계약과 원본 영수증을 확인하세요. |
| 승인 만료, 취소 또는 예외 계약 변경 | `human-review` | 기존 승인에 의존하지 말고 검토자에게 다시 요청하세요. |
| 외부 저장소 연결 변경 | `check-bindings` | 호스트에 등록한 저장소와 식별자를 확인하세요. |
| 파일 누락 또는 생성된 뷰와 소스 불일치 | `restore-file`, `regenerate` | 누락된 원본을 확인하거나 해당 저장소에서 `llmnav generate`를 실행한 뒤 다시 검증하세요. |
| 색인 불완전, 폐기 또는 대조 불일치 | `rebuild-index` | 전체 결과를 사용하고 원본을 점검한 뒤 `decision-index`로 목록을 다시 만드세요. |
| 입력 변동 또는 캐시 중단 | `retry-full`, `review-cache` | 입력이 안정되면 전체 검증을 실행하고 캐시 설정과 대조 결과를 확인하세요. |

같은 입력 유형과 권장 행동은 한 행에 모아요. 설명을 요청하면 변경 연결을 확인하기 위해 원본 영수증을 추가로 읽을 수 있어요. 연결을 검증하지 못하면 파일별 원인을 추정하지 않아요. 전체 검증으로 전환한 경우 처음 확인된 누락만 표시할 수 있어요. 직접 요청한 전체 검증은 기준 색인과 비교하지 않아요.

`guidance`에는 명령 원문, 로그 본문, 파일 경로를 넣지 않아요. 기존 캐시 응답의 `evidence`에는 상대경로가 남아요. 안내는 검토할 연결을 보여 주며 실제 결함의 원인을 증명하거나 테스트·재선택·승인을 실행하지 않아요. 옵션을 생략하면 기존 응답을 유지해요.
