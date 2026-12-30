# 이전 실패를 다시 확인하기

예를 들어 주문 금액에 고정 수수료를 더했다가 달러 결제 테스트가 실패했다면, 같은 접근법을 다시 시도하기 전에 당시의 코드와 검증 결과가 지금도 유효한지 확인할 수 있어요.

## 실패를 기록할 때

[재사용 계획과 검증 기록](reuse.md)을 먼저 준비하세요. 수정 전에 계획을 만들고 수정 후에는 대상의 새 참조를 선택해요. 검증에는 해당 계획 ID, 전체 입력 선언, 기존 모듈과 수정 대상의 파일, 실제 테스트 로그가 필요해요. 원인을 검토한 사람이 동작 오류는 `functional`, 실행 환경 문제는 `environment`로 분류해요. 원인이 불분명하면 원본 검증 기록만 유지하세요.

```sh
llmnav failure-record shop/orders.total --view <수정후-뷰> \
  --reuse-plan <계획-ID> --verification <실패한-검증-ID> \
  --approach flat-fee --conditions usd.round-half-up.node24 --kind functional
```

`approach`에는 시도한 방법을, `conditions`에는 입력 사례와 설정 등 재현에 필요한 전제를 식별하는 키를 넣으세요. 두 키 모두 영문자나 숫자로 시작하고 이후에는 영문자, 숫자, `_ . : + -`를 사용할 수 있어요. 최대 128자이며 대소문자를 구분해요. 다른 세션에서도 같은 키를 쓸 수 있게 테스트 사례 이름 등을 사용하세요. 비밀값을 넣지 마세요.

기록에는 두 키를 저장소 및 대상 ID와 함께 해시한 값, 실패 분류, 계획과 검증 기록 ID, 수정 전 선택과 수정 후 대상 참조가 남아요. 원래 결정과 이유는 계획에 있어요. `caller-reported`는 실행 결과와 분류를 호출자가 제공했다는 뜻이에요. 외부 서비스 상태 등 선언하지 않은 조건 변화는 감지할 수 없어요.

## 재시도 직전

현재 대상을 `llmnav resolve orders.total`로 명시적으로 선택하고 같은 키를 사용하세요. 실패 기록 ID가 없어도 로컬에서 일치하는 기록을 찾아요.

```sh
llmnav failure-review shop/orders.total --view <현재-뷰> \
  --approach flat-fee --conditions usd.round-half-up.node24
```

| 결과 | 다음 행동 |
| --- | --- |
| `warning` | `warnings`에서 당시 결정과 검증 ID를 확인하세요. 환경 오류라면 실행 환경을 먼저 점검하고 기능 오류라면 실패한 동작을 살펴보세요. |
| `no-match` | 이 대상과 두 키에 맞는 로컬 기록이 없어요. |
| `stale` | 탐색 뷰가 달라졌거나 파일, 실행 환경 또는 로그가 달라졌어요. 새 조건에서 다시 테스트하세요. |
| `unknown` | 근거가 없거나 손상됐거나 조회 한도를 넘었어요. 원본을 확인하세요. |

이전 뷰를 그대로 전달하면 참조 오류가 발생해요. 인덱스가 오래됐다면 분석과 생성을 다시 실행하고 새 참조를 선택하세요. 관련 없는 변경으로 뷰가 달라져도 이전 경고는 보류해요. 같은 뷰와 키 조합에서 최대 16개 기록을 검사해요. 경고는 참고용이며 항상 `retryAllowed: true`예요. 이후 테스트가 통과해도 과거 실패 기록을 자동 삭제하지 않아요.

ESM 예시에서 `ref`는 수정 후 대상이고 `plan`과 `verification`은 각각 계획과 검증 기록 ID예요.

```js
import { recordFailure, reviewFailure } from "llmnav";
const proposal = { ref, approach: "flat-fee", conditions: "usd.round-half-up.node24" };
await recordFailure(root, { ...proposal, plan, verification, kind: "functional" });
const result = await reviewFailure(root, proposal);
```

MCP에서는 `llmnav_failure`에 같은 `proposal`을 전달해 조회만 할 수 있어요. 1.2로 돌아갈 때는 실패 조회와 기록을 중단하세요. `.llmnav/local/reuse/failures/`는 따로 보관할 수 있어요. 원본 검증 기록과 재사용 계획은 그대로 유지돼요. 기존 검증 기록을 자동으로 경고로 전환하지 않아요.

## 효과 측정

저장소에서 `node benchmarks/failure-evaluation.js paired-reviews.json`을 실행하세요. 0.20.11과 후보 버전에 같은 과거 실패를 알려 준 뒤 독립적으로 검토한 결과를 입력해요.

```json
[
  {"caseId":"fee-1","scenario":"same","baseline":true,"candidate":false},
  {"caseId":"fee-2","scenario":"changed","baseline":false,"candidate":false}
]
```

`same`은 같은 전제에서 실패를 반복했으면, `changed`는 수정 후 가능한 재시도를 막았으면 `true`예요. 같은 전제의 과제만 반복률 분모에 넣고 수정 후 차단은 별도로 집계해요. 기준 반복 건수가 0이면 상대 감소율은 `null`이에요. `meetsPointTargets`는 25% 이상 상대 감소와 수정 후 차단 0건을 두 유형 모두 있는 표본에서 확인해요. 예시는 입력 형식만 보여 줘요. 실제 효과를 판단하려면 표본 규모와 신뢰구간도 따로 검토해야 해요.
