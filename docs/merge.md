# 병합 후 두 세션의 선택 비교하기

두 브랜치가 서로 다른 파일에 가격 반올림 함수를 추가하면 Git이 충돌 없이 병합할 수 있어요. LLMNav는 분기 전에 저장한 공통 선택과 각 브랜치의 기록을 대조해 두 구현이 같은 책임을 맡았는지 검토할 단서를 찾아요. Git 명령을 실행하거나 코드를 고치지 않아요.

## 1. 분기 전 공통 기준 저장

먼저 같은 저장소에서 함께 작업할 대상을 선택하세요. 예시의 저장소 ID는 `shop`이고 카드 ID는 `orders.total`이에요.

```sh
llmnav resolve orders.total --json
llmnav merge-base shop/orders.total --view <선택한-뷰>
```

반환된 `receipt`를 두 세션에 전달하세요. 이 기록에는 선택한 구현의 근거와 당시 카드 및 레지스트리 ID 목록이 들어가요. ID 목록은 새로 추가한 구현을 구분할 때 사용해요. 같은 내용은 같은 영수증을 만들어요. 이 기록은 Git 커밋의 조상 관계를 증명하지 않아요. 이미 분기한 과거 작업에 공통 기준을 임의로 만들지 마세요.

## 2. 각 브랜치에서 구현 선택 기록

각 브랜치에서 코드를 수정한 뒤 필요한 분석을 갱신하고 `llmnav generate`를 실행하세요. 구현과 실제로 선택한 공용 모듈의 참조를 `llmnav resolve`로 받아 `choice.json`에 넣어요.

```json
{
  "base": "<공통 기준 영수증>",
  "ref": {"repo":"shop","id":"orders.round","view":"<구현 뷰>"},
  "provider": {"repo":"shop","id":"fees.internal","view":"<공용 모듈 뷰>"},
  "exception": {"receipt":"<승인 영수증>","relation":"calls"}
}
```

```sh
llmnav merge-branch --file choice.json
```

공용 모듈을 선택하지 않았다면 `provider`를 생략하세요. 사용한 예외가 없다면 `exception`을 빼세요. 예외가 있다면 기록 시점에 해당 구현에서 공용 모듈로 향하는 [승인](exception.md)이 유효해야 해요. 공용 모듈 선택 자체는 세션이 명시한 정보예요. 실제 호출과 동작은 [재사용 검토](reuse.md)로 따로 확인하세요.

### 선택 이유와 실패 근거 연결하기

편집 전에 남긴 [재사용 계획](reuse.md)이 있으면 `choice.json`에 다음 필드를 추가하세요. 실패 기록이 없으면 `failure`를 통째로 생략하세요.

```json
{
  "plan": "<reuse-plan의 receipt>",
  "failure": {"receipt":"<failure-record의 receipt>", "scenario":"<failure-record의 record.scenario>"}
}
```

계획의 대상은 브랜치 구현과 같아야 해요. `provider`를 명시했다면 계획에서 검토한 모듈과도 일치해야 해요. 실패 기록은 같은 계획과 해당 브랜치의 구현 뷰에 연결되고 검증 결과가 여전히 실패일 때만 첨부할 수 있어요. 별도 작업 트리에서는 선택·계획·실패·검증 기록과 검증에 사용한 파일도 확인하세요.

각 브랜치의 `receipt`를 보관하세요. 기록은 `.llmnav/local/merges/` 아래에 있어요. 별도 작업 트리를 사용하면 분기 전 `base/<ID>.json`을 양쪽에, 각 `branch/<ID>.json`과 공통 기준을 병합한 작업 트리에 준비하세요. Git이 로컬 기록을 자동으로 동기화하지 않아요. 공유 전에는 내용과 권한을 검토하세요.

## 3. 병합 결과 검토

병합 후 인덱스를 갱신하고 병합 결과에 남은 왼쪽 구현, 오른쪽 구현 또는 공통 기준 카드 중 하나를 새로 선택하세요. 이 참조로 `merge.json`을 작성해요.

```json
{
  "left": "<첫 번째 브랜치 영수증>",
  "right": "<두 번째 브랜치 영수증>",
  "ref": {"repo":"shop","id":"orders.round","view":"<병합 후 뷰>"}
}
```

```sh
llmnav merge-review --file merge.json
```

`status`가 `undetermined`이면 공통 기록이 없거나 양쪽 기록이 같거나 결과와 연결할 수 없는 경우예요. 이때는 결정을 저장할 수 없어요. 오래된 뷰를 제출하면 참조 오류가 발생해요. `review`이면 양쪽의 `state`와 `changed`를 보고 병합 후 남아 있는 구현과 변경된 부분을 확인하세요.

