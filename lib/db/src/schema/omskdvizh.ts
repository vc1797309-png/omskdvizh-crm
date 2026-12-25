import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const omskdvizhStudiosTable = pgTable(
  "omskdvizh_studios",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchName: text("branch_name").notNull(),
    hallName: text("hall_name").notNull(),
    maxCapacity: integer("max_capacity").notNull().default(12),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("omskdvizh_studios_branch_hall_uq").on(
      table.branchName,
      table.hallName,
    ),
    check("omskdvizh_studios_capacity_positive", sql`${table.maxCapacity} > 0`),
  ],
);

export const omskdvizhMembersTable = pgTable(
  "omskdvizh_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fullName: text("full_name").notNull(),
    childName: text("child_name"),
    phone: text("phone").notNull(),
    telegramChatId: text("telegram_chat_id"),
    vkUserId: text("vk_user_id"),
    qrToken: text("qr_token").notNull().unique(),
    branchName: text("branch_name").notNull(),
    lastVisitAt: timestamp("last_visit_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("omskdvizh_members_phone_uq").on(table.phone),
    uniqueIndex("omskdvizh_members_telegram_chat_uq").on(table.telegramChatId),
    uniqueIndex("omskdvizh_members_vk_user_uq").on(table.vkUserId),
    index("omskdvizh_members_created_at_idx").on(table.createdAt),
    check(
      "omskdvizh_members_full_name_nonempty",
      sql`length(trim(${table.fullName})) > 0`,
    ),
  ],
);

export const omskdvizhMembershipsTable = pgTable(
  "omskdvizh_memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => omskdvizhMembersTable.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    direction: text("direction").notNull(),
    totalClasses: integer("total_classes").notNull(),
    remainingClasses: integer("remaining_classes").notNull(),
    pricePaid: integer("price_paid").notNull(),
    validUntil: date("valid_until", { mode: "string" }).notNull(),
    freezeDaysLeft: integer("freeze_days_left").notNull().default(14),
    isFrozen: boolean("is_frozen").notNull().default(false),
    status: text("status").notNull().default("active"),
    paymentStatus: text("payment_status").notNull().default("confirmed"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("omskdvizh_memberships_member_created_idx").on(
      table.memberId,
      table.createdAt,
    ),
    index("omskdvizh_memberships_status_expiry_idx").on(
      table.status,
      table.validUntil,
    ),
    check(
      "omskdvizh_memberships_counts_valid",
      sql`${table.totalClasses} > 0
        AND ${table.remainingClasses} >= 0
        AND ${table.remainingClasses} <= ${table.totalClasses}`,
    ),
    check(
      "omskdvizh_memberships_amounts_nonnegative",
      sql`${table.pricePaid} >= 0 AND ${table.freezeDaysLeft} >= 0`,
    ),
    check(
      "omskdvizh_memberships_status_valid",
      sql`${table.status} IN ('active', 'frozen', 'expired')`,
    ),
    check(
      "omskdvizh_memberships_payment_status_valid",
      sql`${table.paymentStatus} IN ('pending', 'confirmed', 'rejected')`,
    ),
  ],
);

export const omskdvizhClassesTable = pgTable(
  "omskdvizh_classes_schedule",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studioId: uuid("studio_id")
      .notNull()
      .references(() => omskdvizhStudiosTable.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    classType: text("class_type").notNull(),
    trainerName: text("trainer_name").notNull(),
    trainerBaseRate: integer("trainer_base_rate").notNull().default(800),
    trainerPerStudentBonus: integer("trainer_per_student_bonus")
      .notNull()
      .default(100),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull().default(60),
    capacity: integer("capacity").notNull().default(12),
    level: text("level").notNull().default("Любой уровень"),
  },
  (table) => [
    index("omskdvizh_classes_starts_at_idx").on(table.startsAt),
    index("omskdvizh_classes_studio_starts_at_idx").on(
      table.studioId,
      table.startsAt,
    ),
    check(
      "omskdvizh_classes_valid_amounts",
      sql`${table.trainerBaseRate} >= 0
        AND ${table.trainerPerStudentBonus} >= 0
        AND ${table.durationMinutes} > 0
        AND ${table.capacity} > 0`,
    ),
  ],
);

export const omskdvizhBookingsTable = pgTable(
  "omskdvizh_bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    classId: uuid("class_id")
      .notNull()
      .references(() => omskdvizhClassesTable.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => omskdvizhMembersTable.id, { onDelete: "cascade" }),
    membershipId: uuid("membership_id").references(
      () => omskdvizhMembershipsTable.id,
      { onDelete: "set null" },
    ),
    status: text("status").notNull().default("booked"),
    waitlistPosition: integer("waitlist_position"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("omskdvizh_bookings_class_member_uq").on(
      table.classId,
      table.memberId,
    ),
    index("omskdvizh_bookings_class_status_waitlist_idx").on(
      table.classId,
      table.status,
      table.waitlistPosition,
    ),
    check(
      "omskdvizh_bookings_status_valid",
      sql`${table.status} IN ('booked', 'waitlist', 'attended', 'no_show', 'cancelled')`,
    ),
    check(
      "omskdvizh_bookings_waitlist_position_valid",
      sql`${table.waitlistPosition} IS NULL OR ${table.waitlistPosition} > 0`,
    ),
  ],
);

