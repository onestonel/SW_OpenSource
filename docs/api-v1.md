# 같이정산 V1 API 명세서

화면(web)과 서버(server)가 **무엇을 보내고 무엇을 돌려받는지** 정한 문서입니다.
화면 담당은 이 문서대로 요청을 보내고, 서버 담당은 이 문서대로 답장을 돌려줍니다.
바꿀 일이 생기면 **코드보다 이 문서를 먼저 고치고**(PR), 서로 확인한 뒤 코드를 고칩니다.

- 기준: 노션 「V1 요구 명세 (11/4 확정)」

---

## 0. 공통 약속

| 항목 | 약속 |
| --- | --- |
| 주소 앞부분 | `http://localhost:8000/api/v1` (화면에서는 `VITE_API_BASE_URL`) |
| 데이터 형식 | 요청 · 답장 모두 JSON. 사진 올리기만 `multipart/form-data` |
| 이름 짓기 | `snake_case` (예: `payer_member_id`) |
| 금액 | 정수(원). 소수점 없음. 할인은 음수 |
| 날짜 · 시각 | ISO 8601, 한국 시간 (예: `2026-11-16T14:30:00+09:00`) |
| 로그인 | 없음. 정산방마다 추측하기 어려운 `room_token`이 주소에 들어가고, 이 주소를 아는 사람만 들어올 수 있음 |

### 오류 답장 형식

어떤 오류든 이 모양으로 돌려줍니다. 화면은 `code`로 경우를 나누고, `message`는 그대로 사용자에게 보여 줘도 됩니다.

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "결제자를 골라주세요.",
    "details": { "fields": { "payer_member_id": "필수" } }
  }
}
```

### 오류 코드

| HTTP | code | 언제 |
| --- | --- | --- |
| 404 | `NOT_FOUND` | 없는 정산방 · 영수증 · 구성원 (주소의 `room_token`이 틀린 경우 포함) |
| 409 | `RECEIPT_CONFIRMED` | 확정된 영수증을 고치거나 지우려 함 → 먼저 '확정 취소' |
| 409 | `RECEIPT_NOT_CONFIRMED` | 확인 중인 영수증을 '확정 취소'하려 함 |
| 409 | `MEMBER_IN_USE` | 결제자로 쓰인 구성원을 지우려 하거나, 지우면 아무도 체크하지 않은 품목이 생김 |
| 409 | `MEMBER_NAME_DUPLICATE` | 같은 이름의 구성원을 추가하려 함 |
| 409 | `MEMBERS_TOO_FEW` | 지우면 구성원이 2명 미만이 됨 |
| 409 | `STORE_NAME_DUPLICATE` | 같은 정산방에 같은 가게 이름의 영수증이 이미 있음 (앞뒤 공백을 뗀 이름으로 비교) |
| 409 | `RECEIPT_INCOMPLETE` | 총액이 없거나 품목(`ITEM`)이 없는 영수증을 확정하려 함 (`details.fields`에 빈 칸) |
| 413 | `FILE_TOO_LARGE` | 사진이 10MB를 넘음 |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | jpg · png가 아닌 파일 |
| 422 | `VALIDATION_ERROR` | 입력 검사 실패 (`details.fields`에 칸별 이유) |
| 422 | `IMAGE_UNREADABLE` | 사진 자동 인식: 올린 사진 파일을 열 수 없음 |
| 422 | `CHECK_EMPTY` | 아무도 체크하지 않은 품목이 있음 |
| 422 | `NO_CONFIRMED_RECEIPTS` | 확정된 영수증 없이 '다시 계산' |
| 500 | `INTERNAL_ERROR` | 그 밖의 서버 오류 |
| 503 | `OCR_UNAVAILABLE` | 사진 자동 인식: 서버에 고른 OCR 엔진이 설치되어 있지 않거나, `remote`인데 ocr 컨테이너가 꺼져 있거나 답이 없음 |

---

## 1. 상태 확인

| 주소 | 하는 일 | 답장 |
| --- | --- | --- |
| `GET /health` | 서버와 DB가 살아 있는지 | `200 {"status": "ok", "db": "ok"}` · DB가 꺼져 있으면 `503 {"status": "error", "db": "error"}` |

화면은 첫 화면에서 이 주소를 불러 "서버 연결됨"을 표시합니다 (Issue #7).

---

## 2. 정산방 · 구성원 (1단계)

| 주소 | 하는 일 |
| --- | --- |
| `POST /rooms` | 정산방 만들기 |
| `GET /rooms/{room_token}` | 정산방 정보 보기 |
| `PATCH /rooms/{room_token}` | 이름 · 원 단위 설정 바꾸기 |
| `POST /rooms/{room_token}/members` | 구성원 추가 |
| `DELETE /rooms/{room_token}/members/{member_id}` | 구성원 삭제 (아래 「구성원 삭제」 참고) |

### 정산방 만들기 `POST /rooms`

보내는 것:
```json
{
  "name": "제주 여행",
  "members": ["A", "B", "C", "D"],
  "rounding": "WON_1"
}
```

- `members`는 2명 이상이어야 하고, 빈 이름이나 같은 이름은 넣을 수 없습니다. 같은 이름이 있으면 `409 MEMBER_NAME_DUPLICATE`를 돌려줍니다. 입력한 순서가 그대로 구성원 순서가 됩니다.
- `rounding`: `WON_1`(1원 단위, 기본) 또는 `WON_10`(10원 올림). 빼면 `WON_1`

받는 것 `201`:
```json
{
  "room_token": "k3Jx9QpL2vTz8mWb",
  "name": "제주 여행",
  "rounding": "WON_1",
  "members": [
    { "id": 1, "name": "A", "order": 1 },
    { "id": 2, "name": "B", "order": 2 },
    { "id": 3, "name": "C", "order": 3 },
    { "id": 4, "name": "D", "order": 4 }
  ],
  "created_at": "2026-11-16T14:00:00+09:00"
}
```

- `room_token`은 길이가 정해져 있지 않습니다. 지금 서버는 22자로 만들고 있지만 바뀔 수 있어서, 화면에서는 길이를 정해 두고 쓰지 않도록 해 주세요.
- `order`는 구성원 순서이고, 정산방을 만들 때 입력한 순서대로 1, 2, 3…이 붙습니다. 남는 1원을 누가 낼지 정할 때와 목록을 보여 줄 때 이 순서를 씁니다.
- 구성원을 지워도 번호를 다시 매기지 않다 보니 1, 3, 4처럼 중간이 빌 수 있어서, 화면에서는 번호로 보여 주지 말고 순서를 맞추는 데만 써 주시면 됩니다.

화면은 `room_token`으로 정산방 주소(예: `http://localhost:3000/rooms/k3Jx9QpL2vTz8mWb`)를 만들어 "이 링크를 저장해 두세요"와 복사 버튼을 보여 줍니다.

