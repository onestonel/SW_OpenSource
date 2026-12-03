import { ApiError } from './apiError.js'
import { mockRequest } from './mock.js'

export { ApiError }

// 서버 주소는 docker-compose.yml의 VITE_API_BASE_URL로 들어온다. 없으면 로컬 서버 주소를 쓴다.
// (import.meta.env는 Vite가 채운다. Node 테스트에서는 없어서 ?.로 읽는다)
export const API_BASE_URL = import.meta.env?.VITE_API_BASE_URL ?? 'http://localhost:8000/api/v1'

// shortcut: 서버 API가 생기기 전까지 기본은 목(mock) 데이터. 서버가 준비되면 VITE_USE_MOCK=false로 켜거나 기본값을 바꾼다
const USE_MOCK = import.meta.env?.VITE_USE_MOCK !== 'false'

async function request(method, path, body, timeoutMs) {
  if (USE_MOCK) return mockRequest(method, path, body)

  const isForm = body instanceof FormData
  let res
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
      body: body && !isForm ? JSON.stringify(body) : body,
      // 서버가 답 없이 멈춰도 화면이 계속 기다리지 않게 (사진은 10MB까지라 더 길게)
      // 문장 해석(LLM)은 노트북에서 정산방마다 첫 문장이 약 20초, 그다음은 7초 안팎이라 따로 길게 준다
      signal: AbortSignal.timeout(timeoutMs ?? (isForm ? 60000 : 10000)),
    })
  } catch (e) {
    if (e.name === 'TimeoutError') throw new ApiError(0, 'TIMEOUT', '서버 응답이 너무 늦어요. 잠시 뒤 다시 시도해 주세요.')
    throw new ApiError(0, 'NETWORK_ERROR', '서버에 연결할 수 없어요. 잠시 뒤 다시 시도해 주세요.')
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null)
  if (!res.ok) {
    const err = data?.error
    throw new ApiError(res.status, err?.code ?? 'INTERNAL_ERROR', err?.message ?? '알 수 없는 오류가 났어요.', err?.details?.fields)
  }
  return data
}

// 서버 상태 확인 (목 모드에서도 진짜 서버를 확인한다). api-v1.md 1절:
// 200 {"status":"ok"} → 'ok' · 503 {"db":"error"} → 'db' (서버는 켜졌고 DB만 꺼짐) · 그 밖(연결 실패 포함) → 'fail'
export async function checkHealth() {
  try {
    // 5초 안에 답이 없으면 '연결 안 됨' (없으면 '확인 중…'에서 멈춘다)
    const res = await fetch(`${API_BASE_URL}/health`, { signal: AbortSignal.timeout(5000) })
    const body = await res.json().catch(() => null)
    if (res.ok && body?.status === 'ok') return 'ok'
    return res.status === 503 && body?.db === 'error' ? 'db' : 'fail'
  } catch {
    return 'fail'
  }
}

// 주소 · 모양은 docs/api-v1.md (PR #17)를 따른다
const room = (t) => `/rooms/${encodeURIComponent(t)}`

// 명세서 2절: order는 1, 3, 4처럼 빌 수 있어서 화면에 번호로 보여 주지 않고 정렬에만 쓴다
const sortMembers = (r) => ({ ...r, members: [...r.members].sort((a, b) => a.order - b.order) })

export const api = {
  createRoom: (body) => request('POST', '/rooms', body).then(sortMembers),
  getRoom: (t) => request('GET', room(t)).then(sortMembers),
  updateRoom: (t, body) => request('PATCH', room(t), body).then(sortMembers),

  listReceipts: (t) => request('GET', `${room(t)}/receipts`),
  createReceipt: (t, body) => request('POST', `${room(t)}/receipts`, body),
  getReceipt: (t, id) => request('GET', `${room(t)}/receipts/${id}`),
  updateReceipt: (t, id, body) => request('PUT', `${room(t)}/receipts/${id}`, body),
  deleteReceipt: (t, id) => request('DELETE', `${room(t)}/receipts/${id}`),
  confirmReceipt: (t, id) => request('POST', `${room(t)}/receipts/${id}/confirm`),
  unconfirmReceipt: (t, id) => request('POST', `${room(t)}/receipts/${id}/unconfirm`),
  uploadPhoto: (t, id, file) => {
    const form = new FormData()
    form.append('file', file)
    return request('POST', `${room(t)}/receipts/${id}/photo`, form)
  },
  // 올린 사진을 읽어 총액 · 품목을 이 영수증에 저장한다 (가게 이름은 그대로).
  // 서버는 ocr 컨테이너를 120초까지 기다려서, 화면은 그보다 조금 길게 150초
  readPhoto: (t, id) => request('POST', `${room(t)}/receipts/${id}/photo/ocr?save=true`, undefined, 150000),

  getChecks: (t) => request('GET', `${room(t)}/checks`),
  saveChecks: (t, items) => request('PUT', `${room(t)}/checks`, { items }),
  // 문장 → 체크 표 변경안 (저장하지 않음)
  interpretChecks: (t, text, previous) => request('POST', `${room(t)}/checks/interpret`, previous ? { text, previous } : { text }, 90000),
  // 변경안 적용: 체크 + (이미 보낸 돈을 뺀) 금액을 서버에 바로 저장한다
  getAiLog: (t) => request('GET', `${room(t)}/checks/ai-log`),
  applyChanges: (t, changes, interpretationId) => request('POST', `${room(t)}/checks/apply`, { changes, interpretation_id: interpretationId }),

  recalculate: (t) => request('POST', `${room(t)}/settlements`),
  getLatestSettlement: (t) => request('GET', `${room(t)}/settlements/latest`),
}

// 서버가 준 사진 주소(/api/v1/...)는 서버 주소를 붙여서 쓴다. 목 모드는 blob: 주소를 그대로 준다
export const photoSrc = (url) => (url?.startsWith('/') ? new URL(url, API_BASE_URL).href : url)

// 금액은 정수 원으로 주고받고, 천 단위 콤마는 화면에서만 붙인다
export const won = (n) => n.toLocaleString('ko-KR')

// 어떤 모델이 해석했는지. '→openai'는 작은 모델이 못 알아들어 GPT에 다시 물은 경우
export const providerLabel = (p) => ({ stub: '모델 없이 흉내(stub)', llama: 'EXAONE', 'llama→openai': 'EXAONE → GPT로 넘김', 'stub→openai': 'stub → GPT로 넘김' }[p] ?? p)
