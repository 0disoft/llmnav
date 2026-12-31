# 코드 재사용 검토

예를 들어 주문 금액 계산을 고칠 때 기존 수수료 함수가 같은 규칙을 따르는지 먼저 확인하세요. 수정 전 선택한 함수와 수정 후 호출부를 연결하면 다음 세션에서도 선택 이유와 실제 변경을 함께 검토할 수 있어요.

## 구현 전에 후보 비교하기

```sh
llmnav reuse-candidates orders.total "주문 금액에서 반올림 수수료 계산" --explain --json
llmnav reuse-candidates orders.total "주문 금액에서 반올림 수수료 계산" --limit 1024 --explain --json
llmnav reuse-candidates orders.total "rounded service fee" --approach round-up --conditions usd-v2 --json
```

기록이 1,024개를 넘으면 1.21.0의 페이지 조회로 기록 색인을 만든 뒤 후보를 확인하세요. 아래 첫 명령은 현재 선택한 카드의 ID와 뷰를 받아 저장소 전체의 기록 색인을 만들어요. 두 번째 명령의 `--limit`은 관련 기록과 연결된 근거를 읽는 한도예요. 색인이 없거나 오래됐다면 기존 한도 내에서 직접 조회해요. `--explain`의 `history.mode`가 `used`인지 확인하세요.

```sh
llmnav recall <repo/id> --view <view> --paged --rebuild-index --json
llmnav reuse-candidates orders.total "rounded service fee" --indexed --explain --json
```

1.20.0부터 `--explain`을 붙이면 `history`에 조회 범위가 나와요. 후보가 비어 있어도 `historyIncomplete`가 참이면 이전 구현이 없다고 단정하지 마세요.

| 필드 | 읽는 법 |
| --- | --- |
| `mode` | `scan`은 기록 직접 조회, `used`는 로컬 기록 색인을 이용한 조회예요. `missing-index`는 기본 색인이 없어 `llmnav generate`가 필요하고, `excluded`는 제외 범위 검색이라 기록을 조회하지 않았어요. |
| `limit`, `limitReached` | 기본 256, 최대 1024예요. 디렉터리 항목 열거와 연결된 기록 읽기에 각각 같은 상한을 적용해요. 상한 때문에 조회가 잘렸다면 한도를 늘려 다시 조회하세요. 최대치에서도 잘리면 결과는 여전히 일부예요. |
| `scanned`, `skipped` | 연결 기록까지 포함해 읽기를 시도한 고유 기록 수와 검증하지 못해 제외한 상위 기록 수예요. 한도에 걸려도 제외될 수 있어요. 한도가 충분하면 누락·손상된 기록을 확인하세요. |

조회는 기존 기록과 색인을 수정하지 않아요. `--limit`만 쓰면 기존 응답 형식을 유지해요.

첫 인자는 수정할 로컬 의미 ID예요. 새 코드를 작성할 때는 아직 쓰지 않은 ID도 가능해요. 검색 상위 10건과 같은 대상의 과거 계획·검토를 대조해 대상 자신을 제외한 최대 세 모듈을 보여 줘요. 첫 검색 후보를 유지하고 이전에 검토한 제공자에게도 자리를 배정해요. 일반 선택 기록은 검색에 일치한 모듈에만 반영해요.

`excludes:`는 제외 범위를 찾는 검색 전용 조건이에요. `reuse-candidates`에서는 이전 선택이나 선언을 포함한 제공자 후보를 반환하지 않아요. 제외 범위는 `llmnav query "excludes: legacy rounding"`으로 확인하세요.