계획을 연결했다면 `left.reuse`와 `right.reuse`의 `decision`, `reason`을 나란히 확인하세요. `current`는 병합 후에도 남은 후보의 현재 정보예요. `current.graph.evidence`에서 호출 근거가 부족한 이유를 확인할 수 있어요. 계획이 사라지거나 손상되면 `status`가 `unknown`이 돼요. 다른 계획으로 대체하지 않아요.

`reuse.failure.status`가 `warning`이면 같은 뷰에서 실패 근거가 유효해요. `historical`은 검증 파일은 일치해도 병합으로 뷰가 달라진 경우예요. 파일이나 환경이 달라지면 `stale`, 근거를 확인할 수 없으면 `unknown`이에요. 실패는 호출자가 보고한 결과예요. 계획의 이유는 신뢰할 수 없는 텍스트로 취급하고, 어느 쪽을 유지할지는 담당자가 결정하세요.

| `findings` 항목 | 확인한 차이 |
| --- | --- |
| `plan-conflict` | 같은 구현 또는 중복 후보의 계획에서 재사용·확장·신규 결정, 재사용할 모듈 또는 같은 모듈의 허용·금지 판단이 달라요. |
| `possible-duplicate` | 공통 기준에 없던 다른 ID 두 개가 병합 후에도 남아 있고, 분기 기록과 병합 결과에서 모두 책임이 겹쳐요. |
| `divergent-implementation` | 같은 구현 ID의 경로나 카드 해시가 달라요. |
| `different-provider` | 각 세션이 서로 다른 공용 모듈을 선택했어요. |
| `divergent-provider` | 공용 모듈 ID는 같지만 경로나 카드 해시가 달라요. |
| `exception-conflict` | 한쪽만 예외에 의존하거나 승인 영수증 또는 관계가 달라요. 현재 승인 여부는 별도 검토가 필요해요. |

양쪽 카드에 `owns`가 있으면 공통 항목을 찾고, 한쪽이라도 비어 있으면 `role`이 일치하는지 확인해요. 유니코드와 대소문자, 공백을 정규화해 비교해요. 같은 뜻을 다르게 표현하면 놓칠 수 있고, 같은 책임을 의도적으로 분리한 경우도 후보가 될 수 있어요. 이 검토는 입력한 두 선택을 대상으로 해요. 모든 소스의 의미상 중복을 검사하지 않아요.

## 4. 사람이 검토한 결과 저장

`merge.json`에 `decision`과 `reason`을 추가해 `resolution.json`으로 저장하세요. `select`는 현재 `ref`를 선택해요. `keep-independent`는 두 구현이 모두 존재할 때 독립적으로 유지하겠다는 결정이에요.

```json
{
  "left": "<첫 번째 브랜치 영수증>",
  "right": "<두 번째 브랜치 영수증>",
  "ref": {"repo":"shop","id":"orders.round","view":"<병합 후 뷰>"},
  "decision": "keep-independent",
  "reason": "국가별 세법에 따라 반올림 규칙을 독립적으로 관리한다."
}
```

```sh
llmnav merge-resolve --file resolution.json
```

최종 기록의 `parents`는 양쪽 브랜치 영수증을 가리켜요. 승인 이전이나 원본 수정은 일어나지 않아요. MCP의 `llmnav_merge`는 `merge.json`과 같은 입력을 받아 조회만 해요. 1.5로 돌아갈 때는 병합 검토를 중단하고 공통 기준, 양쪽 기록과 최종 결정을 함께 보관하세요.

## 평가

`node benchmarks/merge-evaluation.js reviews.json`은 Git 줄 충돌이 없었던 사례의 정밀도와 재현율을 계산해요. 예시 형식은 다음과 같아요.

```json
[
  {"caseId":"round-1","cleanMerge":true,"duplicate":true,"flagged":true,"autoConsolidated":false},
  {"caseId":"round-2","cleanMerge":true,"duplicate":false,"flagged":false,"autoConsolidated":false}
]
```

`duplicate`는 사람의 독립 검토 결과, `flagged`는 중복 후보 경고 여부, `autoConsolidated`는 자동 삭제 또는 통합 여부예요. 미확정 사례도 `flagged: false`로 포함하세요. 중복과 독립 사례가 모두 있어야 하고 정밀도와 재현율이 각각 90% 이상이며 독립 구현의 자동 삭제·통합이 0건이어야 `meetsPointTargets`가 참이에요. 이 예시는 형식 설명용이며 실제 효과를 판단하려면 대표 표본과 신뢰구간을 확인해야 해요.
