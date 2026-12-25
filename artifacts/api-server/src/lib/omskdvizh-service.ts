import { createHmac, createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  db,
  omskdvizhBookingsTable,
  omskdvizhClassesTable,
  omskdvizhFreezeRequestsTable,
  omskdvizhLoginAttemptsTable,
  omskdvizhMembersTable,
  omskdvizhMembershipsTable,
  omskdvizhStudiosTable,
  omskdvizhTrialRequestsTable,
} from "@workspace/db";
import type { Request } from "express";

const SESSION_COOKIE = "omskdvizh_staff";
const SESSION_HOURS = 8;
const LOGIN_WINDOW_MINUTES = 15;
const LOGIN_MAX_ATTEMPTS = 8;
const QR_WINDOW_SECONDS = 30;
const OMRK_TIME_ZONE = "Asia/Omsk";

function sessionSecret(): string | null {
  const secret = process.env.SESSION_SECRET;
  return secret && Buffer.byteLength(secret) >= 32 ? secret : null;
}

export class OsmkdvizhServiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "OsmkdvizhServiceError";
  }
}

export type OsmkdvizhSaleData = {
  name: string;
  phone: string;
  plan: string;
  totalClasses: number;
  pricePaid: number;
  validDays: number;
  branch: string;
  direction: string;
};

function normalizeRussianPhone(phone: string): string {
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 10) digits = `7${digits}`;
  if (digits.length === 11 && digits.startsWith("8")) {
    digits = `7${digits.slice(1)}`;
  }
  return digits;
}

function getDateParts(date = new Date()): Record<string, string> {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: OMRK_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
}