### 정산방 정보 보기 `GET /rooms/{room_token}`

받는 것 `200`: 위와 같은 모양에 최신 정산 상태를 더합니다.
```json
{
  "room_token": "k3Jx9QpL2vTz8mWb",
  "name": "제주 여행",
  "rounding": "WON_1",
  "members": [ { "id": 1, "name": "A", "order": 1 } ],
  "latest_settlement": { "version": 3, "is_stale": false }
}
```
아직 한 번도 계산하지 않았으면 `"latest_settlement": null`.

### 이름 · 원 단위 바꾸기 `PATCH /rooms/{room_token}`

보내는 것: 바꿀 칸만 `{ "rounding": "WON_10" }` → 받는 것 `200`: 정산방 정보.
원 단위를 바꾸면 최신 정산은 '최신 아님'이 됩니다.

### 구성원 추가 `POST /rooms/{room_token}/members`

보내는 것 `{ "name": "E" }` → 받는 것 `201 { "id": 5, "name": "E", "order": 5 }`.
새 구성원은 이미 있는 품목 체크에는 들어가지 않습니다 (필요하면 체크 표에서 켬).
같은 이름의 구성원이 이미 있으면 `409 MEMBER_NAME_DUPLICATE`를 돌려줍니다.

### 구성원 삭제 `DELETE /rooms/{room_token}/members/{member_id}`

삭제가 되면 `204`를 돌려주고, 이 사람이 체크된 품목에서도 체크를 같이 지웁니다. 다만 아래 경우에는 지우지 않고 막습니다.
- 지우고 나면 구성원이 2명보다 적어지는 경우에는 `409 MEMBERS_TOO_FEW`를 돌려줍니다.
- 영수증 결제자로 들어가 있는 구성원이면 `409 MEMBER_IN_USE`를 돌려줍니다.
- 이 사람을 체크에서 빼면 아무도 체크하지 않은 품목이 생기는 경우에도 `409 MEMBER_IN_USE`를 돌려줍니다 (`details.item_ids`에 그 품목 id). 확인 중인 영수증의 품목도 봅니다.

---

## 3. 영수증 입력 · 확인 · 확정 (2 · 3단계)

| 주소 | 하는 일 |
| --- | --- |
| `GET /rooms/{room_token}/receipts` | 영수증 목록 |
| `POST /rooms/{room_token}/receipts` | 영수증 만들기 (상태: 확인 중) |
| `GET /rooms/{room_token}/receipts/{receipt_id}` | 영수증 하나 보기 |
| `PUT /rooms/{room_token}/receipts/{receipt_id}` | 영수증 통째로 고치기 (확인 중일 때만) |
| `DELETE /rooms/{room_token}/receipts/{receipt_id}` | 영수증 지우기 (확인 중일 때만) |
| `POST /rooms/{room_token}/receipts/{receipt_id}/confirm` | 확정 |
| `POST /rooms/{room_token}/receipts/{receipt_id}/unconfirm` | 확정 취소 (확인 중으로 되돌림) |
| `POST /rooms/{room_token}/receipts/{receipt_id}/photo` | 사진 올리기 (선택) |
| `GET /rooms/{room_token}/receipts/{receipt_id}/photo` | 사진 보기 |
| `POST /rooms/{room_token}/receipts/{receipt_id}/photo/ocr` | 사진 자동 인식 (V2 준비): 초안 받기 · `save=true`면 이 영수증에 덮어쓰기 |

### 영수증 상태

| status | 화면 표시 | 할 수 있는 것 |
| --- | --- | --- |
| `CHECKING` | 확인 중 | 고치기 · 지우기 · 확정 |
| `CONFIRMED` | 확정 | 확정 취소만. 정산 계산에 들어감 |

