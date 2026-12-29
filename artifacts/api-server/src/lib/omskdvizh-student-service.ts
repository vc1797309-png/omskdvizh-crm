import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import {
  db,
  omskdvizhBookingsTable,
  omskdvizhClassesTable,
  omskdvizhFreezeRequestsTable,
  omskdvizhMembersTable,
  omskdvizhMembershipsTable,
  omskdvizhStudiosTable,
  omskdvizhTrialRequestsTable,
} from "@workspace/db";
import {
  cancelBooking,
  bookClass,
  createMemberQrPass,
  OsmkdvizhServiceError,
  omskToday,
} from "./omskdvizh-service";
import type {
  StudentIdentity,
  StudentSessionClaims,
} from "./omskdvizh-student-auth";

function normalizePhone(phone: string): string {
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 10) digits = `7${digits}`;
  if (digits.length === 11 && digits.startsWith("8")) {
    digits = `7${digits.slice(1)}`;
  }
  return digits;
}

function shiftDate(date: string, days: number): string {
  const shifted = new Date(`${date}T12:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

async function findMember(identity: StudentIdentity | StudentSessionClaims) {
  const [member] = await db
    .select()
    .from(omskdvizhMembersTable)
    .where(
      identity.provider === "telegram"
        ? eq(omskdvizhMembersTable.telegramChatId, identity.externalUserId)
        : eq(omskdvizhMembersTable.vkUserId, identity.externalUserId),
    )
    .limit(1);
  return member ?? null;
}

export async function getStudentProfile(
  identity: StudentSessionClaims,
) {
  const member = await findMember(identity);
  if (!member) {
    return {
      linked: false,
      displayName: identity.displayName,
      username: identity.username,
      member: null,
    };
  }
  const [membership] = await db
    .select()
    .from(omskdvizhMembershipsTable)
    .where(eq(omskdvizhMembershipsTable.memberId, member.id))
    .orderBy(desc(omskdvizhMembershipsTable.createdAt))
    .limit(1);
  return {
    linked: true,
    displayName: identity.displayName,
    username: identity.username,
    member: membership
      ? {
          id: member.id,
          name: member.fullName,
          childName: member.childName,
          phone: member.phone,
          plan: membership.title,
          remaining: membership.remainingClasses,
          total: membership.totalClasses,
          expires: membership.validUntil,
          branch: member.branchName,
          membershipId: membership.id,
          freezeDaysLeft: membership.freezeDaysLeft,
          paymentStatus: membership.paymentStatus,
          membershipStatus:
            membership.status === "active" && membership.validUntil < omskToday()
              ? "expired"
              : membership.status,
        }
      : null,
  };
}

export async function getStudentQrPass(identity: StudentSessionClaims) {
  const member = await findMember(identity);
  if (!member) {
    throw new OsmkdvizhServiceError("Профиль ученика не привязан.", 409);
  }
  const [membership] = await db
    .select({ id: omskdvizhMembershipsTable.id })
    .from(omskdvizhMembershipsTable)
    .where(
      and(
        eq(omskdvizhMembershipsTable.memberId, member.id),
        eq(omskdvizhMembershipsTable.status, "active"),
        eq(omskdvizhMembershipsTable.paymentStatus, "confirmed"),
        gte(omskdvizhMembershipsTable.validUntil, omskToday()),
        sql`${omskdvizhMembershipsTable.remainingClasses} > 0`,
      ),
    )
    .orderBy(desc(omskdvizhMembershipsTable.createdAt))
    .limit(1);
  if (!membership) {
    throw new OsmkdvizhServiceError(
      "Для QR-пропуска нужен действующий оплаченный абонемент.",
      409,
    );
  }
  return createMemberQrPass(member.id);
}

export async function getStudentSchedule(identity?: StudentSessionClaims) {
  const member = identity ? await findMember(identity) : null;
  const now = new Date();
  const [classes, studios] = await Promise.all([
    db
      .select()
      .from(omskdvizhClassesTable)
      .where(gte(omskdvizhClassesTable.startsAt, now))
      .orderBy(asc(omskdvizhClassesTable.startsAt))
      .limit(100),
    db.select().from(omskdvizhStudiosTable),
  ]);
  const classIds = classes.map((studioClass) => studioClass.id);
  const bookingResults: [
    Array<{ classId: string; status: string; total: number }>,
    Array<typeof omskdvizhBookingsTable.$inferSelect>,
  ] = classIds.length
    ? await Promise.all([
        db
          .select({
            classId: omskdvizhBookingsTable.classId,
            status: omskdvizhBookingsTable.status,
            total: count(),
          })
          .from(omskdvizhBookingsTable)
          .where(
            and(
              inArray(omskdvizhBookingsTable.classId, classIds),
              sql`${omskdvizhBookingsTable.status} IN ('booked', 'waitlist', 'attended')`,
            ),
          )
          .groupBy(
            omskdvizhBookingsTable.classId,
            omskdvizhBookingsTable.status,
          ),
        member
          ? db
              .select()
              .from(omskdvizhBookingsTable)
              .where(
                and(
                  eq(omskdvizhBookingsTable.memberId, member.id),
                  inArray(omskdvizhBookingsTable.classId, classIds),
                  sql`${omskdvizhBookingsTable.status} IN ('booked', 'waitlist')`,
                ),
              )
          : Promise.resolve([]),
      ])
    : [[], []];
  const [bookingStats, ownBookings] = bookingResults;
  const studiosById = new Map(studios.map((studio) => [studio.id, studio]));
  return {
    classes: classes.map((studioClass) => {
      const bookedCount = bookingStats
        .filter(
          (booking) =>
            booking.classId === studioClass.id &&
            ["booked", "attended"].includes(booking.status),
        )
        .reduce((total, booking) => total + booking.total, 0);
      const waitlistCount = bookingStats
        .filter(
          (booking) =>
            booking.classId === studioClass.id && booking.status === "waitlist",
        )
        .reduce((total, booking) => total + booking.total, 0);
      const ownBooking = ownBookings.find(
        (booking) => booking.classId === studioClass.id,
      );
      const studio = studiosById.get(studioClass.studioId);
      const dateParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Omsk",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(studioClass.startsAt);
      const datePart = (type: string) =>
        dateParts.find((part) => part.type === type)?.value ?? "";
      return {
        id: studioClass.id,
        title: studioClass.title,
        type: studioClass.classType,
        day: `${datePart("year")}-${datePart("month")}-${datePart("day")}`,
        time: new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Omsk",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).format(studioClass.startsAt),
        duration: studioClass.durationMinutes,
        branch: studio?.branchName ?? "Филиал не указан",
        room: studio?.hallName ?? "Зал не указан",
        trainer: studioClass.trainerName,
        capacity: studioClass.capacity,
        availableSeats: Math.max(0, studioClass.capacity - bookedCount),
        waitlistCount,
        myBooking: ownBooking
          ? {
              id: ownBooking.id,
              classId: ownBooking.classId,
              memberId: ownBooking.memberId,
              status: ownBooking.status,
              created: ownBooking.createdAt.getTime(),
            }
          : null,
      };
    }),
  };
}

export async function bookForStudent(
  identity: StudentSessionClaims,
  classId: string,
) {
  const member = await findMember(identity);
  if (!member) {
    throw new OsmkdvizhServiceError(
      "Сначала привяжите номер телефона в Telegram-боте студии.",
      409,
    );
  }
  const [studioClass] = await db
    .select({ startsAt: omskdvizhClassesTable.startsAt })
    .from(omskdvizhClassesTable)
    .where(eq(omskdvizhClassesTable.id, classId))
    .limit(1);
  if (!studioClass) {
    throw new OsmkdvizhServiceError("Занятие не найдено.", 404);
  }
  if (studioClass.startsAt < new Date()) {
    throw new OsmkdvizhServiceError(
      "Можно записаться только на будущее занятие.",
      409,
    );
  }
  return bookClass(classId, member.id);
}

export async function cancelStudentBooking(
  identity: StudentSessionClaims,
  bookingId: string,
) {
  const member = await findMember(identity);
  if (!member) {
    throw new OsmkdvizhServiceError("Профиль ученика не привязан.", 409);
  }
  const [booking] = await db
    .select({ id: omskdvizhBookingsTable.id })
    .from(omskdvizhBookingsTable)
    .where(
      and(
        eq(omskdvizhBookingsTable.id, bookingId),
        eq(omskdvizhBookingsTable.memberId, member.id),
      ),
    )
    .limit(1);
  if (!booking) {
    throw new OsmkdvizhServiceError("Запись не найдена.", 404);
  }
  return cancelBooking(booking.id);
}

export async function requestStudentFreeze(
  identity: StudentSessionClaims,
  days: number,
) {
  const member = await findMember(identity);
  if (!member) {
    throw new OsmkdvizhServiceError("Профиль ученика не привязан.", 409);
  }
  return db.transaction(async (tx) => {
    const [membership] = await tx
      .select()
      .from(omskdvizhMembershipsTable)
      .where(
        and(
          eq(omskdvizhMembershipsTable.memberId, member.id),
          eq(omskdvizhMembershipsTable.status, "active"),
          eq(omskdvizhMembershipsTable.paymentStatus, "confirmed"),
          gte(omskdvizhMembershipsTable.validUntil, omskToday()),
        ),
      )
      .orderBy(desc(omskdvizhMembershipsTable.createdAt))
      .limit(1)
      .for("update");
    if (!membership || membership.isFrozen) {
      throw new OsmkdvizhServiceError(
        "Активный абонемент нельзя заморозить.",
        409,
      );
    }
    if (days > membership.freezeDaysLeft) {
      throw new OsmkdvizhServiceError(
        `Остаток заморозки по тарифу — ${membership.freezeDaysLeft} дн.`,
        409,
      );
    }
    const [pending] = await tx
      .select({ id: omskdvizhFreezeRequestsTable.id })
      .from(omskdvizhFreezeRequestsTable)
      .where(
        and(
          eq(omskdvizhFreezeRequestsTable.membershipId, membership.id),
          eq(omskdvizhFreezeRequestsTable.status, "pending"),
        ),
      )
      .limit(1);
    if (pending) {
      throw new OsmkdvizhServiceError(
        "По этому абонементу уже ожидается решение о заморозке.",
        409,
      );
    }
    const [request] = await tx
      .insert(omskdvizhFreezeRequestsTable)
      .values({
        memberId: member.id,
        membershipId: membership.id,
        days,
        status: "pending",
      })
      .returning();
    return { id: request.id, days: request.days, status: request.status };
  });
}

export async function createStudentTrialRequest(
  identity: StudentSessionClaims,
  classId: string,
  phone?: string,
) {
  const [studioClass] = await db
    .select({ id: omskdvizhClassesTable.id, startsAt: omskdvizhClassesTable.startsAt })
    .from(omskdvizhClassesTable)
    .where(eq(omskdvizhClassesTable.id, classId))
    .limit(1);
  if (!studioClass) {
    throw new OsmkdvizhServiceError("Занятие не найдено.", 404);
  }
  if (studioClass.startsAt < new Date()) {
    throw new OsmkdvizhServiceError(
      "Для пробного занятия выберите будущую группу.",
      409,
    );
  }
  const normalizedPhone = phone ? `+${normalizePhone(phone)}` : null;
  if (normalizedPhone && normalizePhone(normalizedPhone).length < 8) {
    throw new OsmkdvizhServiceError("Проверьте номер телефона.", 400);
  }
  const recent = await db
    .select({ id: omskdvizhTrialRequestsTable.id })
    .from(omskdvizhTrialRequestsTable)
    .where(
      and(
        eq(omskdvizhTrialRequestsTable.provider, identity.provider),
        eq(omskdvizhTrialRequestsTable.externalUserId, identity.externalUserId),
        eq(omskdvizhTrialRequestsTable.status, "pending"),
        gte(
          omskdvizhTrialRequestsTable.createdAt,
          new Date(Date.now() - 24 * 60 * 60 * 1000),
        ),
      ),
    )
    .limit(3);
  if (recent.length >= 3) {
    throw new OsmkdvizhServiceError(
      "У вас уже есть несколько заявок на рассмотрении.",
      429,
    );
  }
  const [request] = await db
    .insert(omskdvizhTrialRequestsTable)
    .values({
      classId,
      provider: identity.provider,
      externalUserId: identity.externalUserId,
      displayName: identity.displayName,
      phone: normalizedPhone,
      status: "pending",
    })
    .returning();
  return {
    id: request.id,
    classId: request.classId,
    status: request.status,
  };
}

export async function getFreezeRequestNotification(requestId: string) {
  const [request] = await db
    .select({
      memberId: omskdvizhFreezeRequestsTable.memberId,
      membershipId: omskdvizhFreezeRequestsTable.membershipId,
      days: omskdvizhFreezeRequestsTable.days,
      status: omskdvizhFreezeRequestsTable.status,
    })
    .from(omskdvizhFreezeRequestsTable)
    .where(eq(omskdvizhFreezeRequestsTable.id, requestId))
    .limit(1);
  if (!request) return null;
  const [member] = await db
    .select({
      name: omskdvizhMembersTable.fullName,
      phone: omskdvizhMembersTable.phone,
    })
    .from(omskdvizhMembersTable)
    .where(eq(omskdvizhMembersTable.id, request.memberId))
    .limit(1);
  const [membership] = await db
    .select({ title: omskdvizhMembershipsTable.title })
    .from(omskdvizhMembershipsTable)
    .where(eq(omskdvizhMembershipsTable.id, request.membershipId))
    .limit(1);
  return { ...request, member, plan: membership?.title ?? "Абонемент" };
}

export async function linkTelegramByPhone(
  externalUserId: string,
  fromUserId: string,
  phone: string,
): Promise<{ linked: boolean; alreadyLinked: boolean }> {
  if (externalUserId !== fromUserId || !/^\d{1,20}$/.test(externalUserId)) {
    return { linked: false, alreadyLinked: false };
  }
  const digits = normalizePhone(phone);
  if (digits.length < 8) return { linked: false, alreadyLinked: false };
  try {
    return await db.transaction(async (tx) => {
      const [member] = await tx
        .select()
        .from(omskdvizhMembersTable)
        .where(
          sql`regexp_replace(${omskdvizhMembersTable.phone}, '[^0-9]', '', 'g') = ${digits}`,
        )
        .limit(1)
        .for("update");
      if (!member) return { linked: false, alreadyLinked: false };
      if (member.telegramChatId === externalUserId) {
        return { linked: true, alreadyLinked: true };
      }
      if (member.telegramChatId) {
        return { linked: false, alreadyLinked: false };
      }
      await tx
        .update(omskdvizhMembersTable)
        .set({ telegramChatId: externalUserId })
        .where(
          and(
            eq(omskdvizhMembersTable.id, member.id),
            or(
              isNull(omskdvizhMembersTable.telegramChatId),
              eq(omskdvizhMembersTable.telegramChatId, externalUserId),
            ),
          ),
        );
      return { linked: true, alreadyLinked: false };
    });
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "23505"
    ) {
      return { linked: false, alreadyLinked: false };
    }
    throw error;
  }
}

export async function resolveTelegramNotificationTarget(memberId: string) {
  const [member] = await db
    .select({
      chatId: omskdvizhMembersTable.telegramChatId,
      name: omskdvizhMembersTable.fullName,
    })
    .from(omskdvizhMembersTable)
    .where(eq(omskdvizhMembersTable.id, memberId))
    .limit(1);
  return member?.chatId
    ? { chatId: member.chatId, name: member.name }
    : null;
}

export async function resolveTrialNotification(requestId: string) {
  const [request] = await db
    .select({
      displayName: omskdvizhTrialRequestsTable.displayName,
      phone: omskdvizhTrialRequestsTable.phone,
      classId: omskdvizhTrialRequestsTable.classId,
    })
    .from(omskdvizhTrialRequestsTable)
    .where(eq(omskdvizhTrialRequestsTable.id, requestId))
    .limit(1);
  if (!request) return null;
  const [studioClass] = await db
    .select({ title: omskdvizhClassesTable.title, startsAt: omskdvizhClassesTable.startsAt })
    .from(omskdvizhClassesTable)
    .where(eq(omskdvizhClassesTable.id, request.classId))
    .limit(1);
  return {
    ...request,
    classTitle: studioClass?.title ?? "Занятие",
    startsAt: studioClass?.startsAt ?? null,
  };
}

export async function resolveMembershipNotification(membershipId: string) {
  const [membership] = await db
    .select()
    .from(omskdvizhMembershipsTable)
    .where(eq(omskdvizhMembershipsTable.id, membershipId))
    .limit(1);
  if (!membership) return null;
  const [member] = await db
    .select({
      id: omskdvizhMembersTable.id,
      name: omskdvizhMembersTable.fullName,
      chatId: omskdvizhMembersTable.telegramChatId,
      phone: omskdvizhMembersTable.phone,
    })
    .from(omskdvizhMembersTable)
    .where(eq(omskdvizhMembersTable.id, membership.memberId))
    .limit(1);
  return member
    ? { ...membership, member }
    : null;
}

export async function setMembershipPaymentStatus(
  membershipId: string,
  status: "confirmed" | "rejected",
) {
  return db.transaction(async (tx) => {
    const [membership] = await tx
      .select()
      .from(omskdvizhMembershipsTable)
      .where(eq(omskdvizhMembershipsTable.id, membershipId))
      .for("update");
    if (!membership) return { changed: false, memberId: null, status: null };
    if (membership.paymentStatus !== "pending") {
      return {
        changed: false,
        memberId: membership.memberId,
        status: membership.paymentStatus as "pending" | "confirmed" | "rejected",
      };
    }
    await tx
      .update(omskdvizhMembershipsTable)
      .set({ paymentStatus: status })
      .where(eq(omskdvizhMembershipsTable.id, membership.id));
    return { changed: true, memberId: membership.memberId, status };
  });
}

export async function setTrialRequestStatus(
  requestId: string,
  status: "contacted" | "closed",
) {
  return db.transaction(async (tx) => {
    const [request] = await tx
      .select()
      .from(omskdvizhTrialRequestsTable)
      .where(eq(omskdvizhTrialRequestsTable.id, requestId))
      .for("update");
    if (!request) {
      throw new OsmkdvizhServiceError("Заявка на пробное не найдена.", 404);
    }
    if (
      request.status === "closed" ||
      request.status === status ||
      (request.status !== "pending" && request.status !== "contacted")
    ) {
      return { id: request.id, status: request.status, changed: false };
    }
    const [updated] = await tx
      .update(omskdvizhTrialRequestsTable)
      .set({ status })
      .where(eq(omskdvizhTrialRequestsTable.id, request.id))
      .returning({ id: omskdvizhTrialRequestsTable.id, status: omskdvizhTrialRequestsTable.status });
    return {
      id: updated.id,
      status: updated.status,
      changed: true,
    };
  });
}

export async function decideFreezeRequest(
  requestId: string,
  decision: "approved" | "rejected",
) {
  return db.transaction(async (tx) => {
    const [request] = await tx
      .select()
      .from(omskdvizhFreezeRequestsTable)
      .where(eq(omskdvizhFreezeRequestsTable.id, requestId))
      .for("update");
    if (!request) return { changed: false, memberId: null, status: null };
    if (request.status !== "pending") {
      return {
        changed: false,
        memberId: request.memberId,
        status: request.status as "pending" | "approved" | "rejected",
        membershipId: request.membershipId,
        days: request.days,
      };
    }
    if (decision === "approved") {
      const [membership] = await tx
        .select()
        .from(omskdvizhMembershipsTable)
        .where(eq(omskdvizhMembershipsTable.id, request.membershipId))
        .for("update");
      if (
        !membership ||
        membership.memberId !== request.memberId ||
        membership.status !== "active" ||
        membership.isFrozen ||
        membership.freezeDaysLeft < request.days
      ) {
        throw new OsmkdvizhServiceError(
          "Абонемент больше не подходит для этой заморозки.",
          409,
        );
      }
      await tx
        .update(omskdvizhMembershipsTable)
        .set({
          validUntil: shiftDate(membership.validUntil, request.days),
          freezeDaysLeft: membership.freezeDaysLeft - request.days,
        })
        .where(eq(omskdvizhMembershipsTable.id, membership.id));
    }
    await tx
      .update(omskdvizhFreezeRequestsTable)
      .set({ status: decision, reviewedAt: new Date() })
      .where(eq(omskdvizhFreezeRequestsTable.id, request.id));
    return {
      changed: true,
      memberId: request.memberId,
      membershipId: request.membershipId,
      days: request.days,
      status: decision,
    };
  });
}

export async function getClassNotification(classId: string) {
  const [studioClass] = await db
    .select({ title: omskdvizhClassesTable.title })
    .from(omskdvizhClassesTable)
    .where(eq(omskdvizhClassesTable.id, classId))
    .limit(1);
  return studioClass?.title ?? "занятие";
}

export async function getMembershipTelegramTarget(membershipId: string) {
  const [membership] = await db
    .select({ memberId: omskdvizhMembershipsTable.memberId })
    .from(omskdvizhMembershipsTable)
    .where(eq(omskdvizhMembershipsTable.id, membershipId))
    .limit(1);
  return membership
    ? resolveTelegramNotificationTarget(membership.memberId)
    : null;
}
