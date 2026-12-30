# 여러 저장소의 조합을 함께 검증하기

주문 서비스가 외부 수수료 라이브러리를 호출한다면 서비스와 라이브러리의 어떤 구현을 함께 테스트했는지 기록하세요. 한쪽만 바뀌거나 접근할 수 없는 경우에는 이전 연동 결과를 보류해요. 기존 `repo/id` 관계는 탐색 후보로 남아요.

## 호스트에서 허용한 저장소 지정

소비자 하나와 제공자 1~7개를 선택할 수 있어요. 호스트가 관리하는 파일에 저장소별 이름, 고유 식별자, 절대 경로를 적으세요. 다음은 `/opt/llmnav/roots.json` 예시예요.

```json
[
  {"repo":"shop","identity":"team/shop","root":"/work/shop"},
  {"repo":"fees","identity":"team/fees","root":"/work/fees"}
]
```

`repo`는 각 프로젝트의 `repositoryId`와 일치해야 해요. 식별자나 저장소 이름이 중복되면 사용할 수 없어요. 실제 경로와 식별자를 함께 해시해서 같은 이름의 다른 복사본과 구분해요. 경로를 옮겼다면 다시 검증하세요. 이 파일은 호스트가 직접 지정하고 관리하세요. 모델 입력이나 검토하지 않은 프로젝트 설정에서 경로를 가져오지 마세요.

## 테스트 전 입력 고정

각 저장소에서 필요한 컴파일러 분석과 `llmnav generate`를 실행하세요. 그 저장소에서 직접 `llmnav resolve <id> --json`을 실행해 로컬 참조를 얻어요. 다른 프로젝트의 그래프에서 찾은 이름만으로는 검증할 수 없어요.

소비자 저장소에 `members.json`을 작성하세요. 아래 파일명은 예시예요.

```json
{
  "completeInputs": true,
  "members": [
    {
      "role":"consumer",
      "ref":{"repo":"shop","id":"orders.total","view":"<주문 저장소 뷰>"},
      "files":["tests/fees.test.js","package-lock.json"]
    },
    {
      "role":"provider",
      "ref":{"repo":"fees","id":"fees.calculate","view":"<수수료 저장소 뷰>"},
      "files":["package.json","config/rates.json"]
    }
  ]
}
```

각 저장소에서 하나의 카드를 선택해요. 해당 소스 파일은 자동 포함돼요. 설정, 의존성, 테스트 등 추가로 필요한 파일은 각 저장소의 상대 경로로 선언하세요. 선택한 파일까지 포함해 저장소별 최대 128개예요. 입력 범위를 모두 확인한 경우에만 `completeInputs`를 참으로 지정하세요.

이후 명령은 소비자 저장소에서 실행하세요.

```sh
llmnav combination-snapshot --repositories /opt/llmnav/roots.json \
  --file members.json --output .llmnav/local/joint-snapshot.json
node --test tests/fees.test.js > .llmnav/local/fees.log 2>&1
```

첫 명령이 출력한 `combination`을 보관하세요. 저장소를 이름순으로 정렬하고 각 참조, 계약과 소스 해시를 묶어 입력 ID를 만들어요. 연동 테스트가 실제로 지정한 라이브러리 경로를 사용하게 설정하는 일은 테스트 실행기가 담당해요.

## 결과 기록과 재확인

[검증 기록 절차](local-evidence.md)에 따라 실행기가 `joint-snapshot.json`의 객체 전체와 명령 인자, 실제 종료 결과, 로그 경로를 담은 `manifest.json`을 작성해요. 스냅숏의 `context.combination`을 유지하세요.

```sh
llmnav record-verification --file .llmnav/local/manifest.json --json
llmnav combination-record --repositories /opt/llmnav/roots.json \
  --combination <입력-ID> --verification <검증-id>
llmnav combination-review <결과-receipt> --repositories /opt/llmnav/roots.json
```

입력과 로그가 유효하고 테스트가 통과했을 때만 조합 결과를 기록할 수 있어요. 실패 결과도 원본 검증 기록에서 조회할 수 있어요.

- `matches`와 `applicable: true`가 나오면 `members`의 모든 참조와 역할이 사용하려는 조합과 일치하는지 확인하세요.
- `unknown`이면 조합 전체의 적용을 보류하세요. 일부만 일치해도 개별 제공자를 승인하지 않아요. 호스트 연결, 인덱스, 미커밋 파일, 검증 로그, 실행 환경을 확인하세요. 전체가 원래 상태로 복구되면 다시 일치할 수 있어요.
- 조회 명령은 미확인 결과에도 정상 종료할 수 있어요. 호출 오류 역시 승인 근거가 될 수 없어요.

두 차례 읽어 현재 근거를 비교해요. 제공자 저장소에 잠금 파일을 만들거나 미완료 트랜잭션을 복구하지 않아요. 생성 작업이 진행 중이면 완료 후 다시 확인하세요. 저장소 전체를 원자적으로 고정하지 않으므로 최종 적용 직전에 재확인하세요. `caller-reported`는 실행기가 결과를 보고했다는 뜻이에요. 실제 로딩 경로, 선언하지 않은 외부 요인이나 테스트 도중 바뀌었다가 원복된 파일까지 입증하지는 않아요.

## 연동과 롤백

ESM에서는 `captureCombination`, `recordCombination`, `reviewCombination`에 호스트 옵션 `{repositories}`를 전달하세요. MCP는 `llmnav mcp --repositories /opt/llmnav/roots.json`으로 시작하고 `llmnav_combination`에 `{receipt}`만 보내세요. 호스트 목록을 바꾸면 MCP를 재시작하세요.

조합 기록은 소비자 저장소의 `.llmnav/local/combinations/`에 있어요. 1.6으로 내리거나 연결을 끄면 외부 조합 판정을 중단하고 각 저장소의 로컬 근거만 사용하세요. 복원을 위해 조합 기록, 원본 검증 영수증과 로그를 함께 보관하세요.

## 평가

`node benchmarks/combination-evaluation.js reviews.json`으로 사례별 결과를 집계할 수 있어요. 예시는 입력 형식만 보여 줘요.

```json
[
  {"caseId":"fees-1","scenario":"provider","applicable":false},
  {"caseId":"fees-2","scenario":"restored","applicable":true}
]
```

`consumer`, `provider`, `offline`, `collision`, `partialRollback`은 각각 소비자만 변경, 제공자만 변경, 접근 불가, 이름 충돌, 일부만 복구한 사례예요. 이때 적용으로 판정하면 `falseMatches`에 집계해요. `restored`는 전체를 검증 당시 상태로 복구한 사례예요. 여섯 유형을 모두 포함하고 허위 일치와 복원 누락이 모두 0건이어야 `meetsSafetyTarget`이 참이에요.