### 새 영수증 흐름 (11/26 설계 수정)

OCR은 입력을 돕는 초안으로만 쓰고, 가게 이름은 사용자가 직접 적습니다. 그래서 영수증은 가게 이름과 결제자만으로 먼저 만들고, 총액과 품목은 사진을 보며 채운 뒤 확정할 때 검사합니다.

1. 화면이 가게 이름과 결제자(정산방에서 고른 '나')만 보내서 영수증을 만듭니다. `POST …/receipts`
2. 사진을 올립니다. `POST …/receipts/{receipt_id}/photo`
3. 사진을 읽어 총액과 품목 초안을 채웁니다. 가게 이름은 바꾸지 않습니다. `POST …/receipts/{receipt_id}/photo/ocr?save=true`
4. 사용자가 사진을 보며 결제자, 총액, 품목을 고칩니다. `PUT …/receipts/{receipt_id}`
5. 확정합니다. 이때 총액과 품목이 있는지 검사합니다. `POST …/receipts/{receipt_id}/confirm`

사진 없이 직접 입력할 때는 2, 3을 건너뛰면 됩니다.

화면이 지킬 것:
- 사진 형식(jpg · png)과 크기(10MB 이하)는 1단계 전에 화면에서 먼저 확인합니다. 그래야 사진 때문에 실패해서 빈 영수증이 남는 일이 줄어듭니다.
- 1단계에서 받은 영수증 `id`를 기억해 둡니다. 2 · 3단계가 실패해서(사진 413 · 415, 사진 읽기 503 등) 사용자가 '다음'을 다시 누르면 1단계는 다시 부르지 않고 2 · 3단계만 부릅니다. 1단계를 다시 부르면 같은 가게 이름이라 `409 STORE_NAME_DUPLICATE`가 납니다. 그사이 가게 이름을 바꿨으면 `PUT`으로 고칩니다.
- 사진 읽기에 실패한 채 화면을 나가면 총액이 없는 영수증이 목록에 남습니다. 목록에서는 이런 영수증에 '총액 미입력'을 보여 줍니다.

### 영수증 목록 `GET /rooms/{room_token}/receipts`

프론트엔드가 이 주소를 부르면, 백엔드는 정산방에 있는 영수증을 전부 목록으로 보내 줍니다. 목록 안의 영수증 하나하나에는 영수증을 만들 때 돌려받는 것과 같은 내용이 들어 있어서, 가게 이름, 결제자, 상태, 총액, 품목들, 사진 주소를 그대로 볼 수 있습니다. 먼저 만든 영수증이 목록 앞쪽에 옵니다.

정산방에 영수증이 여러 개 있으면, 아직 확인 중인 영수증이든 확정한 영수증이든 상관없이 전부 목록에 나옵니다. 그래서 화면에서는 영수증마다 '확인 중'인지 '확정'인지 따로 보여 줘야 합니다.

### 영수증 만들기 `POST /rooms/{room_token}/receipts`

보내는 것 (가장 짧게, 새 흐름의 1단계):
```json
{
  "store_name": "1차 식당",
  "payer_member_id": 1
}
```

보내는 것 (총액과 품목까지 한 번에 넣을 때):
```json
{
  "store_name": "1차 식당",
  "payer_member_id": 1,
  "total_amount": 150000,
  "items": [
    { "name": "김치찌개", "amount": 10000, "kind": "ITEM" },
    { "name": "고기", "amount": 50000, "kind": "ITEM" },
    { "name": "술", "amount": 90000, "kind": "ITEM" }
  ]
}
```

- 할인은 `items`에 한 줄로 넣습니다: `{ "name": "할인", "amount": -5000, "kind": "DISCOUNT" }`
- `total_amount`는 보내지 않거나 `null`이어도 되고, `items`는 보내지 않거나 빈 목록이어도 됩니다
- 만들 때 서버 검사 (통과 못 하면 `422 VALIDATION_ERROR`)
  1. 가게 이름이 있고 50자 이하인가
  2. 결제자가 이 정산방 구성원인가
  3. 총액을 보냈다면 0보다 큰가
  4. 줄을 보냈다면 `ITEM` 금액은 0보다 크고, `DISCOUNT` 금액은 0보다 작으며, 모든 줄에 이름이 있는가
- 같은 정산방에 같은 가게 이름의 영수증이 있으면 `409 STORE_NAME_DUPLICATE`. 카페가 두 번이면 AI 총무가 어느 영수증인지 구분하지 못하기 때문입니다. `details.fields.store_name`이 같이 와서 화면은 가게 이름 칸에 바로 표시하고, "카페 2"처럼 다른 이름을 적게 안내합니다
- 이름은 앞뒤 공백을 뗀 값 그대로 비교합니다(대소문자와 가운데 띄어쓰기는 구분). DB 고유 제약은 걸지 않고 서버 코드에서만 검사합니다. 이 규칙 전에 만든 정산방에는 같은 이름이 이미 있을 수 있기 때문입니다
- 'ITEM 1개 이상'과 '총액 있음'은 만들 때가 아니라 **확정할 때** 검사합니다 (`409 RECEIPT_INCOMPLETE`)
- 품목 합 ≠ 총액이어도 **막지 않습니다**