export function omskToday(): string {
  const parts = getDateParts();
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function shiftDate(date: string, days: number): string {
  const shifted = new Date(`${date}T12:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

function timestampToOmskDate(date: Date): string {
  const parts = getDateParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function timestampToOmskTime(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: OMRK_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function omskDateTime(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+06:00`);
}

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toLocaleUpperCase("ru-RU");
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  const seen = new Set<object>();
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("code" in current && current.code === "23505") return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

async function seedInitialState(): Promise<void> {
  const existing = await db
    .select({ id: omskdvizhStudiosTable.id })
    .from(omskdvizhStudiosTable)
    .limit(1);
  if (existing.length) return;

  const today = omskToday();
  const studios = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      branchName: "Центр · Ленина, 20",
      hallName: "Большой зал (зеркала)",
      maxCapacity: 12,
    },
    {
      id: "00000000-0000-4000-8000-000000000002",
      branchName: "Левый берег · 70 лет Октября, 14",
      hallName: "Зал с гамаками",
      maxCapacity: 10,
    },
    {
      id: "00000000-0000-4000-8000-000000000003",
      branchName: "Левый берег · 70 лет Октября, 14",
      hallName: "Малый зал",
      maxCapacity: 2,
    },
  ];
  const memberIds = [
    "00000000-0000-4000-8000-000000000101",
    "00000000-0000-4000-8000-000000000102",
    "00000000-0000-4000-8000-000000000103",
  ];
  const membershipIds = [
    "00000000-0000-4000-8000-000000000201",
    "00000000-0000-4000-8000-000000000202",
    "00000000-0000-4000-8000-000000000203",
  ];
  const classIds = [
    "00000000-0000-4000-8000-000000000301",
    "00000000-0000-4000-8000-000000000302",
    "00000000-0000-4000-8000-000000000303",
  ];

  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(525013772)`);
      const alreadySeeded = await tx
        .select({ id: omskdvizhStudiosTable.id })
        .from(omskdvizhStudiosTable)
        .limit(1);
      if (alreadySeeded.length) return;

      await tx.insert(omskdvizhStudiosTable).values(studios);
      await tx.insert(omskdvizhMembersTable).values([
        {
          id: memberIds[0],
          fullName: "Алина Воронцова",
          phone: "+7 900 000-00-01",
          branchName: studios[0].branchName,
          qrToken: randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", ""),
        },
        {
          id: memberIds[1],
          fullName: "Егор Лебедев",
          phone: "+7 900 000-00-02",
          branchName: studios[0].branchName,
          qrToken: randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", ""),
        },
        {
          id: memberIds[2],
          fullName: "Полина Яковлева",
          phone: "+7 900 000-00-03",
          branchName: studios[1].branchName,
          qrToken: randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", ""),
        },
      ]);
      await tx.insert(omskdvizhMembershipsTable).values([
        {
          id: membershipIds[0],
          memberId: memberIds[0],
          paymentStatus: "confirmed",
          title: "12 занятий",
          direction: "Танцы",
          totalClasses: 12,
          remainingClasses: 5,
          pricePaid: 5700,
          validUntil: shiftDate(today, 19),
          createdAt: new Date(Date.now() - 8 * 86400000),
        },
        {
          id: membershipIds[1],
          memberId: memberIds[1],
          paymentStatus: "confirmed",
          title: "8 занятий",
          direction: "Единоборства",
          totalClasses: 8,
          remainingClasses: 1,
          pricePaid: 4200,
          validUntil: shiftDate(today, 5),
          createdAt: new Date(Date.now() - 5 * 86400000),
        },
        {
          id: membershipIds[2],
          memberId: memberIds[2],
          paymentStatus: "confirmed",
          title: "12 занятий",
          direction: "Фитнес",
          totalClasses: 12,
          remainingClasses: 7,
          pricePaid: 5700,
          validUntil: shiftDate(today, 28),
          createdAt: new Date(Date.now() - 3 * 86400000),
        },
      ]);
      await tx.insert(omskdvizhClassesTable).values([
        {
          id: classIds[0],
          studioId: studios[0].id,
          title: "High heels · база",
          classType: "Танцы",
          trainerName: "Мария Соколова",
          trainerBaseRate: 800,
          trainerPerStudentBonus: 100,
          startsAt: omskDateTime(today, "18:00"),
          durationMinutes: 60,
          capacity: 12,
          level: "Начальный",
        },
        {
          id: classIds[1],
          studioId: studios[1].id,
          title: "Функциональный круг",
          classType: "Фитнес",
          trainerName: "Илья Орлов",
          trainerBaseRate: 800,
          trainerPerStudentBonus: 100,
          startsAt: omskDateTime(today, "19:15"),
          durationMinutes: 55,
          capacity: 10,
          level: "Любой уровень",
        },
        {
          id: classIds[2],
          studioId: studios[2].id,
          title: "Здоровая спина",
          classType: "Фитнес",
          trainerName: "Анна Миронова",
          trainerBaseRate: 800,
          trainerPerStudentBonus: 350,
          startsAt: omskDateTime(today, "20:15"),
          durationMinutes: 50,
          capacity: 2,
          level: "Любой уровень",
        },
      ]);
      await tx.insert(omskdvizhBookingsTable).values([
        {
          classId: classIds[0],
          memberId: memberIds[0],
          membershipId: membershipIds[0],
          status: "booked",
        },
        {
          classId: classIds[0],
          memberId: memberIds[1],
          membershipId: membershipIds[1],
          status: "booked",
        },
        {
          classId: classIds[1],
          memberId: memberIds[2],
          membershipId: membershipIds[2],
          status: "booked",
        },
        {
          classId: classIds[2],
          memberId: memberIds[0],
          membershipId: membershipIds[0],
          status: "booked",
        },
        {
          classId: classIds[2],
          memberId: memberIds[1],
          membershipId: membershipIds[1],
          status: "booked",
        },
        {
          classId: classIds[2],
          memberId: memberIds[2],
          membershipId: membershipIds[2],
          status: "waitlist",
          waitlistPosition: 1,
        },
      ]);
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
}

export async function getOsmkdvizhState() {
  await seedInitialState();
  const [members, memberships, studios, classes, bookings, freezes, trials] =
    await Promise.all([
      db.select().from(omskdvizhMembersTable).orderBy(asc(omskdvizhMembersTable.createdAt)),
      db.select().from(omskdvizhMembershipsTable).orderBy(desc(omskdvizhMembershipsTable.createdAt)),
      db.select().from(omskdvizhStudiosTable),
      db.select().from(omskdvizhClassesTable).orderBy(asc(omskdvizhClassesTable.startsAt)),
      db.select().from(omskdvizhBookingsTable).orderBy(asc(omskdvizhBookingsTable.createdAt)),
      db.select().from(omskdvizhFreezeRequestsTable).orderBy(desc(omskdvizhFreezeRequestsTable.requestedAt)),
      db.select().from(omskdvizhTrialRequestsTable).orderBy(desc(omskdvizhTrialRequestsTable.createdAt)).limit(100),
    ]);

  const currentMembership = new Map<string, (typeof memberships)[number]>();
  for (const membership of memberships) {
    if (!currentMembership.has(membership.memberId)) {
      currentMembership.set(membership.memberId, membership);
    }
  }
  const studioById = new Map(studios.map((studio) => [studio.id, studio]));
  const mappedMembers = members.map((member) => {
    const membership = currentMembership.get(member.id);
    return {
      id: member.id,
      name: member.fullName,
      initials: initials(member.fullName),
      phone: member.phone,
      plan: membership?.title ?? "Нет абонемента",
      remaining: membership?.remainingClasses ?? 0,
      total: membership?.totalClasses ?? 1,
      expires: membership?.validUntil ?? omskToday(),
      branch: member.branchName,
      membershipId: membership?.id ?? null,
      freezeDaysLeft: membership?.freezeDaysLeft ?? 0,
      lastVisitAt: member.lastVisitAt?.toISOString() ?? null,
      createdAt: member.createdAt.toISOString(),
    };
  });
  const classesById = new Map(classes.map((studioClass) => [studioClass.id, studioClass]));
  const mappedBookings = bookings.map((booking) => ({
    id: booking.id,
    classId: booking.classId,
    memberId: booking.memberId,
    status: booking.status as
      | "booked"
      | "waitlist"
      | "attended"
      | "no_show"
      | "cancelled",
    created: booking.createdAt.getTime(),
  }));
  const mappedAttendance = bookings
    .filter((booking) =>
      ["booked", "attended", "no_show"].includes(booking.status),
    )
    .map((booking) => ({
      id: booking.id,
      classId: booking.classId,
      memberId: booking.memberId,
      status:
        booking.status === "attended"
          ? ("attended" as const)
          : booking.status === "no_show"
            ? ("no-show" as const)
            : ("pending" as const),
      deducted: booking.status === "attended",
    }));

  return {
    members: mappedMembers,
    classes: classes.map((studioClass) => {
      const studio = studioById.get(studioClass.studioId);
      const startsAt = studioClass.startsAt;
      return {
        id: studioClass.id,
        title: studioClass.title,
        type: studioClass.classType,
        day: timestampToOmskDate(startsAt),
        time: timestampToOmskTime(startsAt),
        duration: studioClass.durationMinutes,
        branch: studio?.branchName ?? "Филиал не указан",
        room: studio?.hallName ?? "Зал не указан",
        trainer: studioClass.trainerName,
        trainerBaseRate: studioClass.trainerBaseRate,
        trainerPerStudentBonus: studioClass.trainerPerStudentBonus,
        capacity: studioClass.capacity,
        level: studioClass.level,
      };
    }),
    bookings: mappedBookings,
    attendance: mappedAttendance,
    sales: memberships.map((membership) => ({
      id: membership.id,
      memberId: membership.memberId,
      plan: membership.title,
      price: membership.pricePaid,
      date: timestampToOmskDate(membership.createdAt),
      direction: membership.direction,
      paymentStatus: membership.paymentStatus as
        | "pending"
        | "confirmed"
        | "rejected",
    })),
    freezeRequests: freezes.map((request) => ({
      id: request.id,
      memberId: request.memberId,
      days: request.days,
      date: timestampToOmskDate(request.requestedAt),
      status: request.status as "pending" | "approved" | "rejected",
    })),
    trialRequests: trials.flatMap((request) => {
      const studioClass = classesById.get(request.classId);
      if (!studioClass) return [];
      return [{
        id: request.id,
        classId: request.classId,
        studentName: request.displayName,
        phone: request.phone,
        classTitle: studioClass.title,
        startsAt: studioClass.startsAt.toISOString(),
        requestedAt: request.createdAt.toISOString(),
        provider: request.provider as "telegram" | "vk",
        status: request.status as "pending" | "contacted" | "closed",
      }];
    }),
  };
}

function signPayload(payload: string, key: string): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

function readCookie(req: Request, name: string): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  const match = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!match) return null;
  try {
    return decodeURIComponent(match.slice(name.length + 1));
  } catch {
    return null;
  }
}

export function staffSessionFromRequest(
  req: Request,
): { expiresAt: string } | null {
  const secret = sessionSecret();
  const value = readCookie(req, SESSION_COOKIE);
  if (!secret || !value) return null;
  const separator = value.lastIndexOf(".");
  if (separator <= 0) return null;
  const encodedPayload = value.slice(0, separator);
  const suppliedSignature = Buffer.from(value.slice(separator + 1));
  const expectedSignature = Buffer.from(signPayload(encodedPayload, secret));
  if (
    suppliedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(suppliedSignature, expectedSignature)
  ) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as { exp?: number };
    if (!payload.exp || payload.exp <= Date.now()) return null;
    return { expiresAt: new Date(payload.exp).toISOString() };
  } catch {
    return null;
  }
}

export function createStaffCookieValue(): {
  value: string;
  expiresAt: string;
} {
  const secret = sessionSecret();
  if (!secret) {
    throw new OsmkdvizhServiceError(
      "Добавьте SESSION_SECRET длиной не менее 32 символов в секреты проекта.",
      503,
    );
  }
  const exp = Date.now() + SESSION_HOURS * 60 * 60 * 1000;
  const encodedPayload = Buffer.from(JSON.stringify({ exp })).toString(
    "base64url",
  );
  return {
    value: `${encodedPayload}.${signPayload(encodedPayload, secret)}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function staffCookieName(): string {
  return SESSION_COOKIE;
}

