import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { QRCodeSVG } from 'qrcode.react';
import {
  getGetOsmkdvizhStudentProfileQueryKey,
  getGetOsmkdvizhStudentQrQueryKey,
  getGetOsmkdvizhStudentScheduleQueryKey,
  getGetOsmkdvizhStudentSessionQueryKey,
  useBookOsmkdvizhStudentClass,
  useCancelOsmkdvizhStudentBooking,
  useGetOsmkdvizhConfig,
  useGetOsmkdvizhStudentProfile,
  useGetOsmkdvizhStudentQr,
  useGetOsmkdvizhStudentSchedule,
  useGetOsmkdvizhStudentSession,
  useLoginOsmkdvizhStudentTelegram,
  useLoginOsmkdvizhStudentVk,
  useLogoutOsmkdvizhStudent,
  useRequestOsmkdvizhStudentFreeze,
  useRequestOsmkdvizhTrial,
  type OsmkdvizhPublicClass,
} from '@workspace/api-client-react';
import {
  ArrowRight, CalendarDays, Check, ChevronRight, Clock3, Dumbbell,
  LogOut, MapPin, ShieldCheck, Snowflake, Ticket, UserRound, X,
} from 'lucide-react';
import './student.css';

declare global {
  interface Window {
    Telegram?: { WebApp?: { initData?: string; ready?: () => void } };
  }
}