받는 것 `201` (가장 짧게 만들었을 때):
```json
{
  "id": 2,
  "store_name": "1차 식당",
  "payer": { "id": 1, "name": "A" },
  "status": "CHECKING",
  "total_amount": null,
  "items": [],
  "check": { "items_sum": 0, "difference": null, "is_matched": false },
  "photo_url": null,
  "created_at": "2026-11-28T14:05:00+09:00"
}
```

- 총액이 없으면 `check.difference`는 `null`, `is_matched`는 `false`입니다

받는 것 `201` (총액과 품목까지 넣었을 때):
```json
{
  "id": 2,
  "store_name": "1차 식당",
  "payer": { "id": 1, "name": "A" },
  "status": "CHECKING",
  "total_amount": 150000,
  "items": [
    { "id": 21, "name": "김치찌개", "amount": 10000, "kind": "ITEM" },
    { "id": 22, "name": "고기", "amount": 50000, "kind": "ITEM" },
    { "id": 23, "name": "술", "amount": 90000, "kind": "ITEM" }
  ],
  "check": { "items_sum": 150000, "difference": 0, "is_matched": true },
  "photo_url": null,
  "created_at": "2026-11-16T14:05:00+09:00"
}
```

- `check.items_sum`: 할인 포함 모든 줄의 합 · `difference`: `total_amount − items_sum`
- 화면은 `is_matched`가 `false`면 "품목 합 ≠ 총액" 경고를 보여 주고, 확정은 그대로 할 수 있게 둡니다

### 영수증 고치기 `PUT /rooms/{room_token}/receipts/{receipt_id}`

보내는 것: 만들기와 같은 모양. 단, **이미 있는 줄은 `id`를 같이 보냅니다.**
- `id`가 있는 줄 → 고침 (체크 그대로 유지)
- `id`가 없는 줄 → 새 줄 (모든 구성원 체크로 시작)
- 보내지 않은 기존 줄 → 지움 (그 줄의 체크도 지움)
- 영수증을 고치다가 할인 줄을 품목으로 바꾸면, 그 줄은 새로 넣은 품목처럼 모든 구성원이 체크된 채로 시작합니다. 반대로 V1에서는 할인을 체크 표에서 고르지 않고 그 영수증에 참여한 사람끼리 똑같이 나누기 때문에, 품목을 할인으로 바꾸면 그 줄에 있던 체크는 지워집니다. 그래서 화면에서 줄 종류를 바꿀 때 체크를 따로 정리할 필요는 없을 거 같습니다.

만들기와 같은 검사를 하되, 같은 가게 이름 검사는 **가게 이름을 바꿀 때만** 합니다(이 영수증 자신은 빼고 비교). 이 규칙 전에 같은 이름으로 만든 영수증도 이름을 그대로 두면 총액 · 품목을 고칠 수 있게 하려는 것입니다. 총액과 품목은 이 단계에서도 비어 있어도 됩니다.

확정된 영수증이면 `409 RECEIPT_CONFIRMED`.
다른 영수증이나 다른 정산방에 있는 줄의 `id`를 보내면 `422 VALIDATION_ERROR`를 돌려줍니다.

### 확정 · 확정 취소

- `POST …/confirm` → 받는 것 `200`: 영수증 (`status: "CONFIRMED"`). 품목 합 ≠ 총액이어도 확정됨
- 총액이 없거나 `ITEM` 줄이 없으면 확정하지 않고 `409 RECEIPT_INCOMPLETE`를 돌려줍니다. `details.fields`에 빈 칸을 알려 줍니다. 예: `{ "total_amount": "총액을 입력해 주세요", "items": "품목을 1개 이상 넣어 주세요" }`
- 이때 `message`는 빈 칸에 맞춰 "총액을 입력해야 확정할 수 있습니다." / "품목을 1개 이상 넣어야 확정할 수 있습니다." / "총액과 품목을 입력해야 확정할 수 있습니다." 중 하나입니다
- 이미 확정된 영수증을 다시 확정하면 지금처럼 검사 없이 그대로 돌려줍니다
- `POST …/unconfirm` → 받는 것 `200`: 영수증 (`status: "CHECKING"`)
- 둘 다 최신 정산을 '최신 아님'으로 만듭니다

이미 확정된 영수증을 다시 확정하면, 백엔드는 오류를 내지 않고 그 영수증을 그대로 돌려줍니다. 그래서 화면에서 확정 버튼을 누르기 전에 이미 확정된 영수증인지 따로 확인할 필요는 없을 거 같습니다. 반대로 아직 확인 중인 영수증을 확정 취소하면 취소할 확정이 없어서, 백엔드는 `409 RECEIPT_NOT_CONFIRMED`를 돌려줍니다.

### 사진 `POST …/photo`

- 보내는 것: `multipart/form-data`, 칸 이름 `file`, jpg · png, 10MB 이하
- 받는 것 `200 { "photo_url": "/api/v1/rooms/{room_token}/receipts/2/photo" }`
- 서버는 사진을 `RECEIPT_STORAGE_PATH`(볼륨 `/data/receipts`)에 무작위 파일 이름으로 저장합니다
- 다시 올리면 이전 사진을 바꿉니다
- 사진은 영수증을 확정하기 전에 작성할 때 편하게 쓰려는 것이고, 부차적으로는 앞으로 OCR을 넣기 위해 사진 데이터 공간을 확보해 둔 것이기 때문에, 확정된 영수증에는 사진을 올릴 수 없습니다. 프론트엔드가 확정된 영수증에 사진을 보내면 백엔드는 `409 RECEIPT_CONFIRMED`를 돌려줍니다. 확정한 뒤에 사진을 바꾸고 싶으면 먼저 확정 취소를 하면 됩니다.