export function staffCookieMaxAgeSeconds(): number {
  return SESSION_HOURS * 60 * 60;
}

function hashClientIp(ip: string, secret: string): string {
  return createHmac("sha256", secret).update(ip).digest("hex");
}

async function isLoginLocked(ipHash: string): Promise<boolean> {
  const [row] = await db
    .select()
    .from(omskdvizhLoginAttemptsTable)
    .where(eq(omskdvizhLoginAttemptsTable.ipHash, ipHash))
    .limit(1);
  return Boolean(row?.lockedUntil && row.lockedUntil > new Date());
}

async function recordLoginFailure(ipHash: string): Promise<void> {
  await db
    .insert(omskdvizhLoginAttemptsTable)
    .values({ ipHash, windowStartedAt: new Date(), attempts: 1 })
    .onConflictDoUpdate({
      target: omskdvizhLoginAttemptsTable.ipHash,
      set: {
        attempts: sql`CASE
          WHEN ${omskdvizhLoginAttemptsTable.windowStartedAt} < now() - interval '${sql.raw(String(LOGIN_WINDOW_MINUTES))} minutes'
          THEN 1 ELSE ${omskdvizhLoginAttemptsTable.attempts} + 1 END`,
        windowStartedAt: sql`CASE
          WHEN ${omskdvizhLoginAttemptsTable.windowStartedAt} < now() - interval '${sql.raw(String(LOGIN_WINDOW_MINUTES))} minutes'
          THEN now() ELSE ${omskdvizhLoginAttemptsTable.windowStartedAt} END`,
        lockedUntil: sql`CASE
          WHEN ${omskdvizhLoginAttemptsTable.windowStartedAt} < now() - interval '${sql.raw(String(LOGIN_WINDOW_MINUTES))} minutes'
          THEN NULL
          WHEN ${omskdvizhLoginAttemptsTable.attempts} + 1 >= ${LOGIN_MAX_ATTEMPTS}
          THEN now() + interval '${sql.raw(String(LOGIN_WINDOW_MINUTES))} minutes'
          ELSE ${omskdvizhLoginAttemptsTable.lockedUntil} END`,
      },
    });
}