export const omskdvizhFreezeRequestsTable = pgTable(
  "omskdvizh_freeze_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => omskdvizhMembersTable.id, { onDelete: "cascade" }),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => omskdvizhMembershipsTable.id, { onDelete: "cascade" }),
    days: integer("days").notNull(),
    status: text("status").notNull().default("pending"),
    requestedAt: timestamp("requested_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (table) => [
    index("omskdvizh_freeze_requests_member_date_idx").on(
      table.memberId,
      table.requestedAt,
    ),
    check("omskdvizh_freeze_requests_days_valid", sql`${table.days} > 0`),
    check(
      "omskdvizh_freeze_requests_status_valid",
      sql`${table.status} IN ('pending', 'approved', 'rejected')`,
    ),
  ],
);

export const omskdvizhTrialRequestsTable = pgTable(
  "omskdvizh_trial_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    classId: uuid("class_id")
      .notNull()
      .references(() => omskdvizhClassesTable.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    externalUserId: text("external_user_id").notNull(),
    displayName: text("display_name").notNull(),
    phone: text("phone"),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("omskdvizh_trial_requests_class_created_idx").on(
      table.classId,
      table.createdAt,
    ),
    index("omskdvizh_trial_requests_identity_idx").on(
      table.provider,
      table.externalUserId,
      table.createdAt,
    ),
    check(
      "omskdvizh_trial_requests_provider_valid",
      sql`${table.provider} IN ('telegram', 'vk')`,
    ),
    check(
      "omskdvizh_trial_requests_status_valid",
      sql`${table.status} IN ('pending', 'contacted', 'closed')`,
    ),
    check(
      "omskdvizh_trial_requests_name_nonempty",
      sql`length(trim(${table.displayName})) > 0`,
    ),
  ],
);

export const omskdvizhLoginAttemptsTable = pgTable(
  "omskdvizh_login_attempts",
  {
    ipHash: text("ip_hash").primaryKey(),
    windowStartedAt: timestamp("window_started_at", {
      withTimezone: true,
    }).notNull(),
    attempts: integer("attempts").notNull(),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
  },
  (table) => [
    check("omskdvizh_login_attempts_nonnegative", sql`${table.attempts} >= 0`),
  ],
);

export const insertOsmkdvizhStudioSchema = createInsertSchema(
  omskdvizhStudiosTable,
).omit({ id: true, createdAt: true });
export const insertOsmkdvizhMemberSchema = createInsertSchema(
  omskdvizhMembersTable,
).omit({ id: true, createdAt: true, lastVisitAt: true });
export const insertOsmkdvizhMembershipSchema = createInsertSchema(
  omskdvizhMembershipsTable,
).omit({ id: true, createdAt: true });
export const insertOsmkdvizhClassSchema = createInsertSchema(
  omskdvizhClassesTable,
).omit({ id: true });
export const insertOsmkdvizhBookingSchema = createInsertSchema(
  omskdvizhBookingsTable,
).omit({ id: true, createdAt: true });
export const insertOsmkdvizhFreezeRequestSchema = createInsertSchema(
  omskdvizhFreezeRequestsTable,
).omit({ id: true, requestedAt: true, reviewedAt: true });
export const insertOsmkdvizhTrialRequestSchema = createInsertSchema(
  omskdvizhTrialRequestsTable,
).omit({ id: true, createdAt: true });

export type InsertOsmkdvizhStudio = z.infer<typeof insertOsmkdvizhStudioSchema>;
export type InsertOsmkdvizhMember = z.infer<typeof insertOsmkdvizhMemberSchema>;
export type InsertOsmkdvizhMembership = z.infer<
  typeof insertOsmkdvizhMembershipSchema
>;
export type InsertOsmkdvizhClass = z.infer<typeof insertOsmkdvizhClassSchema>;
export type InsertOsmkdvizhBooking = z.infer<
  typeof insertOsmkdvizhBookingSchema
>;
export type InsertOsmkdvizhFreezeRequest = z.infer<
  typeof insertOsmkdvizhFreezeRequestSchema
>;
export type InsertOsmkdvizhTrialRequest = z.infer<
  typeof insertOsmkdvizhTrialRequestSchema
>;

export type OsmkdvizhStudio = typeof omskdvizhStudiosTable.$inferSelect;
export type OsmkdvizhMember = typeof omskdvizhMembersTable.$inferSelect;
export type OsmkdvizhMembership = typeof omskdvizhMembershipsTable.$inferSelect;
export type OsmkdvizhClass = typeof omskdvizhClassesTable.$inferSelect;
export type OsmkdvizhBooking = typeof omskdvizhBookingsTable.$inferSelect;
export type OsmkdvizhFreezeRequest =
  typeof omskdvizhFreezeRequestsTable.$inferSelect;
export type OsmkdvizhTrialRequest =
  typeof omskdvizhTrialRequestsTable.$inferSelect;
