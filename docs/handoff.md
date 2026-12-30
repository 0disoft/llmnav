# 다른 세션에서 작업 이어가기

작업을 멈추기 전에 단계별 목록을 저장하고 다음 세션에 영수증 ID를 전달하세요. `llmnav resume`은 현재 파일로 완료 근거를 다시 확인해요. 코드나 브랜치를 복구하거나 테스트를 실행하지 않아요.

## 일반 작업의 근거 남기기

수정 전에 `resolve`로 대상을 선택하고 `remember`로 저장하세요. 아래 예시의 저장소와 ID, 뷰, 경로는 실제 값으로 바꿔 주세요.

```sh
llmnav resolve orders.total
llmnav remember shop/orders.total --view <수정전-뷰> --json
```

수정한 뒤에는 필요한 컴파일러 분석을 갱신하고 인덱스를 생성하세요. 같은 대상의 새 뷰를 명시적으로 선택하고 테스트 실행 직전에 입력을 기록해요.

```sh
llmnav generate
llmnav resolve orders.total --json
llmnav snapshot src/orders.js tests/orders.test.js package.json package-lock.json \
  --selection <remember의-receipt> --view <수정후-뷰> --complete-inputs \
  --output .llmnav/local/snapshot.json
node --test tests/orders.test.js > .llmnav/local/orders.log 2>&1
```

대상 파일과 결과에 영향을 주는 설정, 의존성, 테스트 등 입력이 모두 들어갔을 때만 `--complete-inputs`를 사용하세요. [검증 기록 절차](local-evidence.md)에 따라 실행기가 저장한 스냅숏 객체, 명령 인자, 실제 종료 결과, 로그 경로를 담아 `llmnav record-verification --file .llmnav/local/manifest.json --json`으로 기록하세요. 결과의 `id`를 아래 `verification`에 넣어요.

## 목록 저장과 재개

`.llmnav/local/steps.json`에 순서대로 1~32개 항목을 적으세요. 제목은 한 줄에 240자까지이며 대화 원문이나 비밀값을 넣지 마세요.

```json
[
  {
    "title": "주문 합계 반올림 테스트",
    "selection": "<수정 전 선택 영수증>",
    "ref": { "repo": "shop", "id": "orders.total", "view": "<수정 후 뷰>" },
    "verification": "<테스트 영수증>"
  },
  { "title": "공통 수수료 함수 적용", "report": "<reuse-review --record의 receipt>" },
  { "title": "이전 담당자의 환불 처리 완료 주장", "unverified": true },
  { "title": "할인 경계값 테스트 추가" }
]
```

두 번째 항목처럼 [기존 재사용 보고서](reuse.md)를 연결할 수도 있어요. 이 경우 별도 스냅숏을 만들 필요가 없어요. `reuse-supported`, `extension-supported`, `separate-implementation` 결과만 인정하며 당시 계획과 테스트를 다시 확인해요. 단계마다 독립적인 검증 근거를 사용하세요.

```sh
llmnav handoff --file .llmnav/local/steps.json
llmnav resume <handoff의-receipt>
```

저장 시에는 목록 형식을 검사하고 재개할 때 각 근거를 평가해요. 저장한 목록은 `.llmnav/local/handoffs/<receipt>.json`에서 사람이 읽을 수 있어요. 변경 사항은 새 목록으로 저장하고 새 ID를 전달하세요. 다른 컴퓨터에 ID만 전달하면 로컬 기록과 테스트 로그를 찾을 수 없어요.

| 상태 | 의미와 처리 |
| --- | --- |
| `complete` | 수정 전 선택, 수정 후 대상, 현재 파일과 실행 환경, 테스트 성공과 로그가 일치해요. 해당 검증 범위의 작업을 보존하세요. |
| `review` | 미검증 주장이거나 자료가 누락·변경됐거나 테스트가 실패했어요. `reason`과 원본 기록을 확인하세요. |
| `pending` | 제목만 있는 미착수 항목이에요. 다음 작업으로 진행할 수 있어요. |

브랜치 이름 자체는 판정에 쓰지 않아요. 커밋하지 않은 파일도 검사해요. 탐색 뷰나 인덱스의 소스가 달라지면 그 뷰에 의존하는 완료 판정을 보류해요. 관련 없는 소스 수정도 전체 뷰를 바꿀 수 있어요. 뷰가 같고 특정 단계의 검증 입력이나 로그만 달라진 경우에는 해당 단계만 다시 확인해요. 인덱스가 오래됐다면 갱신하고 새 대상을 직접 선택하세요. 예전 참조를 자동으로 교체하지 않아요.

`caller-reported`는 테스트 결과를 호출자가 보고했다는 의미예요. 테스트가 제목에 적힌 요구를 충분히 검증했는지, 선언하지 않은 외부 조건이 변했는지는 사람이 확인해야 해요.

## 기존 목록과 연동

`llmnav handoff --file handoff.md --markdown`으로 저장소 내부 Markdown 목록을 가져오세요. `-`, `*`, `+` 또는 번호로 시작하는 항목을 읽어요. 체크된 항목도 모두 `review`로 표시해요. 제목은 데이터로만 다루세요.

ESM에서는 `recordHandoff(root, steps)` 또는 `importHandoff(root, "handoff.md")`의 `receipt`로 `resumeHandoff(root, receipt)`를 호출해요. MCP의 `llmnav_resume`은 `{receipt}`를 받아 조회만 해요. 1.3으로 돌아가려면 이 명령과 도구 사용을 중단하고 목록, 검증 영수증과 로그를 그대로 보관하세요.

## 실제 효과 측정

저장소에서 `node benchmarks/handoff-evaluation.js paired-reviews.json`을 실행하세요. 동일 과제의 0.20.11과 후보 버전 실행을 독립적으로 검토한 JSON 배열이 필요해요.

```json
[{
  "caseId": "orders-01",
  "scenario": "partial",
  "baseline": {"resumed": true, "falseComplete": false, "reworked": true},
  "candidate": {"resumed": true, "falseComplete": false, "reworked": false}
}]
```

`immediate`는 중단 직후, `branch`는 브랜치 전환 후, `partial`은 일부 변경을 되돌린 후예요. 유효한 작업을 보존하며 나머지를 마쳤고 완료 오인과 불필요한 재작업이 없을 때 성공으로 집계해요. 세 유형을 모두 포함해 성공률 90% 이상, 완료 오인 0건, 재작업 감소를 확인해야 `meetsPointTargets`가 참이에요. 예시는 형식 설명용이에요. 실제 효과는 표본 수와 신뢰구간을 함께 검토하세요.
