import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from '@tanstack/react-query';
import {
  getGetOsmkdvizhMemberQrQueryKey,
  getGetOsmkdvizhSessionQueryKey,
  getGetOsmkdvizhStateQueryKey,
  useBookOsmkdvizhClass,
  useCancelOsmkdvizhBooking,
  useCheckinOsmkdvizhQr,
  useDecideOsmkdvizhFreezeRequest,
  useDecideOsmkdvizhMembershipPayment,
  useDecideOsmkdvizhTrialRequest,
  useFreezeOsmkdvizhMembership,
  useGetOsmkdvizhConfig,
  useGetOsmkdvizhMemberQr,
  useGetOsmkdvizhSession,
  useGetOsmkdvizhState,
  useLoginOsmkdvizhStaff,
  useLogoutOsmkdvizhStaff,
  useRecordOsmkdvizhAttendance,
  useSellOsmkdvizhMembership,
} from '@workspace/api-client-react';
import {
  Activity, ArrowDownRight, ArrowUpRight, CalendarDays, Check, CheckCircle2,
  ChevronDown, Clock3, Dumbbell, MapPin, Plus, QrCode, ShieldCheck, Ticket,
  Users, Wallet, X, UserRound, CircleAlert, Building2, ChartNoAxesCombined,
  BadgeCheck, CalendarClock, ScanLine, UserPlus, HeartHandshake, Trophy,
  CircleHelp, Snowflake, ClipboardList, LogOut, LockKeyhole,
  Copy, Download,
} from 'lucide-react';
import { Link, Route, Switch, Router as WouterRouter } from 'wouter';
import NotFound from '@/pages/not-found';
import { StudentPortal } from './StudentPortal';
import { MemberPrint } from './MemberPrint';
import { QrCameraScanner } from './QrCameraScanner';
import './index.css';

type Role = 'student' | 'trainer' | 'reception' | 'owner';
type BookingStatus = 'booked' | 'waitlist' | 'attended' | 'no_show' | 'cancelled';
type AttendanceStatus = 'pending' | 'attended' | 'no-show';
type Member = {
  id: string; name: string; initials: string; phone: string; plan: string;
  remaining: number; total: number; expires: string; branch: string;
  membershipId?: string | null; freezeDaysLeft?: number;
  lastVisitAt?: string | null; createdAt?: string;
};
type StudioClass = {
  id: string; title: string; type: string; day: string; time: string; duration: number;
  branch: string; room: string; trainer: string; capacity: number; level: string;
  trainerBaseRate?: number; trainerPerStudentBonus?: number;
};
type Booking = { id: string; classId: string; memberId: string; status: BookingStatus; created: number };
type Attendance = { id: string; classId: string; memberId: string; status: AttendanceStatus; deducted: boolean };
type Sale = { id: string; memberId: string; plan: string; price: number; date: string; direction: string; paymentStatus?: 'pending' | 'confirmed' | 'rejected' };
type TrialRequest = {
  id: string; classId: string; studentName: string; phone: string | null;
  classTitle: string; startsAt: string; requestedAt: string;
  provider: 'telegram' | 'vk'; status: 'pending' | 'contacted' | 'closed';
};
type DemoData = {
  members: Member[]; classes: StudioClass[]; bookings: Booking[];
  attendance: Attendance[]; sales: Sale[];
  freezeRequests: { id: string; memberId: string; days: number; date: string; status?: 'pending' | 'approved' | 'rejected' }[];
  trialRequests: TrialRequest[];
};

const queryClient = new QueryClient();
const STORE_KEY = 'omskdvizh-stage1-demo-v1';
const branches = ['Все филиалы', 'Центр · Ленина, 20', 'Левый берег · 70 лет Октября, 14'];
const typeOptions = ['Все направления', 'Танцы', 'Фитнес', 'Единоборства', 'Бассейн'];
const plans = [
  { name: '8 занятий', count: 8, price: 4200, days: 45 },
  { name: '12 занятий', count: 12, price: 5700, days: 60 },
  { name: 'Безлимит · 30 дней', count: 30, price: 7600, days: 30 },
];

