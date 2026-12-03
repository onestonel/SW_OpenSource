// 목 서버 확인: node --test (V1 요구 명세 예시 1 · 최신 아님 · 검사 오류)
import assert from 'node:assert/strict'
import test from 'node:test'
import { mockRequest as req } from './mock.js'

test('예시 1: B → A 145,000 / C → A 145,000 / D → A 115,000', async () => {
  const room = await req('POST', '/rooms', { name: '제주 여행', members: ['A', 'B', 'C', 'D'] })
  const t = `/rooms/${room.room_token}`
  const [a] = room.members

  const air = await req('POST', `${t}/receipts`, {
    store_name: '항공권', payer_member_id: a.id, total_amount: 400000,
    items: [{ name: '항공권', amount: 400000, kind: 'ITEM' }],
  })
  const food = await req('POST', `${t}/receipts`, {
    store_name: '식당', payer_member_id: a.id, total_amount: 150000,
    items: [
      { name: '김치찌개', amount: 10000, kind: 'ITEM' },
      { name: '고기', amount: 50000, kind: 'ITEM' },
      { name: '술', amount: 90000, kind: 'ITEM' },
    ],
  })
  await req('POST', `${t}/receipts/${air.id}/confirm`)
  await req('POST', `${t}/receipts/${food.id}/confirm`)

  const drink = food.items[2]
  await req('PUT', `${t}/checks`, { items: [{ item_id: drink.id, member_ids: room.members.slice(0, 3).map((m) => m.id) }] })

  const s = await req('POST', `${t}/settlements`)
  assert.deepEqual(s.transfers.map((x) => `${x.from.name}>${x.to.name} ${x.amount}`), ['B>A 145000', 'C>A 145000', 'D>A 115000'])
  assert.equal(s.version, 1)
  assert.equal((await req('GET', `${t}/settlements/latest`)).is_stale, false)

  await req('PATCH', t, { rounding: 'WON_10' })
  assert.equal((await req('GET', `${t}/settlements/latest`)).is_stale, true)
})

test('검사: 구성원 2명 미만 · 확정 영수증 고치기', async () => {
  // 진짜 서버와 같은 모양: message는 공통 문구, 이유는 fields에
  await assert.rejects(req('POST', '/rooms', { name: 'x', members: ['A'] }), { status: 422, fields: { members: '2개 이상이어야 합니다' } })
  await assert.rejects(req('POST', '/rooms', { name: ' ', members: ['A', ''] }), { fields: { name: '빈 값은 안 됩니다', 'members.1': '빈 값은 안 됩니다' } })
  await assert.rejects(req('POST', '/rooms', { name: 'x', members: ['A', 'B', 'A'] }), { status: 409, code: 'MEMBER_NAME_DUPLICATE', message: '같은 이름의 구성원이 있습니다: A' })

  const room = await req('POST', '/rooms', { name: 'x', members: ['A', 'B'] })
  const t = `/rooms/${room.room_token}`
  const body = { store_name: '카페', payer_member_id: room.members[0].id, total_amount: 9000, items: [{ name: '커피', amount: 9000, kind: 'ITEM' }] }
  const rc = await req('POST', `${t}/receipts`, body)
  await req('POST', `${t}/receipts/${rc.id}/confirm`)
  await assert.rejects(req('PUT', `${t}/receipts/${rc.id}`, body), { status: 409, code: 'RECEIPT_CONFIRMED' })
})