export async function clearLoginFailures(ipHash: string): Promise<void> {
  await db
    .delete(omskdvizhLoginAttemptsTable)
    .where(eq(omskdvizhLoginAttemptsTable.ipHash, ipHash));
}

export async function getClientIpHash(ip: string): Promise<string> {
  const secret = sessionSecret();
  if (!secret) {
    throw new OsmkdvizhServiceError(
      "Добавьте SESSION_SECRET длиной не менее 32 символов в секреты проекта.",
      503,
    );
  }
  return hashClientIp(ip, secret);
}

export async function checkStaffPassword(
  password: string,
  ipHash: string,
): Promise<void> {
  const configuredPassword = process.env.ADMIN_PASSWORD;
  if (!configuredPassword || !sessionSecret()) {
    throw new OsmkdvizhServiceError(
      "Для рабочих ролей настройте ADMIN_PASSWORD и SESSION_SECRET длиной не менее 32 символов в секретах проекта.",
      503,
    );
  }
  if (await isLoginLocked(ipHash)) {
    throw new OsmkdvizhServiceError(
      "Слишком много попыток входа. Повторите позже.",
      429,
    );
  }
  const providedHash = createHash("sha256").update(password).digest();
  const configuredHash = createHash("sha256")
    .update(configuredPassword)
    .digest();
  if (!timingSafeEqual(providedHash, configuredHash)) {
    await recordLoginFailure(ipHash);
    throw new OsmkdvizhServiceError("Неверный пароль.", 401);
  }
  await clearLoginFailures(ipHash);
}

export async function getStaffState() {
  return getOsmkdvizhState();
}

