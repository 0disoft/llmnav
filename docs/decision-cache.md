# 반복 재검증 캐시

같은 프로세스에서 같은 [결정 색인](revalidation.md)을 반복 검증할 때 사용해요. 기본값은 1.8과 같은 전체 대조예요. 한 번 실행하고 끝나는 CLI에는 캐시를 만들 필요가 없어요.

## 호스트에서 켜기

```js
import { createDecisionCache, revalidateDecisions } from "llmnav";

const decisionCache = createDecisionCache({ capacity: 512, sampleEvery: 32 });
const cacheScope = { principal: "user-42", authority: "review-policy-v3", environment: "ci-7" };

async function review(root, receipt) {
  return revalidateDecisions(root, receipt, { decisionCache, cacheScope });
}
```

핸들은 호스트가 사용자별로 한 번 만들고 재사용해요. 세 식별자는 각각 1~256자이며 비밀값을 넣지 마세요. 권한 정책이나 실행 환경이 달라지면 해당 식별자를 바꾸세요. 호스트가 지정한 저장소 연결, 루트의 실제 경로, 실행 계정, 런타임, 패키지와 규칙 버전, 원본 색인 영수증도 구분해요.

단일 사용자 전용 stdio 서버는 `llmnav mcp --decision-cache`로 켜요. `llmnav_revalidate` 요청은 `{receipt}`를 받아요. [다음 행동](revalidation.md)도 보려면 서버 시작 시 `--explain-revalidation`을 추가하세요. 한 프로세스를 서로 다른 사용자나 권한으로 공유하지 마세요. 여러 사용자를 지원하는 호스트는 위 API로 범위를 분리하세요.

## 결과와 복구

- 호출 전후에 근거의 현재 내용을 확인해요. 결정별로 연결된 모든 입력이 일치할 때 확정된 결과만 재사용해요. 미확인 결과는 다시 계산해요. 기본 512건을 저장하고 오래 사용하지 않은 항목부터 지워요. 용량은 1~4096건이에요.
- `mode: "cached"`에서 `cache.reused`와 `cache.replayed`는 각각 재사용 건수와 새로 계산한 건수예요. `checks`에는 두 결과가 모두 들어가요. 새 승인을 발급하지 않아요. `evidence`는 최초 색인 기준으로 달라진 근거와 영향을 받는 원본 결정 ID를 연결해요. 파일이면 경로도 표시해요.
- 재사용이 있는 요청 32회마다 전체 결과를 별도로 계산해 상태와 다이제스트를 대조해요. 간격은 1~64회예요. `cache.sampled`와 `shadowCount`로 대조 여부와 건수를 확인해요. 매번 전체 대조하려면 `mode: "compare"`를 지정하세요.
- 불일치 시 전체 결과를 반환하고 해당 핸들의 메모리만 비운 뒤 사용을 중단해요. `reason`과 `missed`를 확인하세요. 수동으로는 `decisionCache.clear()`로 비우거나 `disable()`로 영구 중단할 수 있어요. 원인을 확인한 뒤 새 핸들을 만드세요. 서버는 옵션 없이 재시작하면 돼요.

## 합성 부하 측정

Linux x86_64, Ryzen 5 7430U, Node v24.24.0에서 파일 12개와 로그 1개를 공유하는 검증 기록 120개를 사용했어요. 입력은 고정했어요. 첫 호출은 새 핸들로 20회, 반복 호출은 100회 측정했어요. 프로세스 시작과 공통 색인 생성은 제외했어요.

| 방식 | 첫 호출 중앙값 | 첫 호출 p95 | 반복 중앙값 | 반복 p95 |
|---|---:|---:|---:|---:|
| 1.8 기본 전체 대조 | 254.6 ms | 315.8 ms | 286.3 ms | 554.5 ms |
| 1.9 캐시 | 232.9 ms | 291.9 ms | 44.0 ms | 91.6 ms |
| 1.8 선별 검사 | — | — | 137.8 ms | 271.8 ms |

1.8 기본 대비 반복 p95가 83.5% 줄었고 첫 호출 중앙값은 8.5% 줄었어요. 첫 호출 중앙값과 반복 100회 합산 기준 약 26.2초를 절약했어요. 12,000건 재사용 중 전체 대조 요청 3회가 포함됐고 기준 판정과 불일치는 없었어요. 선별 검사는 변경이 없어 모든 결정을 건너뛰었어요.

파일 해시 병렬 처리 효과도 포함돼요. 변경이 잦거나 원격 저장소가 많은 환경의 효과는 미확인이에요. 실제 환경에서 준비 비용까지 회수되는지 확인하고 사용하세요. 재현 시 신뢰하는 1.8 코드만 실행하세요.

```sh
baseline=$(mktemp -d)
git archive 2130a08 | tar -x -C "$baseline"
node benchmarks/decision-cache.js "$baseline"
```
