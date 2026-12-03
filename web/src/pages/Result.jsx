import { useState } from 'react'
import { useParams } from 'react-router'
import { api, won } from '../api.js'
import { useCopy, useLoad } from '../hooks.js'
import { BackLink, CopyIcon, ErrorText, Loading, Page, WarnIcon } from '../ui.jsx'

// 명세의 "11/4 16:20" 모양
const when = (iso) => {
  const d = new Date(iso)
  const two = (n) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`
}

// ⑤ 정산 결과: '다시 계산'을 누를 때만 서버가 계산하고, 화면은 서버가 준 금액을 보여 주기만 한다
export default function Result() {
  const { token } = useParams()
  const base = `/rooms/${token}`
  // 한 번도 계산하지 않았으면 서버가 404를 준다 → 빈 결과로 보여 준다
  const { data, error, setData } = useLoad(
    () => api.getLatestSettlement(token).then((s) => ({ s }), (e) => (e.status === 404 && e.code === 'NOT_FOUND' ? api.getRoom(token).then(() => ({ s: null })) : Promise.reject(e))),
    [token],
  )
  const [calcError, setCalcError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [copied, copy] = useCopy()
  if (!data) return <Loading error={error} back={base} />

  const s = data.s
  async function recalc() {
    setBusy(true)
    setCalcError(null)
    try {
      setData({ s: await api.recalculate(token) })
    } catch (err) {
      setCalcError(err)
    }
    setBusy(false)
  }

  return (
    <Page gap={16}>
      <BackLink to={base} />
      <div className="row-between" style={{ alignItems: 'flex-end' }}>
        <div className="stack-4">
          <h1 className="title">정산 결과</h1>
          <span className="muted-14">{s ? `버전 ${s.version} · ${when(s.created_at)}` : '아직 계산 전'}</span>
        </div>
        <button type="button" className="btn-pill recalc-btn" disabled={busy} onClick={recalc}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></svg>
          {busy ? '계산 중…' : s ? '다시 계산' : '계산하기'}
        </button>
      </div>
      <ErrorText error={calcError} />

      {s?.is_stale && (
        <div className="notice-warn" role="alert" style={{ alignItems: 'center', padding: '14px 16px' }}>
          <WarnIcon />
          <b style={{ fontSize: 14, lineHeight: 1.5 }}>최신 결과가 아닙니다. 다시 계산을 눌러주세요</b>
        </div>
      )}

      {!s && <p className="card card-pad muted-14">아직 계산하지 않았어요. 계산하기를 눌러주세요</p>}

      {s && (
        <>
          {s.excluded_receipts.length > 0 && (
            <p className="muted-13">확인 중인 영수증 {s.excluded_receipts.length}장은 빠졌어요 ({s.excluded_receipts.map((r) => r.store_name).join(', ')})</p>
          )}

          {/* 이 화면의 볼거리: 송금 목록을 영수증 한 장으로 */}
          <section className="receipt">
            <div className="receipt__head">
              <h2 className="receipt__title" style={{ margin: 0 }}>송금할 금액</h2>
            </div>
            <hr className="receipt__rule" />
            <ul className="transfer-list">
              {s.transfers.length === 0 && <li className="muted-14">보낼 돈이 없어요</li>}
              {s.transfers.map((tr) => (
                <li key={`${tr.from.id}-${tr.to.id}`} style={tr.explanation ? { flexWrap: 'wrap' } : undefined}>
                  <span>{tr.from.name} → {tr.to.name}</span><span>{won(tr.amount)}원</span>
                  {tr.explanation && <span className="transfer-why">{tr.explanation}</span>}
                </li>
              ))}
            </ul>
            <hr className="receipt__rule" />
            <p className="receipt__foot">원 단위 {s.rounding === 'WON_10' ? '10원 올림' : '1원'} · {when(s.created_at)}</p>
          </section>

          <details className="more">
            <summary>세부내용</summary>
            <table className="card result-table">
              <thead>
                <tr><th scope="col"><span className="visually-hidden">이름</span></th><th scope="col">낸 돈</th><th scope="col">낼 돈</th><th scope="col">결과</th></tr>
              </thead>
              <tbody>
                {s.members.map((m) => (
                  <tr key={m.member_id}>
                    <th scope="row">{m.name}</th>
                    <td>{won(m.paid)}</td>
                    <td>{won(m.owed)}</td>
                    <td className={m.net > 0 ? 'net-plus' : m.net < 0 ? 'net-minus' : ''}>
                      {m.net > 0 ? `${won(m.net)} 받음` : m.net < 0 ? `${won(-m.net)} 보냄` : '0'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>

          <div className="spacer" />
          {copied && (
            <div role="status" className="copy-toast">
              <b>복사했어요. 단톡에 붙여 넣으세요</b>
              <br />
              {s.copy_text}
            </div>
          )}
          <button type="button" className="btn-primary" onClick={() => copy(s.copy_text)} style={{ gap: 8 }}>
            <CopyIcon /> 단톡방에 올릴 내용 복사
          </button>
        </>
      )}
    </Page>
  )
}