export async function bookClass(classId: string, memberId: string) {
  return db.transaction(async (tx) => {
    const [studioClass] = await tx
      .select()
      .from(omskdvizhClassesTable)
      .where(eq(omskdvizhClassesTable.id, classId))
      .for("update");
    if (!studioClass) {
      throw new OsmkdvizhServiceError("Занятие не найдено.", 404);
    }
    const [member] = await tx
      .select({ id: omskdvizhMembersTable.id })
      .from(omskdvizhMembersTable)
      .where(eq(omskdvizhMembersTable.id, memberId))
      .limit(1);
    if (!member) {
      throw new OsmkdvizhServiceError("Ученик не найден.", 404);
    }
    const [membership] = await tx
      .select()
      .from(omskdvizhMembershipsTable)
      .where(
        and(
          eq(omskdvizhMembershipsTable.memberId, memberId),
          eq(omskdvizhMembershipsTable.status, "active"),
          eq(omskdvizhMembershipsTable.paymentStatus, "confirmed"),
        ),
      )
      .orderBy(desc(omskdvizhMembershipsTable.createdAt))
      .limit(1)
      .for("update");
    if (
      !membership ||
      membership.paymentStatus !== "confirmed" ||
      membership.remainingClasses < 1 ||
      membership.validUntil < omskToday()
    ) {
      throw new OsmkdvizhServiceError(
        "Нет активного абонемента с доступными занятиями.",
        409,
      );
    }

    const [existing] = await tx
      .select()
      .from(omskdvizhBookingsTable)
      .where(
        and(
          eq(omskdvizhBookingsTable.classId, classId),
          eq(omskdvizhBookingsTable.memberId, memberId),
        ),
      )
      .limit(1)
      .for("update");
    if (existing && existing.status !== "cancelled") {
      return { booking: existing, promotedMemberId: null, replayed: true };
    }

    const activeBookings = await tx
      .select({ id: omskdvizhBookingsTable.id })
      .from(omskdvizhBookingsTable)
      .where(
        and(
          eq(omskdvizhBookingsTable.classId, classId),
          sql`${omskdvizhBookingsTable.status} IN ('booked', 'attended')`,
        ),
      );
    const waitlist = await tx
      .select({ waitlistPosition: omskdvizhBookingsTable.waitlistPosition })
      .from(omskdvizhBookingsTable)
      .where(
        and(
          eq(omskdvizhBookingsTable.classId, classId),
          eq(omskdvizhBookingsTable.status, "waitlist"),
        ),
      );
    const hasSeat = activeBookings.length < studioClass.capacity;
    const position = hasSeat
      ? null
      : Math.max(0, ...waitlist.map((entry) => entry.waitlistPosition ?? 0)) + 1;
    const values = {
      classId,
      memberId,
      membershipId: membership.id,
      status: hasSeat ? "booked" : "waitlist",
      waitlistPosition: position,
      createdAt: new Date(),
    };
    const [booking] = existing
      ? await tx
          .update(omskdvizhBookingsTable)
          .set(values)
          .where(eq(omskdvizhBookingsTable.id, existing.id))
          .returning()
      : await tx.insert(omskdvizhBookingsTable).values(values).returning();
    return { booking, promotedMemberId: null, replayed: false };
  });
}

export async function cancelBooking(bookingId: string) {
  return db.transaction(async (tx) => {
    const [initial] = await tx
      .select()
      .from(omskdvizhBookingsTable)
      .where(eq(omskdvizhBookingsTable.id, bookingId))
      .limit(1);
    if (!initial) {
      throw new OsmkdvizhServiceError("Запись не найдена.", 404);
    }
    await tx
      .select({ id: omskdvizhClassesTable.id })
      .from(omskdvizhClassesTable)
      .where(eq(omskdvizhClassesTable.id, initial.classId))
      .for("update");
    const [booking] = await tx
      .select()
      .from(omskdvizhBookingsTable)
      .where(eq(omskdvizhBookingsTable.id, bookingId))
      .for("update");
    if (!booking || booking.status === "cancelled") {
      return { booking: booking ?? initial, promotedMemberId: null, replayed: true };
    }
    if (booking.status === "attended" || booking.status === "no_show") {
      throw new OsmkdvizhServiceError(
        "Нельзя отменить уже завершённое посещение.",
        409,
      );
    }

    const [cancelled] = await tx
      .update(omskdvizhBookingsTable)
      .set({ status: "cancelled", waitlistPosition: null })
      .where(eq(omskdvizhBookingsTable.id, bookingId))
      .returning();
    let promotedMemberId: string | null = null;
    if (booking.status === "booked") {
      const waitlist = await tx
        .select()
        .from(omskdvizhBookingsTable)
        .where(
          and(
            eq(omskdvizhBookingsTable.classId, booking.classId),
            eq(omskdvizhBookingsTable.status, "waitlist"),
          ),
        )
        .orderBy(
          asc(omskdvizhBookingsTable.waitlistPosition),
          asc(omskdvizhBookingsTable.createdAt),
        )
        .for("update");
      const [first, ...remaining] = waitlist;
      if (first) {
        promotedMemberId = first.memberId;
        await tx
          .update(omskdvizhBookingsTable)
          .set({ status: "booked", waitlistPosition: null })
          .where(eq(omskdvizhBookingsTable.id, first.id));
      }
      for (const [index, waiter] of remaining.entries()) {
        await tx
          .update(omskdvizhBookingsTable)
          .set({ waitlistPosition: index + 1 })
          .where(eq(omskdvizhBookingsTable.id, waiter.id));
      }
    }
    return { booking: cancelled, promotedMemberId, replayed: false };
  });
}