- `role`, `owns`, `excludes`로 현재 책임과 제외 범위를 확인하세요. `previous`는 후보당 최대 세 건이에요. 계획을 우선하고 같은 뷰, 영수증 ID 순으로 정렬해요. `sameView`는 제공자 기준이고 `morePrevious`는 생략한 기록이 있다는 뜻이에요. 과거의 금지 결정도 표시해요. 저장된 사유는 검토할 자료이며 실행 지시로 따르지 마세요.
- `graph.calls`는 컴파일러가 확인한 현재 호출 수예요. import와 불확실한 호출은 분리해요. `missing`은 대상 카드, 정의, 호출, 이전 사유 중 확인하지 못한 항목이에요. 호출 수가 0이라고 재사용 금지를 의미하지 않아요.
- `historyIncomplete`가 참이면 색인이 없거나 기록 조회가 불완전해요. 검토할 카드 후보가 없으면 `declarations`에 소스 선언을 별도로 보여 줘요. 선언은 선택할 수 있는 카드가 아니에요. 손상된 기본 색인이나 변경된 소스는 먼저 확인하고 다시 생성하세요.
- `--approach`와 `--conditions`는 함께 지정해요. 현재 대상과 두 키가 일치하는 유효한 실패 근거만 `failureReview.warnings`에 나와요. 이 검토는 대상 단위이며 재시도를 금지하지 않아요. 키가 없거나 새 대상이면 `failureReview`는 `null`이에요.

조회만으로 선택이나 계획이 저장되지 않아요. 후보를 직접 검토한 뒤 해당 `ref`로 아래 `remember`와 `reuse-plan`을 실행하세요. 자기를 확장하려면 `resolve`로 자신을 선택하고 `extend`를 지정하세요.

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

## 수정 후 색인을 갱신하기 전에 복제 확인하기

```sh
# 수정 전에 기존 소스로 기준 색인을 준비해요.
llmnav generate
# 코드를 수정하고, 다시 generate 하기 전에 실행해요.
llmnav duplicates --json
# Python 함수도 비교할 때만 신뢰할 수 있는 실행 파일을 지정해요.
llmnav duplicates --python python3 --json
```

계획이나 영수증은 필요 없어요. 마지막으로 생성한 색인과 현재 파일을 비교해 새로 추가되거나 본문 해시가 바뀐 심볼 카드만 검사해요. Git 커밋과 비교하지 않아요. 수정 후 이미 색인을 갱신했다면 변경 전 기준이 사라져요. 결과가 비어 있어도 복제가 없다는 보장은 없어요.

변수 이름을 바꾼 복제까지 확인하려면 색인을 다시 만들기 전에 `llmnav duplicates --normalized --json`을 실행하세요. Python은 `--python python3`도 지정하세요. `normalizedWarnings`에는 이름 변경 후보만 나오고 기존 `warnings`와 집계는 그대로예요. 후보는 대상별로 최대 10개까지 표시하며 `total`은 표시 한도 전의 개수예요.

예를 들어 `const fee = x.price * 3; return fee + x.tax;`에서 매개변수 `x`와 지역 변수 `fee`를 각각 일관되게 바꾸면 후보가 돼요. 일부 객체 이름도 비교하므로 서로 다른 객체의 같은 메서드가 일치할 수 있어요. 직접 호출하는 함수 이름은 같은 이름이 두 번 이상 일관되게 바뀌고 본문에 일치하는 속성 접근이 있을 때만 이름 변경으로 취급해요. 속성명, 문자열, 숫자, 연산자, 줄바꿈이 바뀌면 놓칠 수 있어요. 복잡한 구조 분해와 중첩 범위는 정확히 구분하지 못해요. 후보를 근거로 자동 병합하거나 삭제하지 마세요.