test('말로 바꾸기: 빼기 · 다 내기 · 다시 묻기 (저장하지 않음)', async () => {
  const room = await req('POST', '/rooms', { name: '회식', members: ['민수', '지영', '현우', '수아'] })
  const t = `/rooms/${room.room_token}`
  const [a, b, c] = room.members.map((m) => m.id)
  await assert.rejects(req('POST', `${t}/checks/interpret`, { text: '수아는 소주 안 마셨어' }), { status: 409 })

  const rc = await req('POST', `${t}/receipts`, {
    store_name: '1차', payer_member_id: a, total_amount: 120000,
    items: [{ name: '삼겹살', amount: 80000, kind: 'ITEM' }, { name: '소주', amount: 40000, kind: 'ITEM' }],
  })
  await req('POST', `${t}/receipts/${rc.id}/confirm`)

  const ex = await req('POST', `${t}/checks/interpret`, { text: '수아는 소주 안 마셨어' })
  assert.equal(ex.status, 'PARSED')
  assert.deepEqual(ex.changes[0].after_member_ids, [a, b, c])
  const checks = await req('GET', `${t}/checks`)
  assert.equal(checks.items[1].member_ids.length, 4) // 저장은 하지 않는다

  const full = await req('POST', `${t}/checks/interpret`, { text: '소주는 지영이가 다 낼게' })
  assert.deepEqual([full.changes[0].rule, full.changes[0].after_member_ids], ['FULL', [b]])

  assert.equal((await req('POST', `${t}/checks/interpret`, { text: '오늘 재밌었다' })).status, 'NEEDS_CLARIFICATION')
})

test('AI 총무: 이미 보낸 돈 · 되묻고 이어서 답하기 · 적용', async () => {
  const room = await req('POST', '/rooms', { name: '여행', members: ['민수', '지영', '현우', '수아'] })
  const t = `/rooms/${room.room_token}`
  const [a, b, c] = room.members.map((m) => m.id)
  const lodging = await req('POST', `${t}/receipts`, { store_name: '숙소', payer_member_id: b, total_amount: 400000, items: [{ name: '숙소비', amount: 400000, kind: 'ITEM' }] })
  const breakfast = await req('POST', `${t}/receipts`, { store_name: '해장국집', payer_member_id: a, total_amount: 40000,
    items: [{ name: '해장국', amount: 30000, kind: 'ITEM' }, { name: '김밥', amount: 10000, kind: 'ITEM' }] })
  await req('POST', `${t}/receipts/${lodging.id}/confirm`)
  await req('POST', `${t}/receipts/${breakfast.id}/confirm`)

  const paid = await req('POST', `${t}/checks/interpret`, { text: '현우랑 수아는 숙소비 보냈어' })
  assert.deepEqual([paid.changes[0].after_member_ids, paid.changes[0].after_amount], [[a], 100000])
  await req('POST', `${t}/checks/apply`, { changes: [{ item_id: paid.changes[0].item_id, member_ids: [a], amount: 100000 }] })
  assert.equal((await req('GET', `${t}/receipts/${lodging.id}`)).total_amount, 100000)

  const q = await req('POST', `${t}/checks/interpret`, { text: '수아는 아침 안 먹었어' })
  assert.equal(q.status, 'NEEDS_CLARIFICATION')
  const ans = await req('POST', `${t}/checks/interpret`, { text: '해장국이랑 김밥', previous: q.text })
  assert.deepEqual(ans.changes.map((x) => x.after_member_ids), [[a, b, c], [a, b, c]])
})

test('새 영수증 흐름: 가게 이름 · 결제자만으로 만들기 · 같은 이름 409 · 빈 영수증 확정 409', async () => {
  const room = await req('POST', '/rooms', { name: '흐름', members: ['A', 'B'] })
  const t = `/rooms/${room.room_token}`
  const a = room.members[0].id
  const rc = await req('POST', `${t}/receipts`, { store_name: ' 카페 ', payer_member_id: a })
  assert.equal(rc.total_amount, null)
  assert.equal(rc.check.difference, null)
  await assert.rejects(req('POST', `${t}/receipts`, { store_name: '카페', payer_member_id: a }), { status: 409, code: 'STORE_NAME_DUPLICATE' })
  await assert.rejects(req('POST', `${t}/receipts/${rc.id}/confirm`), { status: 409, code: 'RECEIPT_INCOMPLETE', fields: { total_amount: '총액을 입력해 주세요', items: '품목을 1개 이상 넣어 주세요' } })
  // 이름을 그대로 두고 고치면 같은 이름 검사를 하지 않는다
  await req('PUT', `${t}/receipts/${rc.id}`, { store_name: '카페', payer_member_id: a, total_amount: 5000, items: [{ name: '커피', amount: 5000, kind: 'ITEM' }] })
  assert.equal((await req('POST', `${t}/receipts/${rc.id}/confirm`)).status, 'CONFIRMED')
})
