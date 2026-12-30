# 코드 재사용 검토

예를 들어 주문 금액 계산을 고칠 때 기존 수수료 함수가 같은 규칙을 따르는지 먼저 확인하세요. 수정 전 선택한 함수와 수정 후 호출부를 연결하면 다음 세션에서도 선택 이유와 실제 변경을 함께 검토할 수 있어요.

## 수정 전에 계획 저장하기

[컴파일러 분석 설정](precise-analysis.md)에 따라 `graph.indexFiles`에 `.llmnav/imports/code.json`을 등록하세요. 아래는 자바스크립트 프로젝트 예시예요. 각 명령의 ID와 뷰는 실제 결과로 바꿔 주세요.

```sh
llmnav analyze --language javascript --output .llmnav/imports/code.json
llmnav generate
llmnav resolve billing.fee
llmnav remember shop/billing.fee --view <수정전-뷰> --json
llmnav reuse-plan orders.total --selection <remember의-receipt> \
  --decision reuse --eligibility eligible --reason "주문과 정산의 반올림 규칙이 같다"
```

계획에는 대상의 로컬 ID를 적어요. 결정은 `reuse`(그대로 호출), `extend`(기존 구현 확장), `new`(별도 구현) 중 하나예요. 사람이 계약을 검토해 사용 가능하면 `eligible`, 금지하면 `forbidden`을 지정하세요. 기본값 `unknown`은 자동으로 재사용 성공 판정을 받지 않아요. 계획의 `receipt`를 보관하세요.

## 수정 후 동작 확인하기

분석과 생성을 다시 실행하고 대상을 새로 선택하세요. 테스트 직전에 전체 입력을 기록하세요. 제공 함수와 호출부, 테스트, 설정, 의존성 등 결과에 영향을 주는 파일을 모두 포함했을 때만 `--complete-inputs`를 사용하세요.

```sh
llmnav analyze --language javascript --output .llmnav/imports/code.json
llmnav generate
llmnav resolve orders.total
llmnav snapshot src/fee.js src/orders.js tests/orders.test.js package.json package-lock.json \
  --reuse-plan <계획-ID> --complete-inputs --output .llmnav/local/snapshot.json
node --test tests/orders.test.js > .llmnav/local/orders.log 2>&1
```

[검증 기록](local-evidence.md)에 따라 실행기가 `manifest.json`에 `snapshot`(저장한 JSON 객체), `command`(실행 인자 배열), `outcome`(실제 종료 결과에 따른 `passed` 또는 `failed`), `evidence`(로그 경로 배열)를 넣어요. LLMNav는 실행기가 보고한 결과와 입력의 유효성을 확인해요. 테스트가 필요한 동작을 검증했는지는 사람이 확인해야 해요.

```sh
llmnav record-verification --file .llmnav/local/manifest.json --json
llmnav reuse-review shop/orders.total --view <수정후-뷰> \
  --reuse-plan <계획-ID> --verification <검증-id> --record
```

ESM에서는 `planReuse`가 반환한 `receipt`를 `captureVerificationSnapshot`의 옵션 `{ completeInputs: true, context: { reusePlan: receipt } }`에 넣어요. `recordVerification` 결과를 받아 `reviewReuse(root, { plan: receipt, ref, verification: result.id })`로 조회하거나 `recordReuse`로 저장하세요. MCP의 `llmnav_reuse`는 조회만 지원해요.

## 결과 해석하기

| 상태 | 확인한 내용 |
| --- | --- |
| `reuse-supported` | 기존 구현과 계약이 유지되고, 변경한 대상에서 이전에 없던 호출을 확인했으며 연결된 테스트가 통과했어요. |
| `extension-supported` | 계약을 유지하며 제공 함수를 수정했고 테스트가 통과했어요. 다른 대상을 지정했다면 새 호출도 확인해야 해요. |
| `separate-implementation` | 재사용 금지 대상과 분리하기로 했고, 변경 후 분석에서 해당 호출과 참조가 없으며 테스트가 통과했어요. |
| `forbidden-call`, `possible-duplicate` | 금지한 호출이 있거나 변경한 본문이 선택한 구현과 일치해요. 검토가 필요해요. |
| `needs-review`, `provider-unavailable`, `test-failed`, `no-change` | 근거 부족, 기존 함수 확인 불가, 테스트 실패, 변경 없음 중 하나예요. `test`와 `signals`도 함께 확인하세요. |

호출 판정에는 JavaScript, TypeScript, Go의 컴파일러 분석을 사용해요. 이름이나 import만 일치하거나 수정 전 정의가 없는 새 호출부는 새 호출로 인정하지 않아요. 정적 호출은 실행 경로를 보장하지 않아요. 본문 비교는 추출 가능한 중괄호 본문의 일치 여부만 확인하므로 변수명이나 서식이 달라진 복제는 놓칠 수 있어요.

수정 전 계획이 없으면 `--reuse-plan`과 `--verification` 대신 `--selection <선택-ID>`로 조회하세요. 과거 관찰인 `historical`로만 남아요. 모든 결과는 참고용이며 경고가 있어도 조회에 성공하면 종료 코드는 0이에요. `--record`를 생략하면 보고서를 저장하지 않아요. 중단하려면 재사용 명령을 빼고 1.1의 선택 절차로 돌아가세요. `.llmnav/local/reuse/`의 계획과 보고서는 따로 보관할 수 있어요.

## 효과 측정하기

저장소에서 `node benchmarks/reuse-evaluation.js paired-reviews.json`을 실행하세요. 같은 과제를 0.20.11과 후보 버전으로 수행한 뒤 사람이 검토한 결과를 JSON 배열로 넣어요. 다음은 형식 예시예요.

```json
[{
  "caseId": "orders-01",
  "eligibility": "eligible",
  "baseline": {"duplicate": true, "reused": false, "passed": true, "severe": false},
  "candidate": {"duplicate": false, "reused": true, "passed": true, "severe": false}
}]
```

과제와 반복별로 고유한 ID를 쓰세요. 목표는 중복 구현 상대 감소 30% 이상, 적절한 재사용률 15%p 이상 상승, 금지된 재사용 건수 증가 없음, 후보의 심각한 오용 0건이에요. 허용과 금지 사례가 모두 있고 기준 버전에서 중복이 관찰돼야 측정할 수 있어요. 위 예시만으로는 목표 달성을 판정할 수 없어요.