### 사진 자동 인식 `POST …/photo/ocr` (V2 준비)

영수증에 올린 사진을 읽어 가게 이름 · 합계 · 품목 초안을 돌려줍니다. 사진이 영수증에 붙는 구조라서, 영수증을 먼저 만들고(가게 이름 · 결제자만 있으면 됨) 사진을 올린 뒤에 부릅니다.

쿼리:

| 칸 | 값 | 뜻 |
| --- | --- | --- |
| `engine` | `stub` · `tesseract` · `easyocr` · `remote`(ocr 컨테이너의 PaddleOCR, `--profile ocr`로 켬). 비우면 서버 설정 `OCR_ENGINE` (기본 `stub`: 고정 초안) | 글자를 읽을 엔진 |
| `save` | `false`(기본) · `true` | `true`면 읽은 초안으로 이 영수증의 총액 · 품목을 바꿔 저장 (가게 이름은 그대로) |

받는 것 `200`:
```json
{
  "draft": {
    "store_name": "같이고기 경기대점",
    "total_amount": 93000,
    "items": [
      { "name": "삼겹살", "amount": 48000, "kind": "ITEM" },
      { "name": "제휴할인", "amount": -5000, "kind": "DISCOUNT" }
    ]
  },
  "check": { "items_sum": 93000, "difference": 0, "is_matched": true },
  "warnings": [],
  "lines": [{ "text": "삼겹살 16,000 3 48,000", "confidence": 1.0, "role": "item" }],
  "engine": "stub",
  "elapsed_ms": 2,
  "receipt": null
}
```

- `draft`: '영수증 만들기'에 보내는 칸과 같은 모양 (`payer_member_id`만 없음). 못 찾은 `store_name` · `total_amount`는 `null`이고, 품목이 0개일 수도 있습니다
- `check`: 영수증의 `check`와 같은 계산. 합계를 못 찾으면 `difference`는 `null`
- `warnings`: 사용자가 확인할 곳. 화면에 그대로 보여 주세요. `save=true`면 저장하면서 값을 고친 이유가 뒤에 붙습니다
- `lines`: 줄마다 어떻게 판단했는지 (디버그용)
- `receipt`: `save=true`로 저장했을 때 저장된 영수증 (영수증 만들기 답장과 같은 모양). 저장하지 않았으면 `null`

`save=true`일 때:
- 상태는 '확인 중' 그대로입니다. 자동으로 확정하지 않고, 사용자가 확인 화면에서 고친 뒤 확정합니다
- 가게 이름과 결제자는 그대로 두고 총액 · 품목을 바꿉니다. 가게 이름은 사용자가 적은 값을 씁니다(OCR은 가게 이름을 자주 틀리기 때문입니다). 품목은 통째로 바뀌어서, 사진을 다시 올려 다시 읽어도 품목이 겹쳐 쌓이지 않습니다
- 원래 품목과 그 체크는 지워지고, 새 품목은 영수증 만들기처럼 모든 구성원이 체크된 채로 시작합니다. 화면에서 "지금 입력한 품목이 사진에서 읽은 내용으로 바뀝니다" 확인을 받아 주세요
- 저장하기 전에 영수증 입력 규칙에 맞게 고칩니다 (고친 이유는 `warnings`에):

| OCR 초안 | 저장하는 값 |
| --- | --- |
| 품목 이름이 50자 넘음 | 앞 50자 |
| 품목 이름 없음 | `품목 N` (할인 줄은 `할인`) |
| 금액이 0원 · 1억 원 초과 · 읽을 수 없음 | 그 줄을 뺌 |
| 할인 줄인데 금액이 양수 | 음수로 |
| 합계 없음 · 0 이하 · 1억 원 초과 | 품목 합 (할인 포함) |
| 줄이 100개 넘음 | 앞 100개 |
| 합계 ≠ 품목 합 | 그대로 저장 (`check` · `warnings`로 알림) |

- 고친 뒤에도 품목이 하나도 없거나 총액을 정할 수 없으면 영수증을 바꾸지 않습니다. `receipt`는 `null`이고 `warnings` 끝에 "… 영수증은 그대로 두었습니다. 직접 입력해 주세요."가 붙습니다
- 경고는 영수증 테이블에 칸이 없어서 저장되지 않습니다. 이 답장의 `warnings`로만 받습니다. 경고가 없어도 틀릴 수 있으니 확인 화면에서 모든 칸을 고칠 수 있어야 합니다

오류:
- `404 NOT_FOUND`: 사진을 아직 올리지 않음
- `409 RECEIPT_CONFIRMED`: `save=true`인데 확정된 영수증 (읽는 사이에 확정된 경우 포함). `save` 없이 읽기만 하는 것은 됩니다
- `422 IMAGE_UNREADABLE` · `503 OCR_UNAVAILABLE`