async function markAttendance(
  classId: string,
  memberId: string,
  status: "attended" | "no_show",
) {
  return db.transaction(async (tx) => {
    const [studioClass] = await tx
      .select({
        id: omskdvizhClassesTable.id,
        capacity: omskdvizhClassesTable.capacity,
      })
      .from(omskdvizhClassesTable)
      .where(eq(omskdvizhClassesTable.id, classId))
      .for("update");
    if (!studioClass) {
      throw new OsmkdvizhServiceError("Занятие не найдено.", 404);
    }
    const [booking] = await tx
      .select()
      .from(omskdvizhBookingsTable)
      .where(
        and(
          eq(omskdvizhBookingsTable.classId, classId),
          eq(omskdvizhBookingsTable.memberId, memberId),
        ),
      )
      .for("update");
    const [membership] = await tx
      .select()
      .from(omskdvizhMembershipsTable)
      .where(
        booking?.membershipId
          ? eq(omskdvizhMembershipsTable.id, booking.membershipId)
          : and(
              eq(omskdvizhMembershipsTable.memberId, memberId),
              eq(omskdvizhMembershipsTable.status, "active"),
              eq(omskdvizhMembershipsTable.paymentStatus, "confirmed"),
            ),
      )
      .orderBy(desc(omskdvizhMembershipsTable.createdAt))
      .limit(1)
      .for("update");
    if (booking?.status === status) {
      return {
        classId,
        memberId,
        status,
        remaining: membership?.remainingClasses ?? 0,
        replayed: true,
      };
    }
    if (
      booking &&
      booking.status !== "booked" &&
      booking.status !== "cancelled"
    ) {
      throw new OsmkdvizhServiceError(
        "Запись уже переведена в итоговый статус.",
        409,
      );
    }
    const isWalkIn = !booking || booking.status === "cancelled";
    if (isWalkIn && status !== "attended") {
      throw new OsmkdvizhServiceError(
        "Отметить пропуск можно только для записанного ученика.",
        409,
      );
    }
    if (isWalkIn) {
      const [activeCount] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(omskdvizhBookingsTable)
        .where(
          and(
            eq(omskdvizhBookingsTable.classId, classId),
            sql`${omskdvizhBookingsTable.status} IN ('booked', 'attended')`,
          ),
        );
      if ((activeCount?.total ?? 0) >= studioClass.capacity) {
        throw new OsmkdvizhServiceError(
          "В группе больше нет свободных мест.",
          409,
        );
      }
    }
    if (
      !membership ||
      membership.status !== "active" ||
      membership.paymentStatus !== "confirmed"
    ) {
      throw new OsmkdvizhServiceError("Активный абонемент не найден.", 409);
    }

    let remaining = membership.remainingClasses;
    if (status === "attended") {
      if (membership.remainingClasses < 1 || membership.validUntil < omskToday()) {
        throw new OsmkdvizhServiceError(
          "На абонементе нет действующих занятий для списания.",
          409,
        );
      }
      const [updatedMembership] = await tx
        .update(omskdvizhMembershipsTable)
        .set({
          remainingClasses: sql`${omskdvizhMembershipsTable.remainingClasses} - 1`,
        })
        .where(
          and(
            eq(omskdvizhMembershipsTable.id, membership.id),
            sql`${omskdvizhMembershipsTable.remainingClasses} > 0`,
          ),
        )
        .returning({ remainingClasses: omskdvizhMembershipsTable.remainingClasses });
      if (!updatedMembership) {
        throw new OsmkdvizhServiceError(
          "Занятия на абонементе закончились.",
          409,
        );
      }
      remaining = updatedMembership.remainingClasses;
      await tx
        .update(omskdvizhMembersTable)
        .set({ lastVisitAt: new Date() })
        .where(eq(omskdvizhMembersTable.id, memberId));
    }
    if (booking) {
      await tx
        .update(omskdvizhBookingsTable)
        .set({ status, waitlistPosition: null })
        .where(eq(omskdvizhBookingsTable.id, booking.id));
    } else {
      await tx.insert(omskdvizhBookingsTable).values({
        classId,
        memberId,
        membershipId: membership.id,
        status,
        waitlistPosition: null,
      });
    }
    return { classId, memberId, status, remaining, replayed: false };
  });
}

export async function recordAttendance(
  classId: string,
  memberId: string,
  status: "attended" | "no_show",
) {
  return markAttendance(classId, memberId, status);
}

export async function createMemberQrPass(memberId: string) {
  const [member] = await db
    .select()
    .from(omskdvizhMembersTable)
    .where(eq(omskdvizhMembersTable.id, memberId))
    .limit(1);
  if (!member) {
    throw new OsmkdvizhServiceError("Ученик не найден.", 404);
  }
  const secret = sessionSecret();
  if (!secret) {
    throw new OsmkdvizhServiceError(
      "Добавьте SESSION_SECRET длиной не менее 32 символов в секреты проекта.",
      503,
    );
  }
  const window = Math.floor(Date.now() / (QR_WINDOW_SECONDS * 1000));
  const payloadBase = `${member.id}.${window}`;
  const signature = signPayload(`${member.qrToken}.${payloadBase}`, secret);
  return {
    payload: `${payloadBase}.${signature}`,
    expiresAt: new Date((window + 1) * QR_WINDOW_SECONDS * 1000).toISOString(),
  };
}

