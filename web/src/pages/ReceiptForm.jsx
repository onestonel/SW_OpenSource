import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { api, photoSrc, won } from '../api.js'
import { getMe, useLoad } from '../hooks.js'
import { BackLink, CheckIcon, ErrorText, Loading, Page } from '../ui.jsx'

const XIcon = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
)

const digits = (s) => s.replace(/\D/g, '')
const money = (s) => (s ? won(Number(s)) : '')
let nextKey = 0
const emptyLine = (kind = 'ITEM') => ({ key: `new-${nextKey++}`, name: kind === 'DISCOUNT' ? '할인' : '', amount: '', kind })

// 서버 영수증 → 입력칸 (할인은 마이너스지만 칸에는 양수로 보여 준다). 사진을 못 읽었으면 총액 · 품목이 비어 있다
const toForm = (r) => ({
  store: r.store_name,
  payer: r.payer.id,
  total: r.total_amount == null ? '' : String(r.total_amount),
  lines: r.items.length
    ? r.items.map((it) => ({ key: String(it.id), id: it.id, name: it.name, amount: String(Math.abs(it.amount)), kind: it.kind }))
    : [emptyLine()],
  photoUrl: photoSrc(r.photo_url),
})

// 사진은 영수증을 만들기 전에 먼저 확인한다 (#45: 사진 때문에 실패해서 빈 영수증이 남지 않게)
const photoProblem = (file) =>
  !['image/jpeg', 'image/png'].includes(file.type) ? 'jpg · png 사진만 올릴 수 있어요'
    : file.size > 10 * 1024 * 1024 ? '사진은 10MB 이하만 올릴 수 있어요'
      : null

export default function ReceiptForm() {
  const { token, id } = useParams()
  const { data, error } = useLoad(() => Promise.all([api.getRoom(token), id ? api.getReceipt(token, id) : null]), [token, id])
  if (!data) return <Loading error={error} back={`/rooms/${token}`} />
  return data[1] ? <Form room={data[0]} receipt={data[1]} /> : <NewReceipt room={data[0]} />
}

// 새 영수증: 가게 이름 · 사진만 받고 '다음'에서 만들기 → 사진 올리기 → 사진 읽기 (api-v1.md '새 영수증 흐름' 1~3)
function NewReceipt({ room }) {
  const navigate = useNavigate()
  const token = room.room_token
  const base = `/rooms/${token}`
  const me = getMe(token, room.members) // 결제자는 정산방에서 고른 '나'
  const [store, setStore] = useState('')
  const [photo, setPhoto] = useState(null)
  const [preview, setPreview] = useState(null)
  const [photoError, setPhotoError] = useState(null)
  // 1단계에서 만든 영수증. 2 · 3단계가 실패해 다시 누르면 새로 만들지 않고 이 영수증으로 이어 간다
  const [made, setMade] = useState(null)
  const [step, setStep] = useState(null) // null · 'saving' · 'reading'
  const [error, setError] = useState(null)

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  function pickPhoto(e) {
    const file = e.target.files[0]
    if (!file) return
    const problem = photoProblem(file)
    setPhotoError(problem)
    if (problem) return
    setPhoto(file)
    setPreview(URL.createObjectURL(file))
  }

  async function next(e) {
    e.preventDefault()
    setError(null)
    setStep('saving')
    try {
      let rc = made
      if (!rc) {
        rc = await api.createReceipt(token, { store_name: store, payer_member_id: me })
        setMade(rc)
      } else if (rc.store_name !== store.trim()) {
        // 실패한 뒤 가게 이름을 바꿨으면 만든 영수증의 이름을 고친다 (총액 · 품목은 아직 비어 있다)
        rc = await api.updateReceipt(token, rc.id, { store_name: store, payer_member_id: me, total_amount: null, items: [] })
        setMade(rc)
      }
      let warnings = []
      if (photo) {
        await api.uploadPhoto(token, rc.id, photo)
        setStep('reading')
        warnings = (await api.readPhoto(token, rc.id)).warnings
      }
      navigate(`${base}/receipts/${rc.id}/edit`, { replace: true, state: { warnings } })
    } catch (err) {
      setError(err)
      setStep(null)
    }
  }

  if (!me) {
    return (
      <Page>
        <BackLink to={base} />
        <p className="muted-14">정산방에서 본인의 이름을 먼저 골라주세요</p>
        <Link to={base} className="btn-primary">정산방으로</Link>
      </Page>
    )
  }

  const dup = error?.code === 'STORE_NAME_DUPLICATE'
  return (
    <Page gap={16}>
      <div className="row-gap-12">
        <BackLink to={made ? `${base}/receipts/${made.id}` : base} />
        <h1 className="title" style={{ fontSize: 24 }}>영수증 넣기</h1>
      </div>

      <form className="stack-20 grow" style={{ gap: 16 }} onSubmit={next}>
        <div className="field">
          <label htmlFor="store">가게 이름</label>
          <input
            id="store" className="input" type="text" placeholder="예: 1차 식당" maxLength={50} value={store}
            aria-invalid={dup} aria-describedby={dup ? 'store-error' : undefined}
            onChange={(e) => setStore(e.target.value)}
          />
          {dup && <p id="store-error" className="error-text" role="alert">{error.message}</p>}
        </div>

        <div className="field">
          <span className="field-label">영수증 사진</span>
          <label className="card photo-pick">
            {preview
              ? <img src={preview} alt="고른 영수증 사진" className="photo-pick__img" />
              : <span className="muted-14">사진 고르기 (jpg · png)</span>}
            <input type="file" accept="image/jpeg,image/png" className="visually-hidden" onChange={pickPhoto} />
          </label>
          {photoError && <p className="error-text" role="alert">{photoError}</p>}
          {preview && <p className="muted-13">사진을 누르면 다른 사진으로 바꿔요</p>}
        </div>

        <div className="spacer" />
        {!dup && <ErrorText error={error} labels={{ store_name: '가게 이름', payer_member_id: '결제자' }} />}
        {step === 'reading' && <p className="muted-14" role="status" style={{ textAlign: 'center' }}>사진을 읽고 있어요</p>}
        <button type="submit" className="btn-primary" disabled={!!step || !store.trim()}>
          {step === 'saving' ? '저장 중…' : step === 'reading' ? '읽는 중…' : '다음'}
        </button>
      </form>
    </Page>
  )
}