const toISO = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const omskDateKey = (date: Date) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Omsk', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};
const todayISO = () => omskDateKey(new Date());
const shiftDate = (day: string, by: number) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + by); return toISO(d); };
const money = (n: number) => new Intl.NumberFormat('ru-RU').format(n) + ' ₽';
const shortDate = (iso: string) => new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(new Date(`${iso}T12:00:00`));
const weekdayLabel = (iso: string) => new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${iso}T12:00:00`));
const dayDistance = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
const visitDay = (member: Member) => member.lastVisitAt ? omskDateKey(new Date(member.lastVisitAt)) : member.createdAt ? omskDateKey(new Date(member.createdAt)) : null;
const retentionReason = (member: Member) => {
  const expiryDays = dayDistance(todayISO(), member.expires);
  const lastVisit = visitDay(member);
  const daysSinceVisit = lastVisit ? dayDistance(lastVisit, todayISO()) : null;
  if (member.remaining <= 1) return `Осталось занятий: ${member.remaining}`;
  if (expiryDays < 0) return `Абонемент завершился ${Math.abs(expiryDays)} дн. назад`;
  if (expiryDays <= 10) return `До окончания абонемента ${expiryDays} дн.`;
  if (daysSinceVisit !== null && daysSinceVisit > 10) return `Нет посещений ${daysSinceVisit} дн.`;
  return 'Плановый контакт';
};

function seedData(): DemoData {
  const today = todayISO();
  const date = (offset: number) => shiftDate(today, offset);
  const classes: StudioClass[] = [
    { id: 'c1', title: 'High heels · база', type: 'Танцы', day: date(0), time: '10:00', duration: 60, branch: branches[1], room: 'Зал «Импульс»', trainer: 'Мария Соколова', capacity: 12, level: 'Начальный' },
    { id: 'c2', title: 'Функциональный круг', type: 'Фитнес', day: date(0), time: '12:30', duration: 55, branch: branches[2], room: 'Зал 2', trainer: 'Илья Орлов', capacity: 10, level: 'Любой уровень' },
    { id: 'c3', title: 'Тхэквондо · дети 7–10', type: 'Единоборства', day: date(0), time: '16:00', duration: 60, branch: branches[1], room: 'Додзё', trainer: 'Илья Орлов', capacity: 14, level: 'Детская группа' },
    { id: 'c4', title: 'Свободное плавание', type: 'Бассейн', day: date(0), time: '18:30', duration: 45, branch: branches[2], room: 'Большая чаша', trainer: 'Анна Миронова', capacity: 8, level: 'Любой уровень' },
    { id: 'c5', title: 'Jazz funk', type: 'Танцы', day: date(1), time: '18:00', duration: 60, branch: branches[1], room: 'Зал «Импульс»', trainer: 'Мария Соколова', capacity: 12, level: 'Средний' },
    { id: 'c6', title: 'Силовая 45', type: 'Фитнес', day: date(1), time: '19:15', duration: 45, branch: branches[2], room: 'Зал 2', trainer: 'Илья Орлов', capacity: 10, level: 'Любой уровень' },
    { id: 'c7', title: 'Аква-старт', type: 'Бассейн', day: date(2), time: '09:00', duration: 45, branch: branches[2], room: 'Большая чаша', trainer: 'Анна Миронова', capacity: 8, level: 'Начальный' },
    { id: 'c8', title: 'Танцевальная растяжка', type: 'Танцы', day: date(2), time: '19:00', duration: 55, branch: branches[1], room: 'Зал «Импульс»', trainer: 'Мария Соколова', capacity: 12, level: 'Любой уровень' },
    { id: 'c9', title: 'Бокс · техника', type: 'Единоборства', day: date(3), time: '18:30', duration: 60, branch: branches[1], room: 'Додзё', trainer: 'Илья Орлов', capacity: 10, level: 'Средний' },
    { id: 'c10', title: 'Пилатес', type: 'Фитнес', day: date(4), time: '11:00', duration: 55, branch: branches[2], room: 'Зал 2', trainer: 'Анна Миронова', capacity: 9, level: 'Любой уровень' },
    { id: 'c11', title: 'Contemporary', type: 'Танцы', day: date(5), time: '17:30', duration: 60, branch: branches[1], room: 'Зал «Импульс»', trainer: 'Мария Соколова', capacity: 12, level: 'Средний' },
    { id: 'c12', title: 'Здоровая спина', type: 'Фитнес', day: date(1), time: '20:15', duration: 50, branch: branches[2], room: 'Зал 2', trainer: 'Анна Миронова', capacity: 2, level: 'Любой уровень' },
  ];
  const members: Member[] = [
    { id: 'm1', name: 'Алина Воронцова', initials: 'АВ', phone: '+7 913 640-28-16', plan: '12 занятий', remaining: 5, total: 12, expires: date(19), branch: branches[1], lastVisitAt: new Date(`${date(-2)}T12:00:00`).toISOString(), createdAt: new Date(`${date(-44)}T12:00:00`).toISOString() },
    { id: 'm2', name: 'Егор Лебедев', initials: 'ЕЛ', phone: '+7 908 113-47-21', plan: '8 занятий', remaining: 1, total: 8, expires: date(5), branch: branches[1], lastVisitAt: new Date(`${date(-13)}T12:00:00`).toISOString(), createdAt: new Date(`${date(-42)}T12:00:00`).toISOString() },
    { id: 'm3', name: 'Полина Яковлева', initials: 'ПЯ', phone: '+7 913 001-56-83', plan: '12 занятий', remaining: 7, total: 12, expires: date(28), branch: branches[2], lastVisitAt: new Date(`${date(-4)}T12:00:00`).toISOString(), createdAt: new Date(`${date(-39)}T12:00:00`).toISOString() },
    { id: 'm4', name: 'Матвей Козлов', initials: 'МК', phone: '+7 904 673-20-14', plan: '8 занятий', remaining: 6, total: 8, expires: date(2), branch: branches[1], lastVisitAt: new Date(`${date(-1)}T12:00:00`).toISOString(), createdAt: new Date(`${date(-35)}T12:00:00`).toISOString() },
    { id: 'm5', name: 'София Макарова', initials: 'СМ', phone: '+7 913 770-49-08', plan: 'Безлимит · 30 дней', remaining: 18, total: 30, expires: date(23), branch: branches[2], lastVisitAt: new Date(`${date(-18)}T12:00:00`).toISOString(), createdAt: new Date(`${date(-50)}T12:00:00`).toISOString() },
    { id: 'm6', name: 'Тимур Ким', initials: 'ТК', phone: '+7 923 381-05-17', plan: '12 занятий', remaining: 0, total: 12, expires: date(-3), branch: branches[1], lastVisitAt: new Date(`${date(-20)}T12:00:00`).toISOString(), createdAt: new Date(`${date(-65)}T12:00:00`).toISOString() },
    { id: 'm7', name: 'Дарья Белова', initials: 'ДБ', phone: '+7 913 255-71-09', plan: '8 занятий', remaining: 2, total: 8, expires: date(16), branch: branches[2], lastVisitAt: new Date(`${date(-12)}T12:00:00`).toISOString(), createdAt: new Date(`${date(-40)}T12:00:00`).toISOString() },
  ];
  const bookings: Booking[] = [
    { id: 'b1', classId: 'c1', memberId: 'm1', status: 'booked', created: 1 },
    { id: 'b2', classId: 'c1', memberId: 'm2', status: 'booked', created: 2 },
    { id: 'b3', classId: 'c1', memberId: 'm3', status: 'booked', created: 3 },
    { id: 'b4', classId: 'c2', memberId: 'm4', status: 'booked', created: 4 },
    { id: 'b5', classId: 'c2', memberId: 'm5', status: 'booked', created: 5 },
    { id: 'b6', classId: 'c3', memberId: 'm3', status: 'booked', created: 6 },
    { id: 'b7', classId: 'c3', memberId: 'm2', status: 'booked', created: 7 },
    { id: 'b8', classId: 'c4', memberId: 'm7', status: 'booked', created: 8 },
    { id: 'b9', classId: 'c5', memberId: 'm1', status: 'booked', created: 9 },
    { id: 'b10', classId: 'c5', memberId: 'm5', status: 'booked', created: 10 },
    { id: 'b11', classId: 'c6', memberId: 'm4', status: 'booked', created: 11 },
    { id: 'b12', classId: 'c6', memberId: 'm7', status: 'booked', created: 12 },
    { id: 'b13', classId: 'c7', memberId: 'm5', status: 'booked', created: 13 },
    { id: 'b14', classId: 'c8', memberId: 'm1', status: 'booked', created: 14 },
    { id: 'b15', classId: 'c12', memberId: 'm2', status: 'booked', created: 15 },
    { id: 'b16', classId: 'c12', memberId: 'm3', status: 'booked', created: 16 },
    { id: 'b17', classId: 'c12', memberId: 'm4', status: 'waitlist', created: 17 },
  ];
  const attendance: Attendance[] = [
    { id: 'a1', classId: 'c1', memberId: 'm1', status: 'pending', deducted: false },
    { id: 'a2', classId: 'c1', memberId: 'm2', status: 'pending', deducted: false },
    { id: 'a3', classId: 'c1', memberId: 'm3', status: 'pending', deducted: false },
    { id: 'a4', classId: 'c2', memberId: 'm4', status: 'pending', deducted: false },
    { id: 'a5', classId: 'c2', memberId: 'm5', status: 'pending', deducted: false },
    { id: 'a6', classId: 'c3', memberId: 'm3', status: 'pending', deducted: false },
    { id: 'a7', classId: 'c3', memberId: 'm2', status: 'pending', deducted: false },
    { id: 'a8', classId: 'c4', memberId: 'm7', status: 'pending', deducted: false },
  ];
  const sales: Sale[] = [
    { id: 's1', memberId: 'm1', plan: '12 занятий', price: 5700, date: date(-8), direction: 'Танцы' },
    { id: 's2', memberId: 'm2', plan: '8 занятий', price: 4200, date: date(-5), direction: 'Единоборства' },
    { id: 's3', memberId: 'm3', plan: '12 занятий', price: 5700, date: date(-3), direction: 'Фитнес' },
    { id: 's4', memberId: 'm4', plan: '8 занятий', price: 4200, date: date(-2), direction: 'Единоборства' },
    { id: 's5', memberId: 'm5', plan: 'Безлимит · 30 дней', price: 7600, date: date(-1), direction: 'Бассейн' },
    { id: 's6', memberId: 'm7', plan: '8 занятий', price: 4200, date: date(-11), direction: 'Фитнес' },
  ];
  return { members, classes, bookings, attendance, sales, freezeRequests: [], trialRequests: [] };
}

function loadData(): DemoData {
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as DemoData;
      if (parsed.members?.length && parsed.classes?.length && parsed.bookings && parsed.attendance && parsed.sales) {
        return {
          ...parsed,
          freezeRequests: parsed.freezeRequests ?? [],
          trialRequests: parsed.trialRequests ?? [],
        };
      }
    }
  } catch { /* A malformed local demo is replaced with fresh sample records. */ }
  return seedData();
}

const roleLabel: Record<Role, string> = {
  student: 'Ученик / родитель', trainer: 'Тренер', reception: 'Ресепшен', owner: 'Владелец',
};

function Dashboard() {
  const apiQueryClient = useQueryClient();
  const [data, setData] = useState<DemoData>(loadData);
  const [role, setRole] = useState<Role>('student');
  const [toast, setToast] = useState('');
  const [dialog, setDialog] = useState<'freeze' | 'sale' | 'checkin' | 'login' | null>(null);
  const [pendingRole, setPendingRole] = useState<Role | null>(null);
  const [staffPassword, setStaffPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [branchFilter, setBranchFilter] = useState('Все филиалы');
  const [typeFilter, setTypeFilter] = useState('Все направления');
  const [trainerFilter, setTrainerFilter] = useState('Все тренеры');
  const [weekOffset, setWeekOffset] = useState(0);
  const [freezeDays, setFreezeDays] = useState('7');
  const [selectedPlan, setSelectedPlan] = useState('12 занятий');
  const [memberName, setMemberName] = useState('');
  const [memberPhone, setMemberPhone] = useState('');
  const [saleBranch, setSaleBranch] = useState(branches[1]);
  const [saleDirection, setSaleDirection] = useState('Танцы');
  const [checkinMember, setCheckinMember] = useState('m1');
  const [checkinClass, setCheckinClass] = useState('c1');
  const [qrTick, setQrTick] = useState(Math.floor(Date.now() / 30000));
  const configQuery = useGetOsmkdvizhConfig({
    query: { retry: false, staleTime: 30000 },
  });
  const databaseMode = Boolean(configQuery.data?.databaseEnabled);
  const sessionQuery = useGetOsmkdvizhSession({
    query: {
      enabled: databaseMode,
      queryKey: getGetOsmkdvizhSessionQueryKey(),
      retry: false,
      staleTime: 0,
    },
  });
  const staffAuthenticated = Boolean(sessionQuery.data?.authenticated);
  const serverStateQuery = useGetOsmkdvizhState({
    query: {
      enabled: databaseMode && staffAuthenticated,
      queryKey: getGetOsmkdvizhStateQueryKey(),
      retry: false,
      refetchOnWindowFocus: true,
      staleTime: 0,
    },
  });
  const loginMutation = useLoginOsmkdvizhStaff();
  const logoutMutation = useLogoutOsmkdvizhStaff();
  const bookMutation = useBookOsmkdvizhClass();
  const cancelMutation = useCancelOsmkdvizhBooking();
  const attendanceMutation = useRecordOsmkdvizhAttendance();
  const qrCheckinMutation = useCheckinOsmkdvizhQr();
  const saleMutation = useSellOsmkdvizhMembership();
  const freezeMutation = useFreezeOsmkdvizhMembership();
  const paymentDecisionMutation = useDecideOsmkdvizhMembershipPayment();
  const freezeDecisionMutation = useDecideOsmkdvizhFreezeRequest();
  const trialDecisionMutation = useDecideOsmkdvizhTrialRequest();
  const currentMember = data.members.find((m) => m.id === 'm1') || data.members[0];
  const serverStateReady = Boolean(serverStateQuery.data);
  const currentQrQuery = useGetOsmkdvizhMemberQr(currentMember?.id ?? '', {
    query: {
      enabled: databaseMode && staffAuthenticated && serverStateReady && role === 'student' && Boolean(currentMember?.id),
      queryKey: getGetOsmkdvizhMemberQrQueryKey(currentMember?.id ?? ''),
      retry: false,
      refetchInterval: 15000,
    },
  });
  useEffect(() => {
    if (!databaseMode || !staffAuthenticated) {
      localStorage.setItem(STORE_KEY, JSON.stringify(data));
    }
  }, [data, databaseMode, staffAuthenticated]);
  useEffect(() => {
    if (serverStateQuery.data) setData(serverStateQuery.data);
  }, [serverStateQuery.data]);
  useEffect(() => {
    if (serverStateQuery.data?.members.length && !serverStateQuery.data.members.some((member) => member.id === checkinMember)) {
      setCheckinMember(serverStateQuery.data.members[0].id);
    }
    if (serverStateQuery.data?.classes.length && !serverStateQuery.data.classes.some((studioClass) => studioClass.id === checkinClass)) {
      setCheckinClass(serverStateQuery.data.classes[0].id);
    }
  }, [serverStateQuery.data, checkinMember, checkinClass]);
  useEffect(() => {
    if (databaseMode && role !== 'student' && !staffAuthenticated) {
      setPendingRole(role);
      setRole('student');
      setDialog('login');
    }
  }, [databaseMode, role, staffAuthenticated]);
  useEffect(() => { const timer = window.setInterval(() => setQrTick(Math.floor(Date.now() / 30000)), 5000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const notify = (message: string) => setToast(message);
  const explainApiError = (error: unknown): string => {
    if (error && typeof error === 'object' && 'data' in error) {
      const response = (error as { data?: { error?: unknown } }).data;
      if (typeof response?.error === 'string') return response.error;
    }
    return error instanceof Error ? error.message : 'Не удалось выполнить действие.';
  };
  const refreshServerState = () => {
    void apiQueryClient.invalidateQueries({ queryKey: getGetOsmkdvizhStateQueryKey() });
  };
  const selectRole = (nextRole: Role) => {
    if (databaseMode && nextRole !== 'student' && !staffAuthenticated) {
      setPendingRole(nextRole);
      setAuthError('');
      setDialog('login');
      return;
    }
    setRole(nextRole);
  };
  const loginStaff = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthError('');
    loginMutation.mutate({ data: { password: staffPassword } }, {
      onSuccess: (session) => {
        apiQueryClient.setQueryData(getGetOsmkdvizhSessionQueryKey(), session);
        setStaffPassword('');
        setDialog(null);
        setRole(pendingRole ?? 'reception');
        setPendingRole(null);
        refreshServerState();
        notify('Вход выполнен · данные загружаются из PostgreSQL');
      },
      onError: (error) => setAuthError(explainApiError(error)),
    });
  };
  const logoutStaff = () => {
    logoutMutation.mutate(undefined, {
      onSuccess: () => {
        apiQueryClient.setQueryData(getGetOsmkdvizhSessionQueryKey(), {
          authenticated: false,
          expiresAt: null,
        });
        apiQueryClient.removeQueries({ queryKey: getGetOsmkdvizhStateQueryKey() });
        setData(loadData());
        setRole('student');
        notify('Сеанс сотрудника завершён');
      },
      onError: (error) => notify(explainApiError(error)),
    });
  };
  const memberById = (id: string) => data.members.find((m) => m.id === id);
  const classById = (id: string) => data.classes.find((c) => c.id === id);
  const bookingsFor = (classId: string) => data.bookings.filter((b) => b.classId === classId && (b.status === 'booked' || b.status === 'waitlist'));
  const availableSeatCount = (c: StudioClass) => Math.max(0, c.capacity - bookingsFor(c.id).filter((b) => b.status === 'booked').length);
  const myBooking = (classId: string) => data.bookings.find((b) => b.classId === classId && b.memberId === currentMember.id && (b.status === 'booked' || b.status === 'waitlist'));
  const myFinishedBooking = (classId: string) => data.bookings.find((b) => b.classId === classId && b.memberId === currentMember.id && (b.status === 'attended' || b.status === 'no_show'));

  const filteredClasses = useMemo(() => data.classes
    .filter((c) => c.day >= shiftDate(todayISO(), weekOffset))
    .filter((c) => branchFilter === 'Все филиалы' || c.branch === branchFilter)
    .filter((c) => typeFilter === 'Все направления' || c.type === typeFilter)
    .filter((c) => trainerFilter === 'Все тренеры' || c.trainer === trainerFilter)
    .sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time)), [data.classes, branchFilter, typeFilter, trainerFilter, weekOffset]);

  const updateAttendance = (attendanceId: string, status: AttendanceStatus) => {
    const record = data.attendance.find((a) => a.id === attendanceId);
    if (!record || record.status !== 'pending') return;
    if (databaseMode && staffAuthenticated) {
      const serverStatus = status === 'no-show' ? 'no_show' : 'attended';
      attendanceMutation.mutate({ data: { classId: record.classId, memberId: record.memberId, status: serverStatus } }, {
        onSuccess: (result) => {
          refreshServerState();
          notify(result.replayed ? 'Посещение уже обработано · повторного списания нет' : status === 'attended' ? 'Посещение отмечено · занятие списано' : 'Отмечен пропуск');
        },
        onError: (error) => notify(explainApiError(error)),
      });
      return;
    }
    const nextAttendance = data.attendance.map((a) => a.id === attendanceId ? { ...a, status, deducted: status === 'attended' } : a);
    const nextMembers = status === 'attended' ? data.members.map((m) => m.id === record.memberId ? { ...m, remaining: Math.max(0, m.remaining - 1) } : m) : data.members;
    setData({ ...data, attendance: nextAttendance, members: nextMembers });
    notify(status === 'attended' ? 'Посещение отмечено · занятие списано' : 'Отмечен пропуск');
  };

  const bookClass = (studioClass: StudioClass) => {
    if (currentMember.remaining < 1) { notify('На абонементе закончились занятия'); return; }
    if (myBooking(studioClass.id)) { notify('Вы уже записаны на это занятие'); return; }
    if (myFinishedBooking(studioClass.id)) { notify('Посещение этой группы уже закрыто'); return; }
    if (databaseMode && staffAuthenticated) {
      bookMutation.mutate({ data: { classId: studioClass.id, memberId: currentMember.id } }, {
        onSuccess: (result) => {
          refreshServerState();
          notify(result.booking.status === 'booked' ? 'Место за вами · запись сохранена' : 'Вы добавлены в лист ожидания');
        },
        onError: (error) => notify(explainApiError(error)),
      });
      return;
    }
    const status: BookingStatus = availableSeatCount(studioClass) > 0 ? 'booked' : 'waitlist';
    const booking: Booking = { id: `b-${Date.now()}`, classId: studioClass.id, memberId: currentMember.id, status, created: Date.now() };
    setData({ ...data, bookings: [...data.bookings, booking] });
    notify(status === 'booked' ? 'Место за вами · запись подтверждена' : 'Вы в листе ожидания');
  };

  const cancelBooking = (booking: Booking) => {
    if (booking.status === 'cancelled' || booking.status === 'attended' || booking.status === 'no_show') return;
    if (databaseMode && staffAuthenticated) {
      cancelMutation.mutate({ bookingId: booking.id }, {
        onSuccess: (result) => {
          refreshServerState();
          notify(result.promotedMemberId ? 'Запись отменена · место передано следующему в очереди' : 'Запись отменена');
        },
        onError: (error) => notify(explainApiError(error)),
      });
      return;
    }
    let nextBookings = data.bookings.map((b) => b.id === booking.id ? { ...b, status: 'cancelled' as BookingStatus } : b);
    if (booking.status === 'booked') {
      const firstWaiter = nextBookings.filter((b) => b.classId === booking.classId && b.status === 'waitlist').sort((a, b) => a.created - b.created)[0];
      if (firstWaiter) nextBookings = nextBookings.map((b) => b.id === firstWaiter.id ? { ...b, status: 'booked' as BookingStatus } : b);
    }
    setData({ ...data, bookings: nextBookings });
    notify(booking.status === 'booked' ? 'Запись отменена · место передано следующему' : 'Вы вышли из листа ожидания');
  };

  const markDemoCheckin = (memberId: string) => {
    const existing = data.attendance.find((a) => a.classId === checkinClass && a.memberId === memberId);
    if (existing?.status === 'attended') { notify('Посещение уже учтено · повторного списания нет'); setDialog(null); return; }
    if (existing?.status === 'no-show') { notify('Участник уже отмечен как пропустивший занятие'); setDialog(null); return; }
    const member = memberById(memberId);
    if (!member || member.remaining < 1) { notify('На абонементе нет занятий для списания'); return; }
    const attendance = [...data.attendance];
    if (existing) attendance.splice(attendance.indexOf(existing), 1, { ...existing, status: 'attended', deducted: true });
    else attendance.push({ id: `a-${Date.now()}`, classId: checkinClass, memberId, status: 'attended', deducted: true });
    const bookings = [...data.bookings];
    const booking = bookings.find((item) => item.classId === checkinClass && item.memberId === memberId);
    if (booking) booking.status = 'attended';
    else bookings.push({ id: `walkin-${Date.now()}`, classId: checkinClass, memberId, status: 'attended', created: Date.now() });
    const members = data.members.map((item) => item.id === memberId
      ? { ...item, remaining: Math.max(0, item.remaining - 1), lastVisitAt: new Date().toISOString() }
      : item);
    setData({ ...data, attendance, bookings, members });
    setDialog(null);
    notify('QR проверен · посещение списано один раз');
  };

  const handleScannedQr = (payload: string) => {
    if (databaseMode && staffAuthenticated) {
      qrCheckinMutation.mutate({ data: { classId: checkinClass, payload } }, {
        onSuccess: (result) => {
          refreshServerState();
          setDialog(null);
          notify(result.replayed ? 'Посещение уже учтено · повторного списания нет' : 'QR-пропуск проверен · занятие списано один раз');
        },
        onError: (error) => notify(explainApiError(error)),
      });
      return;
    }
    const [prefix, mode, memberId, tickValue] = payload.split('|');
    const currentTick = Math.floor(Date.now() / 30000);
    const scannedTick = Number(tickValue);
    if (prefix !== 'OMSKDVIZH' || mode !== 'DEMO' || !Number.isInteger(scannedTick) || scannedTick < currentTick - 1 || scannedTick > currentTick) {
      notify('Демо-QR недействителен или уже истёк');
      return;
    }
    if (!memberById(memberId)) {
      notify('В демо-данных нет ученика из этого QR');
      return;
    }
    setCheckinMember(memberId);
    markDemoCheckin(memberId);
  };

  const confirmCheckin = () => {
    if (databaseMode && staffAuthenticated) {
      notify('Для отметки отсканируйте подписанный QR ученика камерой');
      return;
    }
    markDemoCheckin(checkinMember);
  };

  const applyFreeze = () => {
    const days = Number(freezeDays);
    if (!Number.isInteger(days) || days < 1 || days > 30) { notify('Выберите от 1 до 30 дней'); return; }
    if (databaseMode && staffAuthenticated) {
      if (!currentMember.membershipId) { notify('У ученика нет активного абонемента'); return; }
      freezeMutation.mutate({ membershipId: currentMember.membershipId, data: { days } }, {
        onSuccess: () => {
          refreshServerState();
          setDialog(null);
          notify(`Заморозка на ${days} дн. сохранена`);
        },
        onError: (error) => notify(explainApiError(error)),
      });
      return;
    }
    const updated = data.members.map((m) => m.id === currentMember.id ? { ...m, expires: shiftDate(m.expires, days) } : m);
    setData({ ...data, members: updated, freezeRequests: [...data.freezeRequests, { id: `fr-${Date.now()}`, memberId: currentMember.id, days, date: todayISO() }] });
    setDialog(null);
    notify(`Запрос на заморозку ${days} дн. оформлен · срок продлён`);
  };

  const sellPlan = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const plan = plans.find((p) => p.name === selectedPlan);
    const name = memberName.trim();
    if (!plan || !name || !memberPhone.trim()) return;
    if (databaseMode && staffAuthenticated) {
      saleMutation.mutate({
        data: {
          name,
          phone: memberPhone.trim(),
          plan: plan.name,
          totalClasses: plan.count,
          pricePaid: plan.price,
          validDays: plan.days,
          branch: saleBranch,
          direction: saleDirection,
        },
      }, {
        onSuccess: () => {
          refreshServerState();
          setMemberName('');
          setMemberPhone('');
          setDialog(null);
          notify(`Абонемент сохранён в базе · ${money(plan.price)}`);
        },
        onError: (error) => notify(explainApiError(error)),
      });
      return;
    }
    const member: Member = {
      id: `m-${Date.now()}`, name, initials: name.split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase(),
      phone: memberPhone.trim(), plan: plan.name, remaining: plan.count, total: plan.count,
      expires: shiftDate(todayISO(), plan.days), branch: saleBranch,
    };
    const sale: Sale = { id: `s-${Date.now()}`, memberId: member.id, plan: plan.name, price: plan.price, date: todayISO(), direction: saleDirection };
    setData({ ...data, members: [...data.members, member], sales: [...data.sales, sale] });
    setMemberName(''); setMemberPhone(''); setDialog(null);
    notify(`Демо-абонемент добавлен · платежа не было`);
  };

  const decidePayment = (sale: Sale, status: 'confirmed' | 'rejected') => {
    if (databaseMode && staffAuthenticated) {
      paymentDecisionMutation.mutate({ membershipId: sale.id, data: { status } }, {
        onSuccess: () => {
          refreshServerState();
          notify(status === 'confirmed' ? 'Оплата подтверждена вручную' : 'Оплата отклонена');
        },
        onError: (error) => notify(explainApiError(error)),
      });
      return;
    }
    setData({ ...data, sales: data.sales.map((item) => item.id === sale.id ? { ...item, paymentStatus: status } : item) });
    notify(status === 'confirmed' ? 'Демо-оплата подтверждена' : 'Демо-оплата отклонена');
  };

  const decideFreeze = (requestId: string, status: 'approved' | 'rejected') => {
    if (databaseMode && staffAuthenticated) {
      freezeDecisionMutation.mutate({ requestId, data: { status } }, {
        onSuccess: () => {
          refreshServerState();
          notify(status === 'approved' ? 'Заморозка одобрена' : 'В запросе на заморозку отказано');
        },
        onError: (error) => notify(explainApiError(error)),
      });
      return;
    }
    setData({ ...data, freezeRequests: data.freezeRequests.map((request) => request.id === requestId ? { ...request, status } : request) });
    notify(status === 'approved' ? 'Демо-заморозка одобрена' : 'Демо-запрос отклонён');
  };

  const decideTrial = (requestId: string, status: 'contacted' | 'closed') => {
    if (databaseMode && staffAuthenticated) {
      trialDecisionMutation.mutate({ requestId, data: { status } }, {
        onSuccess: () => {
          refreshServerState();
          notify(status === 'contacted' ? 'Заявка отмечена как обработанная' : 'Заявка закрыта');
        },
        onError: (error) => notify(explainApiError(error)),
      });
      return;
    }
    setData({ ...data, trialRequests: data.trialRequests.map((request) => request.id === requestId ? { ...request, status } : request) });
  };

  const copyRetentionReminder = async (member: Member) => {
    const message = `Здравствуйте, ${member.name.split(/\s+/)[0]}! Мы заметили, что вас давно не было на занятиях. Если хотите вернуться, ответьте нам — поможем выбрать удобное время.`;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API недоступен');
      await navigator.clipboard.writeText(message);
      notify(`Текст напоминания для ${member.name} скопирован`);
    } catch {
      window.prompt('Скопируйте готовый текст напоминания', message);
    }
  };

  const downloadPayrollCsv = () => {
    const protect = (value: string | number) => {
      const raw = String(value);
      const safe = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows: (string | number)[][] = [
      ['ОмскДвиж · ведомость тренеров', `Период: ${reportMonth} · по ${todayISO()}`],
      ['Тренер', 'Проведено занятий', 'Отмечено посещений', 'База', 'Бонус', 'Итого'],
      ...payroll.map((item) => [item.trainer, item.classes, item.rosterSize, item.base, item.bonus, item.total]),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map(protect).join(';')).join('\r\n')}`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `omskdvizh-payroll-${reportMonth}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
    notify('Ведомость тренеров скачана');
  };

  const roleNav: { id: Role; label: string; icon: typeof UserRound }[] = [
    { id: 'student', label: 'Кабинет ученика', icon: UserRound },
    { id: 'trainer', label: 'Рабочее место тренера', icon: Dumbbell },
    { id: 'reception', label: 'Ресепшен', icon: Ticket },
    { id: 'owner', label: 'Обзор владельца', icon: ChartNoAxesCombined },
  ];

  const heading = {
    student: ['Ваш ритм — ваш темп', 'Записи, абонемент и расписание в одном месте.'],
    trainer: ['На сегодня, тренер', 'Группы, отметки и быстрый доступ к спискам.'],
    reception: ['Добрый день, ресепшен', 'Продажи, загрузка залов и те, кому пора вернуться.'],
    owner: ['Студия в цифрах', staffAuthenticated ? 'Сводка по сохранённым данным филиалов и абонементам.' : 'Короткий срез по двум филиалам на основе демо-операций.'],
  }[role];

  const reportableSales = data.sales.filter((sale) => !databaseMode || !staffAuthenticated || sale.paymentStatus === 'confirmed');
  const reportMonth = todayISO().slice(0, 7);
  const monthSales = reportableSales.filter((s) => s.date.slice(0, 7) === reportMonth);
  const revenue = monthSales.reduce((sum, s) => sum + s.price, 0);
  const avgCheck = monthSales.length ? Math.round(revenue / monthSales.length) : 0;
  const retention = data.members.filter((member) => {
    const expiryDays = dayDistance(todayISO(), member.expires);
    const lastVisit = visitDay(member);
    const daysSinceVisit = lastVisit ? dayDistance(lastVisit, todayISO()) : null;
    return member.remaining <= 1 || expiryDays <= 10 || (daysSinceVisit !== null && daysSinceVisit > 10);
  });
  const todayClasses = data.classes.filter((c) => c.day === todayISO()).sort((a, b) => a.time.localeCompare(b.time));
  const finishedMonthClasses = data.classes.filter((studioClass) => {
    if (studioClass.day.slice(0, 7) !== reportMonth) return false;
    const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Omsk', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    return studioClass.day < todayISO() || (studioClass.day === todayISO() && studioClass.time <= now);
  });
  const payroll = [...new Set(data.classes.map((studioClass) => studioClass.trainer))].map((trainer) => {
    const trainerClasses = finishedMonthClasses.filter((studioClass) => studioClass.trainer === trainer);
    const base = trainerClasses.reduce((sum, studioClass) => sum + (studioClass.trainerBaseRate ?? 800), 0);
    const rosterSize = trainerClasses.reduce((sum, studioClass) => sum + data.attendance.filter((entry) => entry.classId === studioClass.id && entry.status === 'attended').length, 0);
    const bonus = trainerClasses.reduce((sum, studioClass) => {
      const attended = data.attendance.filter((entry) => entry.classId === studioClass.id && entry.status === 'attended').length;
      return sum + Math.max(0, attended - 5) * (studioClass.trainerPerStudentBonus ?? 100);
    }, 0);
    return { trainer, classes: trainerClasses.length, base, rosterSize, bonus, total: base + bonus };
  });
  const pendingPayments = data.sales.filter((sale) => sale.paymentStatus === 'pending');
  const pendingFreezes = data.freezeRequests.filter((request) => (request.status ?? 'pending') === 'pending');
  const openTrials = data.trialRequests.filter((request) => request.status !== 'closed');
  const reviewCount = pendingPayments.length + pendingFreezes.length + openTrials.length;
  const directions = typeOptions.slice(1).map((direction) => ({ direction, total: reportableSales.filter((s) => s.direction === direction).length }));
  const maxDirection = Math.max(1, ...directions.map((d) => d.total));
  const qrPayload = `OMSKDVIZH|DEMO|${currentMember.id}|${qrTick}`;
  const availableFreezeDays = databaseMode && staffAuthenticated
    ? Array.from({ length: Math.min(30, currentMember.freezeDaysLeft ?? 0) }, (_, index) => index + 1)
    : [3, 5, 7, 10, 14, 21, 30];
  const remoteDataLoading = databaseMode && staffAuthenticated && serverStateQuery.isLoading && !serverStateQuery.data;

  if (remoteDataLoading) {
    return <div className="loading-screen" role="status" data-testid="status-database-loading"><LockKeyhole size={18} />Загружаем данные студии из PostgreSQL…</div>;
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">О</div>
          <div><div className="brand-title">ОмскДвиж</div><div className="brand-sub">студия и CRM</div></div>
        </div>
        <div className="nav-caption">Рабочие пространства</div>
        <nav className="nav-list" aria-label="Демо-роли">
          {roleNav.map(({ id, label, icon: Icon }) => (
            <button className={`nav-item ${role === id ? 'active' : ''}`} key={id} onClick={() => selectRole(id)} data-testid={`nav-role-${id}`}>
              <Icon size={17} strokeWidth={1.8} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="side-location"><MapPin size={14} /><span>Омск · 2 филиала</span><ChevronDown size={13} /></div>
          <div className="demo-note"><strong>{staffAuthenticated ? 'Подключена база' : 'Демо-режим'}</strong>{staffAuthenticated ? 'Рабочие роли используют PostgreSQL. Telegram/VK-вход и внешние уведомления не подключены.' : databaseMode ? 'Для рабочих ролей нужен пароль сотрудника. Публичное расписание не раскрывает личные данные.' : 'Данные сохраняются в этом браузере. Серверные роли и внешние интеграции не подключены.'}</div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="crumb">ОмскДвиж <span aria-hidden="true">/</span> {roleLabel[role]}</div>
          <div className="top-actions">
            <Link href="/student" className="student-shortcut">Кабинет ученика <ArrowUpRight size={13} /></Link>
            <div className="demo-live"><span className="live-dot" />{staffAuthenticated ? 'PostgreSQL' : databaseMode ? 'Локальное демо' : 'Данные демо'}</div>
            <div className="avatar" aria-label="Демо-профиль" data-testid="text-current-profile">{role === 'student' ? currentMember.initials : role === 'trainer' ? 'МС' : role === 'reception' ? 'РС' : 'ОВ'}</div>
            {staffAuthenticated && <button className="btn btn-quiet btn-small" onClick={logoutStaff} disabled={logoutMutation.isPending} data-testid="button-staff-logout"><LogOut size={13} />Выйти</button>}
          </div>
        </header>

        <main className="content">
          <div className="page-head">
            <div><div className="eyebrow">{roleLabel[role]} · Омск</div><h1>{heading[0]}</h1><p className="page-sub">{heading[1]}</p></div>
            <div className="date-chip"><CalendarDays size={14} />{weekdayLabel(todayISO())}</div>
          </div>

          {role === 'student' && (
            <>
              <div className="grid two-col">
                <section className="card membership-card" data-testid="card-membership">
                  <div className="membership-top"><div><div className="membership-name">{currentMember.name}</div><div className="membership-type">{currentMember.plan} · {currentMember.branch.includes('Центр') ? 'Центр' : 'Левый берег'}</div></div><span className="pill pill-green"><BadgeCheck size={12} />Активен</span></div>
                  <div className="balance"><strong data-testid="text-membership-balance">{currentMember.remaining}</strong><span>занятий осталось</span></div>
                  <div className="membership-foot"><span>Действует до {shortDate(currentMember.expires)}</span><div className="member-foot-actions">{databaseMode && staffAuthenticated && serverStateReady && <Link className="btn btn-small btn-outline-light" href={`/membership/${currentMember.id}/print`} data-testid="link-print-membership">Печать</Link>}<button className="btn btn-lime btn-small" onClick={() => setDialog('freeze')} data-testid="button-request-freeze"><Snowflake size={13} />Заморозить</button></div></div>
                </section>
                <section className="card qr-card">
                  <div className="section-head" style={{ width: '100%' }}><h2>Ваш пропуск</h2><span className="pill pill-indigo"><QrCode size={11} />Живой QR</span></div>
                  <div className="qr-wrap" data-testid="qr-member-pass">
                    {databaseMode && staffAuthenticated
                      ? currentQrQuery.data?.payload
                        ? <QRCodeSVG value={currentQrQuery.data.payload} size={140} level="M" includeMargin={false} fgColor="#1e1b4b" />
                        : <span className="section-meta">{currentQrQuery.isError ? 'Не удалось получить подписанный пропуск' : 'Создаём короткоживущий пропуск…'}</span>
                      : <QRCodeSVG value={qrPayload} size={140} level="M" includeMargin={false} fgColor="#1e1b4b" />}
                  </div>
                  <div className="qr-caption">{currentMember.name}</div><div className="qr-help">{databaseMode && staffAuthenticated ? 'Подписанный QR обновляется автоматически и проверяется сервером.' : 'Тестовый QR локального демо; серверная проверка отключена вместе с внешним входом.'}</div>
                </section>
              </div>
              <section className="card" style={{ marginTop: 17 }}>
                <div className="section-head"><div><h2>Расписание студии</h2><div className="section-meta" style={{ marginTop: 5 }}>Выберите филиал, направление и тренера — места обновляются сразу</div></div><div className="month-strip"><button className="btn-icon" aria-label="Предыдущие занятия" onClick={() => setWeekOffset(Math.max(0, weekOffset - 1))} data-testid="button-schedule-back"><ArrowDownRight size={14} /></button><span>{weekOffset === 0 ? 'Ближайшие дни' : `С ${shortDate(shiftDate(todayISO(), weekOffset))}`}</span><button className="btn-icon" aria-label="Следующие занятия" onClick={() => setWeekOffset(Math.min(5, weekOffset + 1))} data-testid="button-schedule-forward"><ArrowUpRight size={14} /></button></div></div>
                <div className="filters">
                  <select className="select" value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)} aria-label="Фильтр по филиалу" data-testid="select-branch-filter">{branches.map((b) => <option key={b}>{b}</option>)}</select>
                  <select className="select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Фильтр по направлению" data-testid="select-direction-filter">{typeOptions.map((t) => <option key={t}>{t}</option>)}</select>
                  <select className="select" value={trainerFilter} onChange={(e) => setTrainerFilter(e.target.value)} aria-label="Фильтр по тренеру" data-testid="select-trainer-filter"><option>Все тренеры</option>{[...new Set(data.classes.map((studioClass) => studioClass.trainer))].sort().map((trainer) => <option key={trainer}>{trainer}</option>)}</select>
                </div>
                <div className="schedule-list">
                  {filteredClasses.length ? filteredClasses.map((c) => {
                    const existing = myBooking(c.id);
                    const bookedCount = bookingsFor(c.id).filter((b) => b.status === 'booked').length;
                    const waitingCount = bookingsFor(c.id).filter((b) => b.status === 'waitlist').length;
                    return <div className="class-row" key={c.id} data-testid={`card-class-${c.id}`}>
                      <div className="class-time"><strong>{c.time}</strong><span>{c.day === todayISO() ? 'сегодня' : shortDate(c.day)}</span></div>
                      <div><div className="class-title">{c.title}</div><div className="class-details"><span>{c.branch.split(' · ')[0]}</span><span>·</span><span>{c.trainer}</span><span>·</span><span>{c.duration} мин</span></div></div>
                      <div className="class-actions">
                        <span className="seat-line">{availableSeatCount(c) > 0 ? `${availableSeatCount(c)} из ${c.capacity} мест` : `Лист ожидания · ${waitingCount}`}</span>
                        {existing ? <button className="btn btn-quiet btn-small" onClick={() => cancelBooking(existing)} data-testid={`button-cancel-${c.id}`}><X size={12} />{existing.status === 'waitlist' ? 'Выйти из очереди' : 'Отменить'}</button>
                          : myFinishedBooking(c.id) ? <span className={`pill ${myFinishedBooking(c.id)?.status === 'attended' ? 'pill-green' : 'pill-amber'}`}>{myFinishedBooking(c.id)?.status === 'attended' ? 'Посещение учтено' : 'Отмечен пропуск'}</span>
                            : <button className={`btn ${availableSeatCount(c) ? 'btn-primary' : 'btn-quiet'} btn-small`} onClick={() => bookClass(c)} disabled={currentMember.remaining < 1 || bookMutation.isPending} data-testid={`button-book-${c.id}`}>{availableSeatCount(c) ? <><Plus size={12} />Записаться</> : <><Users size={12} />В очередь</>}</button>}
                        {existing?.status === 'booked' && <span className="pill pill-green"><Check size={10} />Место за вами</span>}
                        {!existing && bookedCount >= c.capacity && <span className="pill pill-amber">Занято</span>}
                      </div>
                    </div>;
                  }) : <div className="empty-state"><strong>Под такие фильтры занятий нет</strong>Измените филиал, направление или период.</div>}
                </div>
              </section>
              <div className="inline-notice notice-lime" style={{ marginTop: 14 }}><CircleHelp size={13} style={{ verticalAlign: 'middle', marginRight: 6 }} />{staffAuthenticated ? 'Рабочие изменения сохраняются в PostgreSQL. Вход через Telegram/VK и уведомления намеренно оставлены отключёнными.' : 'Это локальное демо. Публичное расписание доступно отдельно; персональная запись требует проверенного входа, который пока не подключён.'}</div>
            </>
          )}

          {role === 'trainer' && (
            <>
              <div className="grid metric-grid">
                <Metric label="Групп сегодня" value={todayClasses.length} detail="по двум филиалам" icon={CalendarDays} />
                <Metric label="В списках" value={data.attendance.filter((a) => classById(a.classId)?.day === todayISO()).length} detail="ученики на сегодня" icon={Users} />
                <Metric label="Отмечено" value={data.attendance.filter((a) => classById(a.classId)?.day === todayISO() && a.status === 'attended').length} detail="посещения" icon={CheckCircle2} />
                <Metric label="QR-проверка" value={staffAuthenticated ? 'защищена' : 'демо'} detail={staffAuthenticated ? 'камера · подпись проверяет сервер' : 'камера · локальный демо-код'} icon={QrCode} lime />
              </div>
              <div className="section-head"><div><h2>Мои группы · сегодня</h2><div className="section-meta" style={{ marginTop: 5 }}>Отметьте явку одним касанием; повторное списание защищено</div></div><button className="btn btn-primary" onClick={() => setDialog('checkin')} data-testid="button-open-qr-checkin"><ScanLine size={15} />{staffAuthenticated ? 'Проверить QR' : 'QR-проверка · демо'}</button></div>
              {todayClasses.map((c) => {
                const roster = data.attendance.filter((a) => a.classId === c.id);
                return <section className="card" key={c.id} style={{ marginBottom: 15 }}>
                  <div className="section-head"><div><h2>{c.time} · {c.title}</h2><div className="section-meta" style={{ marginTop: 5 }}>{c.branch} · {c.room} · {c.trainer}</div></div><span className="pill pill-indigo">{roster.filter((a) => a.status === 'attended').length}/{roster.length} пришли</span></div>
                  <div className="table-scroll"><table className="data-table"><thead><tr><th>Ученик</th><th>Абонемент</th><th>Статус</th><th style={{ textAlign: 'right' }}>Отметка</th></tr></thead><tbody>
                    {roster.map((a) => { const member = memberById(a.memberId); if (!member) return null; return <tr key={a.id} data-testid={`row-attendance-${a.id}`}><td className="person-cell"><span className="initials">{member.initials}</span>{member.name}</td><td>{member.remaining}/{member.total} занятий</td><td><StatusPill status={a.status} /></td><td><div className="attendance-actions">{a.status === 'pending' ? <><button className="btn btn-lime btn-small" onClick={() => updateAttendance(a.id, 'attended')} data-testid={`button-attended-${a.id}`}><Check size={12} />Пришёл</button><button className="btn btn-quiet btn-small" onClick={() => updateAttendance(a.id, 'no-show')} data-testid={`button-no-show-${a.id}`}><X size={12} />Пропуск</button></> : <span className="section-meta">{a.deducted ? 'Списано 1 занятие' : 'Без списания'}</span>}</div></td></tr>; })}
                  </tbody></table></div>
                </section>;
              })}
              {!todayClasses.length && <Empty title="Сегодня групп пока нет" description="Расписание демо-групп появится здесь." />}
            </>
          )}

          {role === 'reception' && (
            <>
              <div className="grid metric-grid">
                <Metric label="Продажи за месяц" value={money(revenue)} detail={`${monthSales.length} абонементов ${staffAuthenticated ? 'в базе' : 'в демо'}`} icon={Wallet} lime />
                <Metric label="Средний чек" value={money(avgCheck)} detail="по продажам текущего месяца" icon={Activity} />
                <Metric label="Нужно связаться" value={retention.length} detail="остаток, срок или нет визитов 10+ дней" icon={HeartHandshake} />
                <Metric label="Активных абонементов" value={data.members.filter((m) => m.remaining > 0).length} detail={staffAuthenticated ? 'сохранено в базе' : 'демо-клиенты'} icon={BadgeCheck} />
              </div>
              <section className="card" style={{ marginTop: 17 }} data-testid="section-review-queue">
                <div className="section-head"><div><h2>Очередь решений</h2><div className="section-meta" style={{ marginTop: 5 }}>Ресепшен вручную обрабатывает оплаты, заморозки и пробные заявки</div></div><span className={`pill ${reviewCount ? 'pill-amber' : 'pill-green'}`}>{reviewCount} ожидают</span></div>
                <div className="review-lanes">
                  <div className="review-lane"><h3>Оплаты · {pendingPayments.length}</h3>
                    {pendingPayments.length ? pendingPayments.map((sale) => <div className="review-row" key={sale.id}><strong>{memberById(sale.memberId)?.name ?? 'Новый клиент'}</strong><span>{sale.plan} · {money(sale.price)} · {sale.date}</span><div className="review-row-actions"><button className="btn btn-lime btn-small" onClick={() => decidePayment(sale, 'confirmed')} disabled={paymentDecisionMutation.isPending}><Check size={11} />Подтвердить</button><button className="btn btn-quiet btn-small" onClick={() => decidePayment(sale, 'rejected')} disabled={paymentDecisionMutation.isPending}>Отклонить</button></div></div>) : <div className="section-meta">Нет оплат, ожидающих решения.</div>}
                  </div>
                  <div className="review-lane"><h3>Заморозки · {pendingFreezes.length}</h3>
                    {pendingFreezes.length ? pendingFreezes.map((request) => <div className="review-row" key={request.id}><strong>{memberById(request.memberId)?.name ?? 'Ученик'}</strong><span>{request.days} дн. · запрос от {request.date.slice(0, 10)}</span><div className="review-row-actions"><button className="btn btn-lime btn-small" onClick={() => decideFreeze(request.id, 'approved')} disabled={freezeDecisionMutation.isPending}><Check size={11} />Одобрить</button><button className="btn btn-quiet btn-small" onClick={() => decideFreeze(request.id, 'rejected')} disabled={freezeDecisionMutation.isPending}>Отказать</button></div></div>) : <div className="section-meta">Нет запросов на заморозку.</div>}
                  </div>
                  <div className="review-lane"><h3>Пробные занятия · {openTrials.length}</h3>
                    {openTrials.length ? openTrials.map((request) => <div className="review-row" key={request.id}><strong>{request.studentName} · {request.phone || 'телефон не указан'}</strong><span>{request.classTitle} · {new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Omsk' }).format(new Date(request.startsAt))} · {request.provider === 'vk' ? 'VK' : 'Telegram'}</span><div className="review-row-actions">{request.status === 'pending' && <button className="btn btn-lime btn-small" onClick={() => decideTrial(request.id, 'contacted')} disabled={trialDecisionMutation.isPending}><Check size={11} />Связались</button>}<button className="btn btn-quiet btn-small" onClick={() => decideTrial(request.id, 'closed')} disabled={trialDecisionMutation.isPending}>Закрыть</button></div></div>) : <div className="section-meta">Нет заявок на пробное.</div>}
                  </div>
                </div>
              </section>
              <div className="grid two-col">
                <section className="card">
                  <div className="section-head"><div><h2>Радар удержания</h2><div className="section-meta" style={{ marginTop: 5 }}>Подсказка для команды, не автоматическое сообщение</div></div><span className="pill pill-amber"><CircleAlert size={11} />{retention.length} клиента</span></div>
                  {retention.length ? retention.map((m) => { const lastVisit = visitDay(m); return <div className="retention-item" key={m.id} data-testid={`retention-member-${m.id}`}><div className="retention-alert"><CalendarClock size={15} /></div><div style={{ flex: 1 }}><div className="retention-name">{m.name}</div><div className="retention-sub">{retentionReason(m)} · {m.branch.split(' · ')[0]}{lastVisit ? ` · визит ${shortDate(lastVisit)}` : ' · дата визита неизвестна'}</div><div className="retention-sub">{m.phone}</div></div><button className="btn btn-quiet btn-small" onClick={() => void copyRetentionReminder(m)} data-testid={`button-retention-${m.id}`}><Copy size={11} />Скопировать текст</button></div>; }) : <Empty title="Все в ритме" description="Клиентов с критичным остатком пока нет." />}
                  <div className="inline-notice" style={{ marginTop: 15 }}>Звонки, SMS и Telegram-сообщения не отправляются: интеграции сервера в этой демо-версии нет.</div>
                </section>
                <section className="card">
                  <div className="section-head"><div><h2>Загрузка залов · сегодня</h2><div className="section-meta" style={{ marginTop: 5 }}>Записано / вместимость</div></div><Building2 size={17} color="#7b7c91" /></div>
                  <div className="occupancy">{todayClasses.map((c) => { const count = bookingsFor(c.id).filter((b) => b.status === 'booked').length; const pct = Math.min(100, Math.round((count / c.capacity) * 100)); return <div className="occupancy-row" key={c.id} data-testid={`occupancy-${c.id}`}><span>{c.time} · {c.room}</span><div className="bar"><div className={`bar-fill ${pct > 75 ? 'busy' : ''}`} style={{ width: `${pct}%` }} /></div><strong>{count}/{c.capacity}</strong></div>; })}</div>
                  {!todayClasses.length && <Empty title="На сегодня залов нет" description="Проверьте дату занятий." />}
                </section>
              </div>
              <section className="card" style={{ marginTop: 17 }}>
                <div className="section-head"><div><h2>Оформить абонемент</h2><div className="section-meta" style={{ marginTop: 5 }}>{staffAuthenticated ? 'Клиент, абонемент и продажа сохраняются в PostgreSQL.' : 'Клиент, абонемент и продажа сохраняются в этом браузере.'}</div></div><button className="btn btn-primary" onClick={() => setDialog('sale')} data-testid="button-open-sale"><UserPlus size={15} />Новая продажа</button></div>
                <div className="inline-notice notice-lime"><ShieldCheck size={13} style={{ verticalAlign: 'middle', marginRight: 6 }} />Продажа фиксируется в учёте. Внешнее списание денег не проводится.</div>
              </section>
            </>
          )}

          {role === 'owner' && (
            <>
              <div className="grid metric-grid">
                <Metric label={staffAuthenticated ? 'Подтверждённые оплаты' : 'Сумма планов · демо'} value={money(revenue)} detail={`${monthSales.length} ${staffAuthenticated ? 'оплат со статусом confirmed' : 'локальных демо-записей · без платежа'}`} icon={Wallet} lime />
                <Metric label={staffAuthenticated ? 'Средняя оплата' : 'Средний план · демо'} value={money(avgCheck)} detail={staffAuthenticated ? 'только подтверждённые платежи' : 'не является фактом оплаты'} icon={Activity} />
                <Metric label="Клиенты в базе" value={data.members.length} detail={`${data.members.filter((m) => m.remaining > 0).length} с остатком занятий`} icon={Users} />
                <Metric label="Посещения" value={data.attendance.filter((a) => a.status === 'attended').length} detail="зафиксировано в демо" icon={CheckCircle2} />
              </div>
              <div className="grid two-col">
                <section className="card">
                  <div className="section-head"><div><h2>{staffAuthenticated ? 'Оплаты месяца' : 'Планы месяца · демо'}</h2><div className="section-meta" style={{ marginTop: 5 }}>{staffAuthenticated ? 'Учитываются только записи со статусом paymentStatus: confirmed' : 'Локальные демонстрационные суммы; платежи не выполняются'}</div></div><span className="pill pill-green">Текущий месяц</span></div>
                  <SalesChart sales={monthSales} />
                  <div className="inline-notice" style={{ marginTop: 14 }}>{staffAuthenticated ? 'Отчёт сформирован по данным PostgreSQL. Платёжный шлюз и подтверждение оплаты не подключены.' : 'Показаны локальные демонстрационные записи. Реальная касса и выгрузка оплат не подключены.'}</div>
                </section>
                <section className="card">
                  <div className="section-head"><div><h2>Популярные направления</h2><div className="section-meta" style={{ marginTop: 5 }}>{staffAuthenticated ? 'По подтверждённым оплатам' : 'По локальным демо-записям'}</div></div><Trophy size={17} color="#78769d" /></div>
                  {directions.map(({ direction, total }) => <div className="direction-row" key={direction} data-testid={`direction-${direction}`}><span>{direction}</span><div className="bar"><div className="bar-fill" style={{ width: `${(total / maxDirection) * 100}%` }} /></div><strong>{total}</strong></div>)}
                </section>
              </div>
              <section className="card" style={{ marginTop: 17 }}>
                <div className="section-head"><div><h2>Расчёт тренерских выплат</h2><div className="section-meta" style={{ marginTop: 5 }}>Только прошедшие занятия месяца · ставка за каждое занятие + бонус за каждого отмеченного ученика сверх пяти в группе.</div></div><div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}><span className="pill pill-indigo"><ClipboardList size={11} />{reportMonth}</span><button className="btn btn-quiet btn-small" onClick={downloadPayrollCsv} data-testid="button-download-payroll"><Download size={12} />CSV</button></div></div>
                <div className="payroll-table">
                  <div className="payroll-row head"><span>Тренер</span><span>Занятий</span><span>Посещений</span><span>База</span><span>Бонус</span><span>Итого</span></div>
                  {payroll.map((p) => <div className="payroll-row" key={p.trainer} data-testid={`payroll-${p.trainer}`}><strong>{p.trainer}</strong><span>{p.classes}</span><span>{p.rosterSize}</span><span>{money(p.base)}</span><span>{p.bonus ? money(p.bonus) : '—'}</span><strong>{money(p.total)}</strong></div>)}
                </div>
                <div className="inline-notice" style={{ marginTop: 14 }}>Месячная ведомость фиксирует только занятия, завершившиеся к текущему времени в часовом поясе Омска. CSV выгружается с защитой от формул; это расчёт, не платёжный документ.</div>
              </section>
            </>
          )}
        </main>
      </div>

      <nav className="nav-mobile" aria-label="Рабочие пространства">
        {roleNav.map(({ id, label, icon: Icon }) => <button key={id} className={`mobile-item ${role === id ? 'active' : ''}`} onClick={() => selectRole(id)} data-testid={`mobile-nav-${id}`}><Icon size={18} /><span>{label.replace('Кабинет ', '').replace('Рабочее место ', '')}</span></button>)}
      </nav>

      {dialog === 'login' && <Dialog title="Вход для сотрудников" subtitle="Один пароль защищает рабочие роли тренера, ресепшена и владельца. Сеанс действует до 8 часов." close={() => { setDialog(null); setPendingRole(null); }}>
        {configQuery.data?.staffPasswordConfigured
          ? <form onSubmit={loginStaff}>
              <div className="form-field"><label htmlFor="staff-password">Пароль сотрудника</label><input className="input" id="staff-password" type="password" autoComplete="current-password" required value={staffPassword} onChange={(event) => setStaffPassword(event.target.value)} data-testid="input-staff-password" /></div>
              {authError && <div className="inline-notice notice-error" role="alert" data-testid="status-auth-error">{authError}</div>}
              <div className="form-actions"><button type="button" className="btn btn-quiet" onClick={() => { setDialog(null); setPendingRole(null); }} data-testid="button-cancel-staff-login">Отмена</button><button type="submit" className="btn btn-primary" disabled={loginMutation.isPending} data-testid="button-submit-staff-login"><LockKeyhole size={14} />{loginMutation.isPending ? 'Проверяем…' : 'Войти'}</button></div>
            </form>
          : <><div className="inline-notice notice-amber" role="status" data-testid="status-missing-admin-secret">Для входа добавьте ADMIN_PASSWORD в секреты проекта. Пароль не хранится в коде.</div><div className="form-actions"><button type="button" className="btn btn-quiet" onClick={() => { setDialog(null); setPendingRole(null); }} data-testid="button-close-missing-secret">Понятно</button></div></>}
      </Dialog>}

      {dialog === 'freeze' && <Dialog title="Запросить заморозку" subtitle={staffAuthenticated ? 'Период сохраняется в базе, добавляется к сроку абонемента и уменьшает остаток дней заморозки.' : 'В локальном демо выбранные дни сразу добавятся к сроку действия абонемента.'} close={() => setDialog(null)}>
        <div className="form-field"><label htmlFor="freeze-days">На сколько дней</label><select className="select" id="freeze-days" value={freezeDays} onChange={(e) => setFreezeDays(e.target.value)} data-testid="select-freeze-days">{availableFreezeDays.map((d) => <option key={d} value={d}>{d} дней</option>)}</select></div>
        {databaseMode && staffAuthenticated && <div className="section-meta">Остаток по абонементу: {currentMember.freezeDaysLeft ?? 0} дн.</div>}
        <div className="form-actions"><button className="btn btn-quiet" onClick={() => setDialog(null)} data-testid="button-cancel-freeze">Не сейчас</button><button className="btn btn-primary" onClick={applyFreeze} disabled={!availableFreezeDays.length || freezeMutation.isPending} data-testid="button-confirm-freeze"><Snowflake size={14} />Отправить запрос</button></div>
      </Dialog>}

      {dialog === 'sale' && <Dialog title="Новая продажа" subtitle={staffAuthenticated ? 'Создайте или найдите карточку по телефону и сохраните новый абонемент. Платёжный шлюз не подключён.' : 'Создайте демо-клиента и выдайте ему абонемент. Платёж не списывается.'} close={() => setDialog(null)}>
        <form onSubmit={sellPlan}>
          <div className="form-grid">
            <div className="form-field"><label htmlFor="sale-name">Имя ученика</label><input className="input" id="sale-name" required value={memberName} onChange={(e) => setMemberName(e.target.value)} placeholder="Например, Елена Петрова" data-testid="input-sale-name" /></div>
            <div className="form-field"><label htmlFor="sale-phone">Телефон</label><input className="input" id="sale-phone" type="tel" required value={memberPhone} onChange={(e) => setMemberPhone(e.target.value)} placeholder="+7 900 000-00-00" data-testid="input-sale-phone" /></div>
            <div className="form-field"><label htmlFor="sale-plan">Абонемент</label><select className="select" id="sale-plan" value={selectedPlan} onChange={(e) => setSelectedPlan(e.target.value)} data-testid="select-sale-plan">{plans.map((p) => <option key={p.name} value={p.name}>{p.name} · {money(p.price)}</option>)}</select></div>
            <div className="form-field"><label htmlFor="sale-branch">Филиал</label><select className="select" id="sale-branch" value={saleBranch} onChange={(e) => setSaleBranch(e.target.value)} data-testid="select-sale-branch">{branches.slice(1).map((b) => <option key={b}>{b}</option>)}</select></div>
            <div className="form-field"><label htmlFor="sale-direction">Направление</label><select className="select" id="sale-direction" value={saleDirection} onChange={(e) => setSaleDirection(e.target.value)} data-testid="select-sale-direction">{typeOptions.slice(1).map((t) => <option key={t}>{t}</option>)}</select></div>
          </div>
          <div className="form-actions"><button type="button" className="btn btn-quiet" onClick={() => setDialog(null)} data-testid="button-cancel-sale">Отмена</button><button type="submit" className="btn btn-primary" disabled={saleMutation.isPending} data-testid="button-confirm-sale"><Check size={14} />{saleMutation.isPending ? 'Сохраняем…' : staffAuthenticated ? 'Сохранить абонемент' : 'Оформить демо-продажу'}</button></div>
        </form>
      </Dialog>}

      {dialog === 'checkin' && <Dialog title={staffAuthenticated ? 'Сканировать QR-пропуск' : 'QR-проверка · демо'} subtitle={staffAuthenticated ? 'Отсканируйте QR из кабинета ученика. Сервер проверит подпись, срок действия, абонемент и повторное списание.' : 'Сканируйте локальный демо-код или отметьте выбранного ученика вручную.'} close={() => setDialog(null)}>
        <div className="form-grid">
          <div className="form-field"><label htmlFor="checkin-class">Занятие</label><select className="select" id="checkin-class" value={checkinClass} onChange={(e) => setCheckinClass(e.target.value)} data-testid="select-checkin-class">{todayClasses.map((c) => <option key={c.id} value={c.id}>{c.time} · {c.title}</option>)}</select></div>
          {!staffAuthenticated && <div className="form-field"><label htmlFor="checkin-member">Ученик · запасной демо-вариант</label><select className="select" id="checkin-member" value={checkinMember} onChange={(e) => setCheckinMember(e.target.value)} data-testid="select-checkin-member">{data.members.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.remaining} занятий</option>)}</select></div>}
        </div>
        {todayClasses.length ? <QrCameraScanner onScan={handleScannedQr} /> : <div className="inline-notice">На сегодня нет занятий для отметки.</div>}
        <div className="form-actions"><button className="btn btn-quiet" onClick={() => setDialog(null)} data-testid="button-cancel-checkin">Отмена</button>{!staffAuthenticated && <button className="btn btn-primary" onClick={confirmCheckin} data-testid="button-confirm-checkin"><QrCode size={14} />Отметить в демо</button>}</div>
      </Dialog>}

      {toast && <div className="toast" role="status" data-testid="status-toast">{toast}</div>}
    </div>
  );
}

function Metric({ label, value, detail, icon: Icon, lime = false }: { label: string; value: string | number; detail: string; icon: typeof UserRound; lime?: boolean }) {
  return <div className={`card metric-card ${lime ? 'lime' : ''}`} data-testid={`metric-${label.toLowerCase().replace(/\s+/g, '-')}`}><span className="metric-icon"><Icon size={16} /></span><div className="metric-label">{label}</div><div className="metric-value" data-testid={`value-${label.toLowerCase().replace(/\s+/g, '-')}`}>{value}</div><div className="metric-foot">{detail}</div></div>;
}

function StatusPill({ status }: { status: AttendanceStatus }) {
  if (status === 'attended') return <span className="pill pill-green"><Check size={10} />Пришёл</span>;
  if (status === 'no-show') return <span className="pill pill-rose"><X size={10} />Пропуск</span>;
  return <span className="pill pill-amber"><Clock3 size={10} />Ожидается</span>;
}

function Empty({ title, description }: { title: string; description: string }) {
  return <div className="empty-state" data-testid="empty-state"><strong>{title}</strong>{description}</div>;
}

function Dialog({ title, subtitle, close, children }: { title: string; subtitle: string; close: () => void; children: ReactNode }) {
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
    <section className="dialog" role="dialog" aria-modal="true" aria-label={title} data-testid={`dialog-${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')}`}>
      <div className="section-head"><h2>{title}</h2><button className="btn-icon" onClick={close} aria-label="Закрыть" data-testid="button-close-dialog"><X size={15} /></button></div><p>{subtitle}</p>{children}
    </section>
  </div>;
}