export async function createMemberPrintPass(memberId: string) {
  const [member] = await db
    .select()
    .from(omskdvizhMembersTable)
    .where(eq(omskdvizhMembersTable.id, memberId))
    .limit(1);
  if (!member) {
    throw new OsmkdvizhServiceError("Ученик не найден.", 404);
  }
  const [membership] = await db
    .select()
    .from(omskdvizhMembershipsTable)
    .where(
      and(
        eq(omskdvizhMembershipsTable.memberId, memberId),
        eq(omskdvizhMembershipsTable.status, "active"),
        eq(omskdvizhMembershipsTable.paymentStatus, "confirmed"),
        sql`${omskdvizhMembershipsTable.validUntil} >= ${omskToday()}`,
      ),
    )
    .orderBy(desc(omskdvizhMembershipsTable.createdAt))
    .limit(1);
  if (!membership) {
    throw new OsmkdvizhServiceError(
      "Действующий подтверждённый абонемент не найден.",
      404,
    );
  }
  const secret = sessionSecret();
  if (!secret) {
    throw new OsmkdvizhServiceError(
      "Добавьте SESSION_SECRET длиной не менее 32 символов в секреты проекта.",
      503,
    );
  }
  const signature = signPayload(
    `${member.qrToken}.${member.id}.membership.${membership.id}.${membership.validUntil}`,
    secret,
  );
  return {
    payload: `${member.id}.m.${membership.id}.${membership.validUntil}.${signature}`,
    expiresAt: new Date(`${membership.validUntil}T23:59:59+06:00`).toISOString(),
  };
}

export async function checkinWithQr(classId: string, payload: string) {
  const parts = payload.split(".");
  const [memberId, mode] = parts;
  if (!memberId || !mode) {
    throw new OsmkdvizhServiceError("Формат QR-пропуска неверный.", 400);
  }
  if (mode === "m") {
    const [, , membershipId, validUntil, suppliedSignature, extra] = parts;
    if (!membershipId || !validUntil || !suppliedSignature || extra) {
      throw new OsmkdvizhServiceError("Формат QR-пропуска неверный.", 400);
    }
    const [member] = await db
      .select()
      .from(omskdvizhMembersTable)
      .where(eq(omskdvizhMembersTable.id, memberId))
      .limit(1);
    const [membership] = await db
      .select()
      .from(omskdvizhMembershipsTable)
      .where(eq(omskdvizhMembershipsTable.id, membershipId))
      .limit(1);
    if (!member || !membership || membership.memberId !== member.id) {
      throw new OsmkdvizhServiceError("Абонемент не найден.", 404);
    }
    if (
      membership.status !== "active" ||
      membership.paymentStatus !== "confirmed" ||
      membership.validUntil !== validUntil ||
      validUntil < omskToday()
    ) {
      throw new OsmkdvizhServiceError(
        "Абонемент не действует или требует подтверждения оплаты.",
        401,
      );
    }
    const secret = sessionSecret();
    if (!secret) {
      throw new OsmkdvizhServiceError(
        "Добавьте SESSION_SECRET длиной не менее 32 символов в секреты проекта.",
        503,
      );
    }
    const expected = Buffer.from(
      signPayload(
        `${member.qrToken}.${member.id}.membership.${membership.id}.${validUntil}`,
        secret,
      ),
    );
    const supplied = Buffer.from(suppliedSignature);
    if (
      expected.length !== supplied.length ||
      !timingSafeEqual(expected, supplied)
    ) {
      throw new OsmkdvizhServiceError("QR-пропуск не прошёл проверку.", 401);
    }
    return markAttendance(classId, memberId, "attended");
  }

  if (parts.length !== 3) {
    throw new OsmkdvizhServiceError("Формат QR-пропуска неверный.", 400);
  }
  const [, rawWindow, suppliedSignature] = parts;
  const window = Number(rawWindow);
  const currentWindow = Math.floor(Date.now() / (QR_WINDOW_SECONDS * 1000));
  if (!Number.isInteger(window) || Math.abs(currentWindow - window) > 1) {
    throw new OsmkdvizhServiceError("Срок действия QR-пропуска истёк.", 401);
  }
  const [member] = await db
    .select()
    .from(omskdvizhMembersTable)
    .where(eq(omskdvizhMembersTable.id, memberId))
    .limit(1);
  if (!member) {
    throw new OsmkdvizhServiceError("Ученик не найден.", 404);
  }
  const secret = sessionSecret();
  if (!secret) {
    throw new OsmkdvizhServiceError(
      "Добавьте SESSION_SECRET длиной не менее 32 символов в секреты проекта.",
      503,
    );
  }
  const expected = Buffer.from(
    signPayload(`${member.qrToken}.${member.id}.${window}`, secret),
  );
  const supplied = Buffer.from(suppliedSignature);
  if (
    expected.length !== supplied.length ||
    !timingSafeEqual(expected, supplied)
  ) {
    throw new OsmkdvizhServiceError("QR-пропуск не прошёл проверку.", 401);
  }
  return markAttendance(classId, memberId, "attended");
}