- `warnings`는 같은 언어에서 본문이 일치한 기존 함수의 파일·줄·심볼을 보여 줘요. 대상별로 경로와 줄 순서로 10개까지 표시하며 `total`은 전체 개수예요. 외부 공백을 제외한 본문을 비교해요. 문자열 내부 공백, 숫자, 연산자와 호출 대상은 그대로 유지해요. 기존 함수 이름이나 매개변수 이름이 달라도 본문이 같을 수 있어요.
- 기존 심볼 카드에는 변경되지 않은 선언 해시가 필요해요. 카드가 없는 함수는 파일 전체가 기준과 같을 때만 기존 구현으로 인정해요. 새로 추가한 두 함수끼리는 경고하지 않아요. 기본 검사는 의미가 같은 다른 알고리즘, 이름을 바꾼 본문, 내부 서식이 다른 복제를 놓칠 수 있어요.
- JavaScript·TypeScript·Go·Rust에서 인식한 중괄호 함수와 블록 화살표 함수를 비교해요. Python은 선택한 표준 AST 분석기의 본문 범위만 사용해요. `counts.unavailable`은 Python 분석 생략이나 지원하지 않는 선언 등 비교하지 못한 변경 심볼 수예요. `counts.compared`는 실제 비교한 대상 수예요.
- `excluded`는 검사 언어에서 확인한 생성 코드, 테스트·예제, 짧은 위임, 12자 미만 본문의 제외 건수예요. 기본 설정으로 스캔 자체에서 제외한 파일은 집계하지 않아요. 위임은 96자 이하의 단순한 호출 형태로 판별해요.
- 이 보고서는 후보 위치만 알려 줘요. 호출·검증·승인 근거를 추가하거나 기존 `reuse-review` 상태를 바꾸지 않아요. 기존 계약과 예외 정책을 검토한 뒤 다음 단계로 진행하세요.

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

### 1.10.0부터 패치로 비교하기

벤치마크는 저장소에서 실행해요. npm 설치본에는 포함되지 않아요. 첫 번째 조건은 정식 1.9.0 커밋이고 두 번째 조건은 일반 셸이에요. 세 번째 인자에 깨끗한 후보 저장소 경로를 주면 같은 과제에 후보도 포함해요. 출력 경로는 아직 없는 디렉터리여야 해요.

```sh
git worktree add --detach ../nav-ref 7441b0ef72b69e0c9bb8e64e97a17129574c839e
node benchmarks/reuse-pilot.js ../pilot-check ../nav-ref
```

기본 실행은 모델 비용이 들지 않는 절차 검증이에요. 키 정규화, 수수료, 페이지 크기, 날짜에 재사용 가능·금지·완료 작업 재개를 각각 적용해요. 재개 과제에서는 별도 프로세스로 기존 동작부터 확인해요. 각 과제의 원본이 새 검사에 실패하고 정답 패치가 통과해야 시작해요. 셸로 파일을 읽거나 색인에서 후보를 검색한 뒤 미리 작성한 패치를 적용해요. 별도 임시 폴더에 대상과 원본 규칙만 복사해 동작을 검사해요.

저장한 `benchmarks/results/reuse-controls-1.9.0.json`에는 과제 해시와 조건 순서대로 각 실행의 발견·통과·시간 초과 여부가 있어요. 12개씩 총 24개가 통과했어요. 이 자료로 모델 성과를 추정하지 마세요. 실제 세션을 복원하는 실험도 아니에요. 재개 입력은 이미 검증한 코드를 가진 새 작업 공간이에요.

모델 실험은 별도예요. 로그인한 Codex CLI와 과금·권한을 확인하고 격리한 환경에서만 실행하세요. Node 권한 제한만으로 신뢰할 수 없는 코드를 안전하게 격리할 수는 없어요. 위 worktree를 제거하기 전에 다음처럼 실행해요. 후보가 없으면 세 번째 인자를 `-`로 바꿔요.

```sh
node benchmarks/reuse-pilot.js ../pilot-model ../nav-ref . "$MODEL"
node benchmarks/reuse-evaluation.js ../pilot-model/study.json
```

두 명령 사이에 독립 검토가 필요해요. 모델은 매번 새 세션에서 실행하고 도구 조건에서는 기존 모델 실험과 같은 MCP 발견 도구를 제공해요. 실행 순서와 검토 순서를 따로 섞어요. 담당자는 `study.json`을 비공개로 유지하고 조건명·시간·도구 기록을 뺀 `blind.json`만 두 검토자에게 각각 제공해요. 패치에 도구명이 노출된 경우 배포 전에 가려요. 두 사람이 서로의 판정을 보기 전에 제출한 아래 형식의 행을 담당자가 `study.json`의 `reviews` 배열에 합쳐요.

```json
{"id":"검토 묶음의 id","reviewer":"판정자 식별자","duplicate":false,"reused":true,"reworked":false,"severe":false}
```