function SalesChart({ sales }: { sales: Sale[] }) {
  const now = new Date();
  const days = [1, 6, 11, 16, 21, 26].map((d) => Math.min(d, new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()));
  const groups = days.map((day, index) => {
    const start = new Date(now.getFullYear(), now.getMonth(), day);
    const end = index === days.length - 1 ? new Date(now.getFullYear(), now.getMonth() + 1, 1) : new Date(now.getFullYear(), now.getMonth(), days[index + 1]);
    const total = sales.filter((s) => { const d = new Date(`${s.date}T12:00:00`); return d >= start && d < end; }).reduce((sum, s) => sum + s.price, 0);
    return { day, total };
  });
  const max = Math.max(1, ...groups.map((g) => g.total));
  return <div className="chart-bars" data-testid="chart-monthly-sales">{groups.map((g, i) => <div className="chart-col" key={`${g.day}-${i}`}><span className="chart-value">{g.total ? `${Math.round(g.total / 1000)}к` : '—'}</span><div className={`chart-column ${i === groups.length - 1 ? 'current' : ''}`} style={{ height: `${Math.max(6, (g.total / max) * 74)}px` }} /><span className="chart-label">{g.day} число</span></div>)}</div>;
}

function App() {
  return <QueryClientProvider client={queryClient}>
    <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/student" component={StudentPortal} />
        <Route path="/membership/:memberId/print" component={MemberPrint} />
        <Route component={NotFound} />
      </Switch>
    </WouterRouter>
  </QueryClientProvider>;
}

export default App;