실제 엔진은 장당 평균 15.5초(가장 느린 장 26.5초)라 로딩 표시가 필요합니다. 지금은 요청 안에서 기다렸다가 답하고, 작업 큐(Worker) 방식이 정해지면 이 절을 고칩니다.
`remote`는 ocr 컨테이너의 답을 최대 120초 기다리고, 넘으면 `503 OCR_UNAVAILABLE`을 돌려줍니다.

---

## 4. 분담 조건 — 체크 표 (4단계)

| 주소 | 하는 일 |
| --- | --- |
| `GET /rooms/{room_token}/checks` | 체크 표 받기 (확정된 영수증의 품목만) |
| `PUT /rooms/{room_token}/checks` | 체크 표 저장 |

### 체크 표 받기 `GET /rooms/{room_token}/checks`

받는 것 `200`:
```json
{
  "members": [
    { "id": 1, "name": "A" }, { "id": 2, "name": "B" },
    { "id": 3, "name": "C" }, { "id": 4, "name": "D" }
  ],
  "items": [
    { "item_id": 21, "receipt_id": 2, "store_name": "1차 식당", "name": "김치찌개", "amount": 10000, "member_ids": [1, 2, 3, 4] },
    { "item_id": 22, "receipt_id": 2, "store_name": "1차 식당", "name": "고기", "amount": 50000, "member_ids": [1, 2, 3, 4] },
    { "item_id": 23, "receipt_id": 2, "store_name": "1차 식당", "name": "술", "amount": 90000, "member_ids": [1, 2, 3, 4] }
  ]
}
```
- `ITEM` 줄만 나옵니다. 할인(`DISCOUNT`) 줄은 V1에서 체크하지 않고, 그 영수증 참여자끼리 똑같이 나눕니다

### 체크 표 저장 `PUT /rooms/{room_token}/checks`

보내는 것: 바뀐 품목만 보내도 됩니다.
```json
{ "items": [ { "item_id": 23, "member_ids": [1, 2, 3] } ] }
```
- 품목마다 1명 이상 (아니면 `422 CHECK_EMPTY`, `details.item_ids`에 빈 품목 id)
- 없는 `item_id`나 아직 확정하지 않은 영수증의 품목을 보내거나, 정산방에 없는 `member_id`를 보내면 `422 VALIDATION_ERROR`를 돌려줍니다. 하나라도 틀리면 아무것도 바꾸지 않습니다.
- 받는 것 `200`: 체크 표 전체 (위 「받기」와 같은 모양)
- 최신 정산을 '최신 아님'으로 만듭니다

### 말로 바꾸기 — 변경안 받기 `POST /rooms/{room_token}/checks/interpret` (V3 미리 연결)

"수아는 소주 안 마셨어" 같은 문장을 해석해서 **체크 표 변경안**을 돌려줍니다. **저장하지 않습니다.**
화면은 변경안을 보여 주고, 사용자가 반영하면 체크 표에 표시한 뒤 「저장」(`PUT /checks`)으로 저장합니다.

보내는 것:
```json
{ "text": "수아는 소주 안 마셨어" }
```
- `text`는 1~200자
- AI가 되물었을 때(`NEEDS_CLARIFICATION`) 답을 보낼 때는, 앞 답장의 `text`를 `previous`에 넣어 같이 보냅니다. 서버가 두 문장을 이어서 다시 해석합니다.
  예를 들어 "수아는 아침 안 먹었어"에 "어떤 메뉴인가요?"라고 되물으면 `{ "text": "해장국이랑 김밥", "previous": "수아는 아침 안 먹었어" }`를 보냅니다.

받는 것 `200`:
```json
{
  "status": "PARSED",
  "message": "체크 표를 이렇게 바꿀까요?",
  "changes": [
    { "item_id": 2, "receipt_id": 1, "store_name": "1차 고깃집", "name": "소주", "rule": "EXCLUDE",
      "evidence": "수아는 소주 안 마셨어", "before_member_ids": [1, 2, 3, 4], "after_member_ids": [1, 2, 3] }
  ],
  "provider": "llama",
  "elapsed_ms": 6300
}
```
- `status`
  - `PARSED`: `changes`에 변경안. 이미 그렇게 되어 있으면 `changes`가 비고 `message`가 그 내용을 알려 줍니다
  - `NEEDS_CLARIFICATION`: 사람 · 품목을 정할 수 없거나, 모델이 문장에 없는 사람 · 품목을 만들었을 때. `message`가 다시 묻는 질문입니다
  - `UNSUPPORTED`: 정산과 관계없는 문장, 또는 비율 · 수량으로 나누기 (V1 정산은 "체크한 사람끼리 똑같이"만 계산하므로)
- `rule`: `EXCLUDE` ~빼고 · `FULL` ~가 다 낼게 · `EQUAL` ~끼리만 · `PAID` ~는 이미 보냈어. `EXCLUDE`는 지금 체크된 사람에서 뺍니다
- `PAID`는 금액이 바뀝니다. AI는 누가 보냈는지만 알아듣고, 남은 금액은 서버가 계산합니다. 결제자와 이미 보낸 사람의 몫을 빼고 아직 안 보낸 사람 몫만 남기며(`after_amount`), 아직 안 보낸 사람만 체크합니다. `note`에 무엇을 바꾸는지 설명하는 문장이 들어 있습니다
  - 할인 줄이 있거나 품목 합과 총액이 다른 영수증에서, 결제자나 이미 보낸 사람이 그 영수증의 모든 품목에서 빠지게 되면 반영하지 않습니다(`changes`가 비고 `message`가 이유를 알려 줍니다). 그대로 반영하면 할인 · 차액을 남은 사람끼리만 나누게 되기 때문입니다
