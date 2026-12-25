import {
  getGetOsmkdvizhMemberPrintPassQueryKey,
  getGetOsmkdvizhSessionQueryKey,
  getGetOsmkdvizhStateQueryKey,
  useGetOsmkdvizhMemberPrintPass,
  useGetOsmkdvizhSession,
  useGetOsmkdvizhState,
} from '@workspace/api-client-react';
import { useParams, Link } from 'wouter';
import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { ArrowLeft, Printer, ShieldCheck } from 'lucide-react';

const staffSessionKey = getGetOsmkdvizhSessionQueryKey();
const staffStateKey = getGetOsmkdvizhStateQueryKey();
const printDate = (value: string) => new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${value}T12:00:00`));

export function MemberPrint() {
  const { memberId = '' } = useParams<{ memberId: string }>();
  const client = useQueryClient();
  const session = useGetOsmkdvizhSession({ query: { queryKey: staffSessionKey, retry: false, staleTime: 0 } });
  const isStaff = Boolean(session.data?.authenticated);
  const state = useGetOsmkdvizhState({
    query: { enabled: isStaff, queryKey: staffStateKey, retry: false, staleTime: 0 },
  });
  const member = useMemo(() => state.data?.members.find((item) => item.id === memberId), [state.data?.members, memberId]);
  const pass = useGetOsmkdvizhMemberPrintPass(memberId, {
    query: { enabled: isStaff && Boolean(member), queryKey: getGetOsmkdvizhMemberPrintPassQueryKey(memberId), retry: false },
  });
  const retry = () => {
    void client.invalidateQueries({ queryKey: staffSessionKey });
    void session.refetch();
    if (isStaff) void state.refetch();
  };

  return <main className="print-page">
    <nav className="print-actions" aria-label="Действия с документом">
      <Link href="/" className="print-back"><ArrowLeft size={16} />Вернуться в CRM</Link>
      <button className="btn btn-primary" onClick={async () => { const result = await pass.refetch(); if (result.data?.payload) window.print(); }} disabled={!member || !pass.data?.payload}><Printer size={15} />Печать сертификата</button>
    </nav>
    {session.isLoading || (isStaff && state.isLoading) ? <section className="print-paper print-loading" aria-live="polite"><div className="print-skeleton" /><div className="print-skeleton" /><span>Готовим сертификат…</span></section>
      : !isStaff ? <section className="print-message"><ShieldCheck size={26} /><h1>Требуется вход сотрудника</h1><p>Печатный пропуск доступен только сотрудникам студии. Войдите в CRM, затем откройте документ снова.</p><Link href="/" className="btn btn-primary">Открыть CRM</Link></section>
        : state.isError ? <section className="print-message"><h1>Не удалось загрузить карточку</h1><p>Проверьте соединение и попробуйте ещё раз.</p><button className="btn btn-primary" onClick={retry}>Повторить</button></section>
          : !member ? <section className="print-message"><h1>Абонемент не найден</h1><p>Проверьте ссылку на печатный документ или выберите карточку в CRM.</p><Link href="/" className="btn btn-primary">Вернуться в CRM</Link></section>
            : <section className="print-paper" aria-labelledby="print-title">
              <header className="print-paper-header"><div className="print-brand"><span className="print-brand-symbol">ОД</span><span><strong>ОмскДвиж</strong><small>Студия движения · Омск</small></span></div><span className="print-serial">MEMBERSHIP PASS / {member.id}</span></header>
              <div className="print-rule" />
              <div className="print-document-kicker">Сертификат участника студии</div>
              <h1 id="print-title">{member.name}</h1>
              <p className="print-document-intro">Абонемент подтверждает участие в занятиях студии «ОмскДвиж».</p>
              <div className="print-details">
                <div><span>Программа</span><strong>{member.plan}</strong></div>
                <div><span>Остаток занятий</span><strong>{member.remaining} <small>из {member.total}</small></strong></div>
                <div><span>Действует до</span><strong>{printDate(member.expires)}</strong></div>
                <div><span>Филиал</span><strong>{member.branch}</strong></div>
                <div><span>Номер абонемента</span><strong>{member.membershipId || '—'}</strong></div>
                <div><span>Телефон</span><strong>{member.phone}</strong></div>
              </div>
              <div className="print-pass-row">
                <div><span className="print-document-kicker">Пропуск для посещения</span><p>Покажите QR-код сотруднику на входе. Код подписан сервером и действует до окончания абонемента.</p><span className="print-pass-expiry">Действует до: {pass.data?.expiresAt ? new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(pass.data.expiresAt)) : '—'}</span></div>
                {pass.data?.payload ? <div className="print-qr"><QRCodeSVG value={pass.data.payload} size={152} level="M" includeMargin fgColor="#252652" /></div> : <div className="print-qr print-qr-placeholder">{pass.isError ? 'QR недоступен' : 'Подписываем пропуск…'}</div>}
              </div>
              {pass.isError && <div className="print-inline-error" role="alert">Не удалось получить подписанный пропуск. <button onClick={() => void pass.refetch()}>Повторить</button></div>}
              <footer className="print-paper-footer"><span>Актуальные условия уточняйте у администратора студии.</span><span>ОмскДвиж · {new Date().getFullYear()}</span></footer>
            </section>}
  </main>;
}