// 영수증 고치기: 사진을 보며 결제자 · 총액 · 품목을 채운다
function Form({ room, receipt }) {
  const navigate = useNavigate()
  const warnings = useLocation().state?.warnings ?? [] // 방금 사진을 읽었으면 서버가 준 확인할 곳
  const base = `/rooms/${room.room_token}`
  const init = toForm(receipt)
  const [store, setStore] = useState(init.store)
  const [payer, setPayer] = useState(init.payer)
  const [lines, setLines] = useState(init.lines)
  const [total, setTotal] = useState(init.total)
  const [photo, setPhoto] = useState(null) // 새로 고른 사진 파일
  const [preview, setPreview] = useState(init.photoUrl)
  const [bigPhoto, setBigPhoto] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => () => { if (photo) URL.revokeObjectURL(preview) }, [photo, preview])

  const setLine = (key, patch) => setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const signed = (l) => (l.kind === 'DISCOUNT' ? -1 : 1) * Number(l.amount || 0)
  // 입력 확인용 합계 표시 (정산 계산은 서버가 한다)
  const sum = lines.reduce((a, l) => a + signed(l), 0)
  const matched = total !== '' && sum === Number(total)

  function pickPhoto(e) {
    const file = e.target.files[0]
    if (!file) return
    setPhoto(file)
    setPreview(URL.createObjectURL(file))
  }

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const body = {
      store_name: store,
      payer_member_id: payer,
      // 총액 · 품목은 비워 둬도 저장된다 (확정할 때 서버가 검사)
      total_amount: total === '' ? null : Number(total),
      items: lines
        .filter((l) => l.name.trim() || l.amount) // 손대지 않은 빈 줄은 보내지 않는다
        .map((l) => ({ ...(l.id ? { id: l.id } : {}), name: l.name, amount: signed(l), kind: l.kind })),
    }
    try {
      const saved = await api.updateReceipt(room.room_token, receipt.id, body)
      if (photo) await api.uploadPhoto(room.room_token, saved.id, photo)
      navigate(`${base}/receipts/${saved.id}`, { replace: true })
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  return (
    <Page gap={16}>
      <div className="row-gap-12">
        <BackLink to={`${base}/receipts/${receipt.id}`} />
        <h1 className="title" style={{ fontSize: 24 }}>영수증 고치기</h1>
      </div>

      {/* 사진은 작게 두고 누르면 크게. 크게 보면 위에 붙어 있어서 스크롤하며 입력칸과 같이 볼 수 있다 */}
      <div className={`card photo-card${bigPhoto ? ' photo-card--big' : ''}`}>
        {preview
          ? (
            <button type="button" className="photo-card__zoom" aria-pressed={bigPhoto} aria-label={bigPhoto ? '사진 작게 보기' : '사진 크게 보기'} onClick={() => setBigPhoto(!bigPhoto)}>
              <img src={preview} alt="올린 영수증 사진" className="photo-card__img" />
            </button>
          )
          : <div aria-hidden="true" className="photo-card__empty" />}
        {!bigPhoto && (
          <div className="stack-4 grow">
            <span className="strong" style={{ fontSize: 15 }}>{receipt.store_name}</span>
            {preview && <span className="muted-13">사진을 누르면 크게 보여요</span>}
          </div>
        )}
        <div className="photo-card__actions">
          <label className="btn-pill">
            {preview ? '바꾸기' : '사진 올리기'}
            <input type="file" accept="image/jpeg,image/png" className="visually-hidden" onChange={pickPhoto} />
          </label>
        </div>
      </div>

      {warnings.length > 0 && (
        <ul className="notice-warn ocr-warnings" role="status">
          {warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}

      <form className="stack-20 grow" style={{ gap: 16 }} onSubmit={submit}>
        <div className="field">
          <span id="payer-label" className="field-label">결제자</span>
          <div role="group" aria-labelledby="payer-label" className="payer-grid">
            {room.members.map((m) => (
              <button key={m.id} type="button" aria-pressed={payer === m.id} className={`payer-btn${payer === m.id ? ' payer-btn--on' : ''}`} onClick={() => setPayer(m.id)}>
                {m.name}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label htmlFor="total">영수증 총액</label>
          <input
            id="total" className="input input--total" type="text" inputMode="numeric" placeholder="0"
            value={money(total)} onChange={(e) => setTotal(digits(e.target.value))}
          />
        </div>

        <div className="field">
          <span className="field-label">품목</span>
          <div className="card list-box">
            {lines.map((l, i) => (
              <div key={l.key} className="list-row">
                <input
                  type="text" className="input-bare" aria-label={`품목 ${i + 1} 이름`} placeholder={l.kind === 'DISCOUNT' ? '할인' : '품목 이름'}
                  value={l.name} onChange={(e) => setLine(l.key, { name: e.target.value })}
                />
                {l.kind === 'DISCOUNT' && <span aria-hidden="true" className="discount-sign">−</span>}
                <input
                  type="text" inputMode="numeric" className={`input-bare amount${l.kind === 'DISCOUNT' ? ' amount--discount' : ''}`}
                  aria-label={`품목 ${i + 1} ${l.kind === 'DISCOUNT' ? '할인 금액' : '금액'}`} placeholder="0"
                  value={money(l.amount)} onChange={(e) => setLine(l.key, { amount: digits(e.target.value) })}
                />
                <button type="button" className="icon-plain" aria-label={`품목 ${i + 1} 지우기`} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>
                  <XIcon />
                </button>
              </div>
            ))}
            <div className="line-actions">
              <button type="button" className="chip-btn" onClick={() => setLines([...lines, emptyLine()])}>+ 품목 추가</button>
              <button type="button" className="chip-btn chip-btn--gray" onClick={() => setLines([...lines, emptyLine('DISCOUNT')])}>+ 할인</button>
            </div>
          </div>
        </div>

        {total !== '' && (
          matched
            ? <p className="sum-line sum-line--ok"><CheckIcon /> 품목 합 {won(sum)}원 = 총액 {won(Number(total))}원</p>
            : <p className="sum-line sum-line--warn">품목 합 {won(sum)}원 ≠ 총액 {won(Number(total))}원 · 달라도 저장돼요</p>
        )}

        <div className="field">
          <label htmlFor="store">가게 이름</label>
          <input id="store" className="input" type="text" maxLength={50} value={store} onChange={(e) => setStore(e.target.value)} />
        </div>

        <div className="spacer" />
        <ErrorText
          error={error}
          labels={{ store_name: '가게 이름', payer_member_id: '결제자', total_amount: '총액', items: '품목', name: '이름', amount: '금액' }}
        />
        <button type="submit" className="btn-primary" disabled={busy}>저장</button>
      </form>
    </Page>
  )
}