- 품목 이름은 긴 것부터 찾습니다. "아이스커피"만 말하면 그 안에 들어 있는 "커피"는 문장에 나온 것으로 보지 않습니다
- 답장의 `text`는 해석한 문장 전체(`previous` + `text`)입니다
- 답장의 `follow_up`이 `true`이면 AI가 빠진 것(메뉴, 사람)을 물은 것이라, 프론트엔드는 사용자의 다음 말을 `previous`와 함께 보냅니다. `false`인 다시 묻기("조금 더 구체적으로 말해 주세요")는 다음 말을 새 문장으로 보냅니다
- 같은 품목에 '이미 보냄'과 그 결과("민수만")가 함께 나오면 '이미 보냄' 하나로 합칩니다. 서로 다른 규칙이 둘이면 다시 묻습니다
- `provider`: `stub`(모델 없이 간단한 규칙으로 흉내) 또는 `llama`(llama.cpp · EXAONE 3.5 2.4B). `.env`의 `NL_PROVIDER`로 고릅니다
- **큰 모델로 넘기기**: `.env`에 `OPENAI_API_KEY`가 있으면, 작은 모델 답이 서버 검사에서 걸렸을 때(빠진 것을 묻는 진짜 질문이 아닌 다시 묻기)나 llm 컨테이너에 연결하지 못했을 때만 같은 프롬프트 · 같은 출력 모양으로 GPT(`NL_FALLBACK_MODEL`, 기본 `gpt-4.1-mini`)에 한 번 더 묻습니다. 이때 `provider`는 `llama→openai`입니다. 넘길 때는 구성원 이름 · 품목 · 금액이 외부로 나갑니다. GPT에 연결하지 못하면 작은 모델의 다시 묻기를 그대로 돌려줍니다
- 확정된 영수증이 없으면 `409 NO_CHECK_ITEMS`, 해석기에 연결하지 못하면(큰 모델로 넘기기를 켰으면 두 모델 모두) `503 NL_UNAVAILABLE`
- 프롬프트 · 출력 JSON schema · 서버 검사는 `llm/bench.py`(PR #13)와 같습니다

### 말로 바꾸기 — 변경안 적용 `POST /rooms/{room_token}/checks/apply`

프론트엔드가 변경안의 「반영」을 누르면 이 주소로 보내고, 백엔드는 바로 저장합니다.
```json
{ "changes": [ { "item_id": 7, "member_ids": [1], "amount": 100000 } ], "interpretation_id": 12 }
```
- `member_ids`는 변경안의 `after_member_ids`, `amount`는 금액이 바뀌는 경우(`PAID`)에만 `after_amount`를 넣습니다. `interpretation_id`는 「말로 바꾸기」 답장의 `interpretation_id`입니다
- 체크 검사는 「체크 표 저장」과 같습니다. `amount`는 지금 금액보다 크면 `422 VALIDATION_ERROR`입니다(줄이기만 됩니다)
- `amount`는 `interpretation_id`의 변경안에 있는 `after_amount`와 같을 때만 받습니다. 아니면 `422 VALIDATION_ERROR`입니다(남은 금액은 서버가 계산한 값만 씁니다)
- 변경안을 만든 뒤에 그 품목의 금액이나 체크가 바뀌었으면 `409 CHANGE_OUTDATED`입니다. 다시 말해서 새 변경안을 받으면 됩니다
- 금액을 줄이면 그 영수증의 총액도 같은 만큼 줄어듭니다. 영수증은 확정 상태 그대로입니다
- 성공하면 체크 표 전체를 돌려주고, 최신 정산을 '최신 아님'으로 만듭니다

---

## 5. 정산 결과 (5단계)

| 주소 | 하는 일 |
| --- | --- |
| `POST /rooms/{room_token}/settlements` | **다시 계산** → 새 버전 저장 |
| `GET /rooms/{room_token}/settlements/latest` | 최신 결과 보기 |

### 다시 계산 `POST /rooms/{room_token}/settlements`

보내는 것: 없음. 서버가 확정된 영수증과 체크로 계산하고 새 버전으로 저장합니다.

받는 것 `201` (예시 1: A가 항공권 400,000 + 식당 150,000을 내고 D는 술 제외):
```json
{
  "version": 1,
  "created_at": "2026-11-16T14:20:00+09:00",
  "rounding": "WON_1",
  "is_stale": false,
  "members": [
    { "member_id": 1, "name": "A", "paid": 550000, "owed": 145000, "net": 405000 },
    { "member_id": 2, "name": "B", "paid": 0, "owed": 145000, "net": -145000 },
    { "member_id": 3, "name": "C", "paid": 0, "owed": 145000, "net": -145000 },
    { "member_id": 4, "name": "D", "paid": 0, "owed": 115000, "net": -115000 }
  ],
  "transfers": [
    { "from": { "id": 2, "name": "B" }, "to": { "id": 1, "name": "A" }, "amount": 145000 },
    { "from": { "id": 3, "name": "C" }, "to": { "id": 1, "name": "A" }, "amount": 145000 },
    { "from": { "id": 4, "name": "D" }, "to": { "id": 1, "name": "A" }, "amount": 115000 }
  ],
  "excluded_receipts": [],
  "copy_text": "[같이정산 · 제주 여행 · 버전 1]\nB → A 145,000원\nC → A 145,000원\nD → A 115,000원"
}
```

- `paid`: 낸 돈 · `owed`: 내야 할 돈 · `net`: `paid − owed` (양수면 받을 돈)
- `excluded_receipts`: 아직 확인 중이라 계산에서 빠진 영수증 `[{ "id": 3, "store_name": "카페" }]` — 화면은 "확정 안 된 영수증 1개는 빠졌어요"를 보여 줍니다
- `copy_text`: '송금 목록 복사' 버튼이 그대로 복사할 글
- `transfers[].breakdown`: 송금을 합치기 전에 그 두 사람 사이에 영수증별로 오간 돈 목록입니다. 칸은 `store_name`, `from_id`, `to_id`, `amount`이고 양쪽 방향이 모두 들어 있습니다
- `transfers[].explanation`: 두 사람이 서로 보낼 돈이 있어서 합쳐졌을 때만 들어가는 설명 문장입니다. 예를 들어 "지영이 민수에게 보낼 250,000원(비행기 100,000원, 저녁 150,000원)에서 민수가 지영에게 보낼 숙소 100,000원을 빼서, 지영은 민수에게 150,000원만 보내면 돼요."처럼 나옵니다. 한쪽으로만 보내면 `null`이고, 이 기능 전에 계산한 버전도 `null`입니다
- 확정된 영수증이 없으면 `422 NO_CONFIRMED_RECEIPTS`

계산 규칙 (서버 담당):
1. 품목 금액 ÷ 체크된 사람 수
2. 차액(`difference`) · 할인 ÷ 그 영수증 참여자 수 (참여자 = 그 영수증 품목에 한 번이라도 체크된 사람)
   - 금액이 딱 나누어떨어지지 않을 때는 구성원 순서가 앞인 사람부터 1원씩 더 내게 됩니다. 예를 들어 10,000원을 3명이 나누면 A가 3,334원, B와 C가 3,333원씩 냅니다.
   - 할인도 똑같이 처리해서 앞 사람이 할인을 1원 덜 받게 됩니다. 할인 5,000원을 3명이 나누면 A는 1,666원, B와 C는 1,667원씩 할인받습니다.
3. 원 단위
   - `WON_1`은 1원 단위 그대로 계산합니다.
   - `WON_10`은 결제자가 아닌 사람의 몫을 10원 단위로 올리는데, 품목마다 올리지 않고 영수증 하나에서 그 사람 몫을 다 더한 다음에 한 번만 올립니다. 예를 들어 B가 한 영수증에서 1,234원짜리와 2,345원짜리를 먹었으면 합쳐서 3,579원이 되고, 이걸 올려서 3,580원을 냅니다.
   - 이렇게 올려서 더 걷힌 돈만큼 결제자가 덜 내게 됩니다. 그래서 결제자가 그 영수증에서 먹은 게 없으면 결제자가 몇 원 더 받게 되는데, 이건 오류가 아니라 정해 둔 규칙입니다.
4. 영수증마다 '각자 → 결제자', 같은 두 사람 사이는 하나로 합침 (반대 방향이면 차이만)
5. 정답 확인용: 노션 「V1 요구 명세」의 예시 1 · 예시 2

### 최신 결과 보기 `GET /rooms/{room_token}/settlements/latest`

받는 것 `200`: 위와 같은 모양. `is_stale`이 `true`면 화면 위에 "최신 결과가 아닙니다. 다시 계산을 눌러주세요"를 띄웁니다.
한 번도 계산하지 않았으면 `404 NOT_FOUND`.

다시 계산할 때마다 버전 번호는 1씩 올라가지만, V1에서는 가장 최근 결과만 볼 수 있게 하고 예전 결과를 보는 주소는 따로 만들지 않습니다.

**'최신 아님'이 되는 때**: 영수증 확정 · 확정 취소 · 확정 영수증 삭제(취소 후) · 체크 저장 · 구성원 추가 · 삭제 · 원 단위 변경

---

## 6. 화면 ↔ 주소 한눈에

| 화면 | 쓰는 주소 |
| --- | --- |
| 첫 화면 | `GET /health` |
| 정산방 만들기 | `POST /rooms` |
| 정산방 (영수증 목록) | `GET /rooms/{t}` · `GET /rooms/{t}/receipts` |
| 영수증 입력 · 고치기 | `POST` · `PUT /rooms/{t}/receipts…` · `POST …/photo` · `POST …/photo/ocr` |
| 확인 · 확정 | `GET …/receipts/{id}` · `POST …/confirm` · `POST …/unconfirm` |
| 분담 조건 (체크 표) | `GET` · `PUT /rooms/{t}/checks` |
| 정산 결과 | `GET /rooms/{t}/settlements/latest` · `POST /rooms/{t}/settlements` |