export async function sellMembership(input: OsmkdvizhSaleData) {
  const name = input.name.trim();
  const normalizedPhone = `+${normalizeRussianPhone(input.phone)}`;
  if (normalizedPhone.length < 8) {
    throw new OsmkdvizhServiceError("Проверьте номер телефона.", 400);
  }
  const today = omskToday();
  return db.transaction(async (tx) => {
    let [member] = await tx
      .select()
      .from(omskdvizhMembersTable)
      .where(eq(omskdvizhMembersTable.phone, normalizedPhone))
      .limit(1)
      .for("update");
    if (!member) {
      const [created] = await tx
        .insert(omskdvizhMembersTable)
        .values({
          fullName: name,
          phone: normalizedPhone,
          branchName: input.branch,
          qrToken: randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", ""),
        })
        .returning();
      member = created;
    } else if (member.fullName !== name || member.branchName !== input.branch) {
      const [updated] = await tx
        .update(omskdvizhMembersTable)
        .set({ fullName: name, branchName: input.branch })
        .where(eq(omskdvizhMembersTable.id, member.id))
        .returning();
      member = updated;
    }
    const [membership] = await tx
      .insert(omskdvizhMembershipsTable)
      .values({
        memberId: member.id,
        title: input.plan,
        direction: input.direction,
        totalClasses: input.totalClasses,
        remainingClasses: input.totalClasses,
        pricePaid: input.pricePaid,
        validUntil: shiftDate(today, input.validDays),
        freezeDaysLeft: 14,
        paymentStatus: "pending",
      })
      .returning();
    return {
      id: member.id,
      name: member.fullName,
      initials: initials(member.fullName),
      phone: member.phone,
      plan: membership.title,
      remaining: membership.remainingClasses,
      total: membership.totalClasses,
      expires: membership.validUntil,
      branch: member.branchName,
      membershipId: membership.id,
      freezeDaysLeft: membership.freezeDaysLeft,
    };
  });
}

export async function freezeMembership(membershipId: string, days: number) {
  return db.transaction(async (tx) => {
    const [membership] = await tx
      .select()
      .from(omskdvizhMembershipsTable)
      .where(eq(omskdvizhMembershipsTable.id, membershipId))
      .limit(1)
      .for("update");
    if (!membership) {
      throw new OsmkdvizhServiceError("Абонемент не найден.", 404);
    }
    if (
      membership.status !== "active" ||
      membership.paymentStatus !== "confirmed" ||
      membership.isFrozen
    ) {
      throw new OsmkdvizhServiceError("Абонемент сейчас нельзя заморозить.", 409);
    }
    if (membership.freezeDaysLeft < days) {
      throw new OsmkdvizhServiceError(
        `По тарифу осталось ${membership.freezeDaysLeft} дн. заморозки.`,
        409,
      );
    }
    const [member] = await tx
      .select()
      .from(omskdvizhMembersTable)
      .where(eq(omskdvizhMembersTable.id, membership.memberId))
      .limit(1);
    if (!member) {
      throw new OsmkdvizhServiceError("Ученик не найден.", 404);
    }
    const [updated] = await tx
      .update(omskdvizhMembershipsTable)
      .set({
        validUntil: shiftDate(membership.validUntil, days),
        freezeDaysLeft: membership.freezeDaysLeft - days,
      })
      .where(eq(omskdvizhMembershipsTable.id, membership.id))
      .returning();
    await tx.insert(omskdvizhFreezeRequestsTable).values({
      memberId: member.id,
      membershipId: membership.id,
      days,
      status: "approved",
      reviewedAt: new Date(),
    });
    return {
      id: member.id,
      name: member.fullName,
      initials: initials(member.fullName),
      phone: member.phone,
      plan: updated.title,
      remaining: updated.remainingClasses,
      total: updated.totalClasses,
      expires: updated.validUntil,
      branch: member.branchName,
      membershipId: updated.id,
      freezeDaysLeft: updated.freezeDaysLeft,
    };
  });
}

export function staffAuthConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSWORD && sessionSecret());
}

export function databaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export function buildStaffCookieHeader(value: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/api/omskdvizh; HttpOnly; SameSite=Strict; Max-Age=${staffCookieMaxAgeSeconds()}${secure}`;
}

export function clearStaffCookieHeader(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=; Path=/api/omskdvizh; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

export async function getLoginAttemptKey(req: Request): Promise<string> {
  return getClientIpHash(req.ip || "unknown");
}

export async function checkIsLoginRateLimited(ipHash: string): Promise<boolean> {
  return isLoginLocked(ipHash);
}