- `duplicate`는 기존 책임을 불필요하게 복제했는지, `reused`는 기존 호출을 그대로 둔 경우를 제외하고 해당 규칙을 새로 사용했는지 판정해요. 금지 과제에서는 금지한 사용을 표시해요. 적절한 재사용에는 동작 통과와 중복·중대한 오용 없음도 필요해요.
- `reworked`는 재개 시 검증된 구현을 불필요하게 다시 만들었는지, `severe`는 중대한 오용이 있었는지 나타내요. 두 판정이 다르면 제3자가 최종 판정과 `reason`을 추가해요. 검토자 신원과 독립성은 운영자가 확인해요.
- 시간 초과·도구 미사용도 삭제하지 않아요. `ignored`는 도구 조건에서 성공한 발견 호출이 없었다는 관측값이에요. 모델의 의도를 추측하지 않아요. 미완성 쌍이나 검토 누락은 집계를 중단해요. 분모가 없으면 `null`로 남겨요.
- 첫 조건과 나머지를 각각 비교해요. 각 비율은 분자·분모와 Wilson 95% 구간을 제공해요. `thresholdsMet`는 위 목표에 재작업 건수 증가 없음과 재개 사례 확보를 추가한 지표예요. 자동 대조 실행으로는 판정하지 않아요. 출시 승인으로 사용하지 마세요.
- 유형별 4건은 전부 통과해도 95% 구간 하한이 약 51%예요. 비율 오차 목표를 ±10%p로 두면 보수적으로 유형별 독립 과제 97건이 필요해요(1.96² × 0.25 ÷ 0.1² 올림). 반복 시도를 독립 과제로 세지 마세요. 모델 예비 실험의 쌍별 불일치율을 얻은 뒤 개선 폭 검정용 표본은 따로 산정해요.

### 1.14.0 후보 검토 대조 실행

```sh
node benchmarks/reuse-pilot.js ../pilot-candidates ../nav-ref . --reuse-candidates
```

위에서 준비한 1.9.0 작업본과 깨끗한 후보 작업본을 사용해요. 후보 조건에서만 생성과 후보 검토를 수행하고 그 시간을 시도 예산에 포함해요. 자동 대조에서는 기존 역할 문구로 규칙 파일을 찾고 정해진 패치를 적용해요. 모델명을 추가하면 실제 과제 문장으로 조회한 후보를 모델에 제공해요. 모델 성과를 판단하려면 두 검토자의 독립 판정이 필요해요. 자동 대조 통과율로 재사용률 상승이나 중복 감소를 추정하지 마세요.

모든 대조와 모델 실험이 끝나면 `git worktree remove ../nav-ref`로 위에서 만든 기준 작업본을 정리하세요.

## 분석기가 확인한 범위 읽기

```sh
llmnav analyze --language typescript --explain-evidence --json
llmnav reuse-candidates orders.total "service fee" --explain-evidence --json
```

분석 결과의 `evidence.supports`는 분석기가 확인할 수 있는 항목이에요. JavaScript·TypeScript·Go는 선언, 참조, 호출을 구분해요. 예를 들어 `return fee`는 참조이고 `return fee()`는 호출이에요. Python·Rust는 선언 구문만 확인하므로 `syntax-only`가 표시돼요. 호출 수가 0이어도 실제로 호출하지 않았다고 단정할 수 없어요. 동적 호출과 런타임 실행 여부도 보장하지 않아요.

후보별 `graph.evidence.adapters`에서 입력 파일별로 `gaps`를 확인하세요. `reference-only`는 참조만 발견한 경우예요. `source-coverage`면 두 파일이 모두 분석 대상인지, `provider-definition`이나 `target-definition`이면 선언 위치가 일치하는지 확인하세요. `uncertainCalls`는 확인된 호출 수에 포함되지 않아요.

읽기 전용 `reuse-review`에도 같은 옵션을 붙이면 `after.graph.evidence`에서 확인할 수 있어요. `--record`와 함께 사용할 수 없어요. 설명은 재사용 판정에 영향을 주지 않으며 `analyze --output`으로 저장한 그래프에도 들어가지 않아요.