const sessionKey = getGetOsmkdvizhStudentSessionQueryKey();
const profileKey = getGetOsmkdvizhStudentProfileQueryKey();
const qrKey = getGetOsmkdvizhStudentQrQueryKey();
const scheduleKey = getGetOsmkdvizhStudentScheduleQueryKey();
const dateLabel = (value: string) => new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${value.slice(0, 10)}T12:00:00Z`));
const errorLabel = (error: unknown) => {
  if (error && typeof error === 'object' && 'data' in error) {
    const data = (error as { data?: { error?: unknown } }).data;
    if (typeof data?.error === 'string') return data.error;
  }
  return error instanceof Error ? error.message : 'Не удалось выполнить действие. Попробуйте ещё раз.';
};

function vkParams(): string {
  const values = new URLSearchParams(window.location.search);
  const hash = window.location.hash.replace(/^#\/?/, '');
  new URLSearchParams(hash).forEach((value, key) => values.set(key, value));
  return values.toString();
}

export function StudentPortal() {
  const client = useQueryClient();
  const config = useGetOsmkdvizhConfig({ query: { retry: false, staleTime: 30_000 } });
  const session = useGetOsmkdvizhStudentSession({
    query: { queryKey: sessionKey, retry: false, staleTime: 0, refetchOnWindowFocus: true },
  });
  const isAuthenticated = Boolean(session.data?.authenticated);
  const profile = useGetOsmkdvizhStudentProfile({
    query: { enabled: isAuthenticated, queryKey: profileKey, retry: false },
  });
  const schedule = useGetOsmkdvizhStudentSchedule({
    query: { enabled: Boolean(config.data?.databaseEnabled), queryKey: scheduleKey, retry: false },
  });
  const profileMatchesIdentity = Boolean(
    profile.data &&
      profile.data.displayName === session.data?.displayName &&
      profile.data.username === session.data?.username,
  );
  const studentQr = useGetOsmkdvizhStudentQr({
    query: {
      enabled: isAuthenticated && profileMatchesIdentity && Boolean(profile.data?.linked),
      queryKey: qrKey,
      retry: false,
      refetchInterval: 15_000,
    },
  });
  const telegramLogin = useLoginOsmkdvizhStudentTelegram();
  const vkLogin = useLoginOsmkdvizhStudentVk();
  const logout = useLogoutOsmkdvizhStudent();
  const book = useBookOsmkdvizhStudentClass();
  const cancel = useCancelOsmkdvizhStudentBooking();
  const freeze = useRequestOsmkdvizhStudentFreeze();
  const trial = useRequestOsmkdvizhTrial();
  const [phone, setPhone] = useState('');
  const [telegramBridgeReady, setTelegramBridgeReady] = useState(() => Boolean(window.Telegram?.WebApp));
  const [freezeDays, setFreezeDays] = useState('7');
  const [branchFilter, setBranchFilter] = useState('Все филиалы');
  const [directionFilter, setDirectionFilter] = useState('Все направления');
  const [trainerFilter, setTrainerFilter] = useState('Все тренеры');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [showTrial, setShowTrial] = useState<string | null>(null);
  const [lastFreeze, setLastFreeze] = useState<{ days: number; status: string } | null>(null);
  const [trialSent, setTrialSent] = useState<string | null>(null);
  const attempted = useRef('');
  const previousIdentity = useRef('');
  const telegramMutate = useRef(telegramLogin.mutate);
  const vkMutate = useRef(vkLogin.mutate);
  telegramMutate.current = telegramLogin.mutate;
  vkMutate.current = vkLogin.mutate;
  const databaseEnabled = Boolean(config.data?.databaseEnabled);
  const telegramAvailable = Boolean(config.data?.telegramMiniAppAvailable);
  const vkAvailable = Boolean(config.data?.vkMiniAppAvailable);
  const telegramInitData = window.Telegram?.WebApp?.initData ?? '';
  const vkLaunchParams = vkParams();
  const vkParamsParsed = new URLSearchParams(vkLaunchParams);
  const hasVkSignature = (vkParamsParsed.has('sign') || vkParamsParsed.has('vk_sign')) && vkParamsParsed.has('vk_user_id');
  const identityFingerprint = isAuthenticated
    ? `${session.data?.provider ?? 'provider'}:${session.data?.username ?? ''}:${session.data?.displayName ?? ''}`
    : '';

  useEffect(() => {
    const handleTelegramBridgeReady = () => setTelegramBridgeReady(true);
    window.addEventListener('omskdvizh:telegram-web-app-ready', handleTelegramBridgeReady);
    if (window.Telegram?.WebApp) handleTelegramBridgeReady();
    return () => window.removeEventListener('omskdvizh:telegram-web-app-ready', handleTelegramBridgeReady);
  }, []);

  useEffect(() => {
    window.Telegram?.WebApp?.ready?.();
    if (isAuthenticated || !databaseEnabled) return;
    if (telegramInitData.length >= 20 && telegramAvailable && attempted.current !== `tg:${telegramInitData}`) {
      attempted.current = `tg:${telegramInitData}`;
      telegramMutate.current({ data: { initData: telegramInitData } }, {
        onSuccess: (result) => {
          client.setQueryData(sessionKey, result);
          void client.invalidateQueries({ queryKey: profileKey });
          void client.invalidateQueries({ queryKey: qrKey });
          void client.invalidateQueries({ queryKey: scheduleKey });
          setError('');
        },
        onError: (reason) => setError(errorLabel(reason)),
      });
    } else if (hasVkSignature && vkAvailable && attempted.current !== `vk:${vkLaunchParams}`) {
      attempted.current = `vk:${vkLaunchParams}`;
      vkMutate.current({ data: { launchParams: vkLaunchParams } }, {
        onSuccess: (result) => {
          client.setQueryData(sessionKey, result);
          void client.invalidateQueries({ queryKey: profileKey });
          void client.invalidateQueries({ queryKey: qrKey });
          void client.invalidateQueries({ queryKey: scheduleKey });
          setError('');
        },
        onError: (reason) => setError(errorLabel(reason)),
      });
    }
  }, [client, databaseEnabled, hasVkSignature, isAuthenticated, telegramAvailable, telegramBridgeReady, telegramInitData, vkAvailable, vkLaunchParams]);

  useEffect(() => {
    if (previousIdentity.current && previousIdentity.current !== identityFingerprint) {
      client.removeQueries({ queryKey: profileKey });
      client.removeQueries({ queryKey: qrKey });
      client.removeQueries({ queryKey: scheduleKey });
      setLastFreeze(null);
      setTrialSent(null);
      setPhone('');
      setShowTrial(null);
      setNotice('');
      setError('');
    }
    previousIdentity.current = identityFingerprint;
    if (!identityFingerprint) {
      client.removeQueries({ queryKey: profileKey });
      client.removeQueries({ queryKey: qrKey });
      client.removeQueries({ queryKey: scheduleKey });
    }
  }, [client, identityFingerprint]);

  useEffect(() => {
    if (!showTrial) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowTrial(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showTrial]);

  const allPublicClasses = useMemo(() => (schedule.data?.classes ?? []).slice().sort((a, b) => `${a.day}${a.time}`.localeCompare(`${b.day}${b.time}`)), [schedule.data?.classes]);
  const publicClasses = useMemo(() => allPublicClasses
    .filter((item) => branchFilter === 'Все филиалы' || item.branch === branchFilter)
    .filter((item) => directionFilter === 'Все направления' || item.type === directionFilter)
    .filter((item) => trainerFilter === 'Все тренеры' || item.trainer === trainerFilter), [allPublicClasses, branchFilter, directionFilter, trainerFilter]);
  const refreshStudent = () => {
    void client.invalidateQueries({ queryKey: sessionKey });
    void client.invalidateQueries({ queryKey: profileKey });
    void client.invalidateQueries({ queryKey: qrKey });
    void client.invalidateQueries({ queryKey: scheduleKey });
  };
  const handleLogout = () => logout.mutate(undefined, {
    onSuccess: () => {
      client.setQueryData(sessionKey, { authenticated: false, linked: false, displayName: '', username: null, provider: null, expiresAt: null });
      client.removeQueries({ queryKey: profileKey });
      client.removeQueries({ queryKey: qrKey });
      client.removeQueries({ queryKey: scheduleKey });
      attempted.current = '';
      setLastFreeze(null);
      setTrialSent(null);
      setNotice('Вы вышли из кабинета');
    },
    onError: (reason) => setError(errorLabel(reason)),
  });
  const doBook = (classId: string) => book.mutate({ data: { classId } }, {
    onSuccess: (result) => {
      refreshStudent();
      setNotice(result.booking.status === 'waitlist' ? 'Вы добавлены в лист ожидания' : 'Запись сохранена');
    },
    onError: (reason) => setError(errorLabel(reason)),
  });
  const doCancel = (bookingId: string) => cancel.mutate({ bookingId }, {
    onSuccess: (result) => {
      refreshStudent();
      setNotice(result.promotedMemberId ? 'Запись отменена, место передано следующему' : 'Запись отменена');
    },
    onError: (reason) => setError(errorLabel(reason)),
  });
  const doFreeze = () => {
    const days = Number(freezeDays);
    if (!Number.isInteger(days) || days < 1 || days > 14) return;
    freeze.mutate({ data: { days } }, {
      onSuccess: (result) => {
        setLastFreeze({ days: result.days, status: result.status });
        setNotice(result.status === 'pending' ? 'Запрос отправлен на подтверждение сотруднику' : result.status === 'approved' ? 'Заморозка подтверждена студией' : 'Запрос отклонён сотрудником');
        refreshStudent();
      },
      onError: (reason) => setError(errorLabel(reason)),
    });
  };
  const doTrial = (classId: string) => trial.mutate({ data: { classId, ...(phone.trim() ? { phone: phone.trim() } : {}) } }, {
    onSuccess: (result) => {
      setTrialSent(result.status);
      setShowTrial(null);
      setNotice('Заявка на пробное занятие отправлена');
      setPhone('');
    },
    onError: (reason) => setError(errorLabel(reason)),
  });

  const loadingAuth = config.isLoading || session.isLoading || telegramLogin.isPending || vkLogin.isPending;
  if (loadingAuth && !session.data) return <div className="student-loading" aria-live="polite"><div className="student-skeleton student-skeleton-head" /><div className="student-skeleton" /><div className="student-skeleton" /><span>Подключаем ваш кабинет…</span></div>;
  if (session.isError && !session.data && config.data?.databaseEnabled) return <main className="student-page"><div className="student-top"><Brand /><Link href="/" className="student-staff-link">Для команды <ArrowRight size={14} /></Link></div><section className="student-panel portal-feedback"><div className="student-iconbox"><ShieldCheck /></div><h1>Не удалось проверить вход</h1><p>{errorLabel(session.error)}</p><button className="student-button primary" onClick={() => void session.refetch()}>Повторить проверку</button></section></main>;

  const authenticated = isAuthenticated;
  const linked = Boolean(profileMatchesIdentity && profile.data?.linked && profile.data.member);
  const member = linked ? profile.data?.member : null;
  const sessionName = profile.data?.displayName || session.data?.displayName || 'Ученик';
  const memberCanBook = Boolean(
    member &&
      member.paymentStatus === 'confirmed' &&
      member.membershipStatus === 'active' &&
      member.remaining > 0 &&
      member.expires >= new Date().toISOString().slice(0, 10),
  );
  const membershipStatusLabel = !member
    ? 'Нет активного абонемента'
    : member.paymentStatus === 'pending'
      ? 'Ожидает подтверждения оплаты'
      : member.paymentStatus === 'rejected'
        ? 'Оплата не подтверждена'
        : member.membershipStatus === 'frozen'
          ? 'Заморожен'
          : member.membershipStatus === 'expired' || member.expires < new Date().toISOString().slice(0, 10)
            ? 'Срок завершён'
            : member.remaining < 1
              ? 'Занятия закончились'
              : 'Активен';
  const canRequestFreeze = Boolean(
    member &&
      member.paymentStatus === 'confirmed' &&
      member.membershipStatus === 'active' &&
      member.expires >= new Date().toISOString().slice(0, 10) &&
      member.freezeDaysLeft > 0,
  );

  return <main className="student-page">
    <header className="student-top">
      <Brand />
      <div className="student-top-actions">
        {authenticated && <span className="identity-chip"><span className="identity-dot" />{session.data?.provider === 'vk' ? 'ВКонтакте' : 'Telegram'}</span>}
        <Link href="/" className="student-staff-link">CRM команды <ArrowRight size={14} /></Link>
      </div>
    </header>
    {error && <div className="student-alert error" role="alert"><span>{error}</span><button aria-label="Закрыть сообщение" onClick={() => setError('')}><X size={16} /></button></div>}
    {notice && <div className="student-alert success" role="status"><Check size={15} /><span>{notice}</span><button aria-label="Закрыть сообщение" onClick={() => setNotice('')}><X size={16} /></button></div>}

    {!authenticated ? <>
      <section className="student-hero unauthenticated" data-testid="state-student-unauthenticated">
        <div className="hero-copy">
          <div className="student-eyebrow">ОмскДвиж · личный кабинет</div>
          <h1>Ваше движение.<br /><span>Ваш кабинет.</span></h1>
          <p>Расписание открыто для просмотра. Личные записи появятся после подтверждённого входа.</p>
          <div className="login-guidance"><ShieldCheck size={18} /><div><strong>Только проверенный вход</strong><span>Мы не просим пароль и не показываем данные других учеников.</span></div></div>
          {!telegramAvailable && !vkAvailable && <div className="student-inline-note">Вход через Telegram и VK не настроен; интеграции оставлены отключёнными.</div>}
        </div>
        <div className="hero-mark" aria-hidden="true"><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="mark-core"><Dumbbell size={45} strokeWidth={1.6} /></div><span className="mark-index">01 / MOVE</span></div>
        <div className="public-preview"><span className="public-tag">Открыто для всех</span><h2>Студия рядом, движение внутри</h2><p>Танцы, фитнес, единоборства и бассейн — выберите филиал, направление и тренера.</p></div>
      </section>
      <section className="student-panel schedule-panel public-schedule" aria-label="Публичное расписание">
        <SectionTitle kicker="Расписание студии" title="Ближайшие занятия" icon={<CalendarDays size={17} />} />
        <ScheduleFilters classes={allPublicClasses} branch={branchFilter} direction={directionFilter} trainer={trainerFilter} onBranch={setBranchFilter} onDirection={setDirectionFilter} onTrainer={setTrainerFilter} />
        <ScheduleError query={schedule} />
        {schedule.isLoading ? <PortalSkeleton /> : publicClasses.length ? <div className="student-class-list">{publicClasses.map((item) => <ClassCard key={item.id} item={item} linked={false} canTrial={false} busy={false} onBook={() => undefined} onCancel={() => undefined} />)}</div> : !schedule.isError && <EmptySchedule />}
      </section>
    </> : <section className="student-content">
      <div className="portal-heading">
        <div><div className="student-eyebrow">Кабинет ученика · {session.data?.provider === 'vk' ? 'ВКонтакте' : 'Telegram'}</div><h1 data-testid="text-student-session-name">Рады видеть, {sessionName.split(' ')[0]}</h1><p>Всё важное для ваших занятий — здесь.</p></div>
        <button className="student-button quiet logout" onClick={handleLogout} disabled={logout.isPending} data-testid="button-student-logout"><LogOut size={15} />{logout.isPending ? 'Выходим…' : 'Выйти'}</button>
      </div>
      {(profile.isLoading || (Boolean(profile.data) && !profileMatchesIdentity)) && <PortalSkeleton />}
      {profile.isError && <div className="student-panel portal-feedback"><h2>Профиль пока не загрузился</h2><p>{errorLabel(profile.error)}</p><button className="student-button primary" onClick={() => void profile.refetch()}>Загрузить снова</button></div>}
      {!profile.isLoading && !profile.isError && profileMatchesIdentity && !linked && <div className="unlinked-layout">
        <section className="student-panel unlinked-card"><div className="student-iconbox"><UserRound /></div><span className="status-label">Вход подтверждён</span><h2>Найдём ваш профиль</h2><p>Аккаунт подтверждён{session.data?.username ? ` как @${session.data.username}` : ''}, но пока не связан с карточкой ученика. Покажем только публичные занятия и поможем запросить пробное.</p><div className="privacy-line"><ShieldCheck size={16} />Связать профиль поможет администратор студии.</div><button className="student-button quiet" onClick={handleLogout} disabled={logout.isPending}><LogOut size={15} />Выйти</button></section>
        <section className="student-panel schedule-panel"><SectionTitle kicker="Выберите направление" title="Ближайшие занятия" icon={<CalendarDays size={17} />} />
          <ScheduleFilters classes={allPublicClasses} branch={branchFilter} direction={directionFilter} trainer={trainerFilter} onBranch={setBranchFilter} onDirection={setDirectionFilter} onTrainer={setTrainerFilter} />
          <ScheduleError query={schedule} />
          {schedule.isLoading ? <PortalSkeleton /> : publicClasses.length ? <div className="student-class-list">{publicClasses.map((item) => <ClassCard key={item.id} item={item} linked={false} canTrial busy={trial.isPending} onBook={() => setShowTrial(item.id)} onCancel={() => undefined} />)}</div> : !schedule.isError && <EmptySchedule />}
          {trialSent && <div className="student-inline-note">Пробная заявка принята со статусом «{trialSent === 'pending' ? 'ожидает ответа' : trialSent}».</div>}
        </section>
      </div>}
      {linked && member && <div className="linked-layout">
        <section className="student-membership" data-testid={`card-student-membership-${member.id}`}>
          <div className="member-upper"><span className="membership-overline">Ваш абонемент</span><span className={`member-status ${membershipStatusLabel === 'Активен' ? '' : 'member-status-inactive'}`}><span />{membershipStatusLabel}</span></div>
          <h2>{member.childName ? member.childName : member.name}</h2>
          {member.childName && <p className="parent-name">Абонемент оформлен на {member.name}</p>}
          <p className="membership-plan">{member.plan} <span>·</span> {member.branch}</p>
          <div className="remaining-count"><strong data-testid="value-student-membership-remaining">{member.remaining}</strong><span>из {member.total} занятий<br />осталось</span></div>
          <div className="membership-meta"><span>Действует до <strong>{dateLabel(member.expires)}</strong></span><span>Заморозка <strong>{member.freezeDaysLeft} дн.</strong></span></div>
          <div className="member-actions"><button className="student-button lime" onClick={doFreeze} disabled={freeze.isPending || !canRequestFreeze || lastFreeze?.status === 'pending'} data-testid="button-request-student-freeze">{freeze.isPending ? 'Отправляем…' : lastFreeze?.status === 'pending' ? 'Ожидает решения' : <><Snowflake size={15} />Запросить заморозку</>}</button>
            <select aria-label="Дней заморозки" value={freezeDays} onChange={(event) => setFreezeDays(event.target.value)} className="freeze-select" disabled={!canRequestFreeze || lastFreeze?.status === 'pending'} data-testid="select-student-freeze-days">{Array.from({ length: Math.min(14, member.freezeDaysLeft) }, (_, index) => index + 1).map((day) => <option value={day} key={day}>{day} дн.</option>)}</select>
          </div>
          {lastFreeze && <div className="freeze-pending" data-testid="status-student-freeze-request"><Clock3 size={14} /><span>{lastFreeze.status === 'pending' ? `Запрос на ${lastFreeze.days} дн. ожидает подтверждения сотрудника.` : `Статус запроса на ${lastFreeze.days} дн.: ${lastFreeze.status}.`}</span></div>}
        </section>
        <section className="student-panel qr-panel"><SectionTitle kicker="Для вашего профиля" title="Код абонемента" icon={<Ticket size={17} />} /><div className="member-qr" data-testid="qr-student-membership">{studentQr.data?.payload ? <QRCodeSVG value={studentQr.data.payload} size={154} level="M" includeMargin fgColor="#252652" /> : <span className="qr-status">{studentQr.isError ? errorLabel(studentQr.error) : 'Обновляем подписанный QR…'}</span>}</div><div className="qr-member-name" data-testid="text-student-membership-id">{member.membershipId}</div><p>{studentQr.data?.expiresAt ? `Подписанный код обновляется автоматически; текущий действует до ${new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(studentQr.data.expiresAt))}.` : 'Для QR-пропуска нужен действующий оплаченный абонемент.'}</p></section>
        <section className="student-panel schedule-panel linked-schedule"><SectionTitle kicker="Ваш следующий шаг" title="Расписание занятий" icon={<CalendarDays size={17} />} /><ScheduleError query={schedule} />
          <ScheduleFilters classes={allPublicClasses} branch={branchFilter} direction={directionFilter} trainer={trainerFilter} onBranch={setBranchFilter} onDirection={setDirectionFilter} onTrainer={setTrainerFilter} />
          {!memberCanBook && <div className="student-inline-note">Для новой записи нужен действующий абонемент с подтверждённой оплатой.</div>}
          {schedule.isLoading ? <PortalSkeleton /> : publicClasses.length ? <div className="student-class-list">{publicClasses.map((item) => <ClassCard key={item.id} item={item} linked canBook={memberCanBook} onBook={() => doBook(item.id)} busy={book.isPending || cancel.isPending} onCancel={() => item.myBooking && doCancel(item.myBooking.id)} />)}</div> : !schedule.isError && <EmptySchedule />}
        </section>
        <aside className="student-side-note"><div className="side-note-number">OD / 03</div><h3>Движение — это привычка, а не повод ждать понедельника.</h3><p>Если планы изменились, отмените запись заранее — место достанется следующему.</p><div className="side-rule" /><span>Омск · два филиала</span></aside>
      </div>}
    </section>}
    <footer className="student-footer"><span>ОмскДвиж</span><span>Двигайся в своём ритме</span><Link href="/" className="student-footer-link">Сотрудникам</Link></footer>
    {showTrial && <div className="student-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowTrial(null); }}>
      <section className="student-modal" role="dialog" aria-modal="true" aria-labelledby="trial-title"><button className="modal-close" onClick={() => setShowTrial(null)} aria-label="Закрыть"><X size={18} /></button><div className="student-eyebrow">Первое занятие</div><h2 id="trial-title">Запросить пробное</h2><p>Оставьте телефон, если хотите, чтобы команда студии связалась с вами. Отправка заявки не является оплатой или подтверждением записи.</p><label htmlFor="trial-phone">Телефон <span>необязательно</span></label><input id="trial-phone" type="tel" minLength={7} maxLength={40} value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+7 900 000-00-00" data-testid="input-trial-phone" /><div className="modal-actions"><button className="student-button quiet" onClick={() => setShowTrial(null)} data-testid="button-cancel-trial">Отмена</button><button className="student-button primary" onClick={() => doTrial(showTrial)} disabled={trial.isPending || (phone.trim().length > 0 && phone.trim().length < 7)} data-testid="button-submit-trial">{trial.isPending ? 'Отправляем…' : 'Отправить заявку'}<ArrowRight size={15} /></button></div></section>
    </div>}
  </main>;
}

function Brand() {
  return <Link href="/" className="student-brand" aria-label="ОмскДвиж — на главную"><span className="student-brand-mark"><Dumbbell size={18} /></span><span><strong>ОмскДвиж</strong><small>Студия движения</small></span></Link>;
}

function SectionTitle({ kicker, title, icon }: { kicker: string; title: string; icon: ReactNode }) {
  return <div className="student-section-title"><div><span>{kicker}</span><h2>{title}</h2></div><div className="student-section-icon">{icon}</div></div>;
}

function ScheduleError({ query }: { query: ReturnType<typeof useGetOsmkdvizhStudentSchedule> }) {
  if (!query.isError) return null;
  return <div className="student-query-error" role="alert"><span>{errorLabel(query.error)}</span><button className="student-button quiet" onClick={() => void query.refetch()}>Повторить</button></div>;
}

function ScheduleFilters({
  classes,
  branch,
  direction,
  trainer,
  onBranch,
  onDirection,
  onTrainer,
}: {
  classes: OsmkdvizhPublicClass[];
  branch: string;
  direction: string;
  trainer: string;
  onBranch: (value: string) => void;
  onDirection: (value: string) => void;
  onTrainer: (value: string) => void;
}) {
  const branches = Array.from(new Set(classes.map((item) => item.branch))).sort();
  const directions = Array.from(new Set(classes.map((item) => item.type))).sort();
  const trainers = Array.from(new Set(classes.map((item) => item.trainer))).sort();
  return <div className="student-schedule-filters" aria-label="Фильтры расписания">
    <label>Филиал<select aria-label="Фильтр филиала" value={branch} onChange={(event) => onBranch(event.target.value)}><option>Все филиалы</option>{branches.map((item) => <option key={item}>{item}</option>)}</select></label>
    <label>Направление<select aria-label="Фильтр направления" value={direction} onChange={(event) => onDirection(event.target.value)}><option>Все направления</option>{directions.map((item) => <option key={item}>{item}</option>)}</select></label>
    <label>Тренер<select aria-label="Фильтр тренера" value={trainer} onChange={(event) => onTrainer(event.target.value)}><option>Все тренеры</option>{trainers.map((item) => <option key={item}>{item}</option>)}</select></label>
  </div>;
}

function ClassCard({ item, linked, canBook = true, canTrial = true, busy, onBook, onCancel }: { item: OsmkdvizhPublicClass; linked: boolean; canBook?: boolean; canTrial?: boolean; busy: boolean; onBook: () => void; onCancel: () => void }) {
  const booking = item.myBooking;
  const activeBooking = booking?.status === 'booked' || booking?.status === 'waitlist';
  return <article className="student-class" data-testid={`student-class-${item.id}`}>
    <div className="class-datebox"><strong>{item.time}</strong><span>{dateLabel(item.day)}</span></div>
    <div className="student-class-main"><div className="student-class-type">{item.type}</div><h3>{item.title}</h3><div className="student-class-details"><span><UserRound size={13} />{item.trainer}</span><span><MapPin size={13} />{item.branch}</span></div></div>
    <div className="student-class-action">{activeBooking ? <><span className={`booking-state ${booking?.status === 'waitlist' ? 'waiting' : ''}`} data-testid={`status-student-booking-${item.id}`}>{booking?.status === 'waitlist' ? 'Лист ожидания' : 'Вы записаны'}</span>{linked && <button className="text-action" onClick={onCancel} disabled={busy} data-testid={`button-cancel-student-booking-${booking.id}`}>Отменить</button>}</> : linked ? canBook ? <><span className="available-seats">{item.availableSeats > 0 ? `Мест: ${item.availableSeats}` : `Очередь: ${item.waitlistCount}`}</span><button className="student-button compact primary" onClick={onBook} disabled={busy} data-testid={`button-book-student-class-${item.id}`}>{item.availableSeats > 0 ? 'Записаться' : 'В очередь'}</button></> : <span className="available-seats">Запись недоступна</span> : canTrial ? <button className="student-button compact primary" onClick={onBook} disabled={busy} data-testid={`button-trial-student-class-${item.id}`}>Пробное <ChevronRight size={14} /></button> : <span className="available-seats">Для заявки нужен вход</span>}</div>
  </article>;
}

function EmptySchedule() {
  return <div className="student-empty"><CalendarDays size={25} /><strong>Расписание появится здесь</strong><span>Проверьте страницу немного позже.</span></div>;
}

function PortalSkeleton() {
  return <div className="portal-skeletons" aria-label="Загрузка данных"><div /><div /><div /></div>;
}
