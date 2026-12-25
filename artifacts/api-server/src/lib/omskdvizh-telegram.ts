import { desc, eq } from "drizzle-orm";
import {
  db,
  omskdvizhMembershipsTable,
} from "@workspace/db";
import {
  getClassNotification,
  getFreezeRequestNotification,
  getMembershipTelegramTarget,
  resolveMembershipNotification,
  resolveTelegramNotificationTarget,
  resolveTrialNotification,
} from "./omskdvizh-student-service";

type InlineKeyboard = {
  inline_keyboard: Array<Array<{ text: string; callback_data?: string; web_app?: { url: string } }>>;
};

export class TelegramDeliveryError extends Error {
  constructor(readonly status: number | null) {
    super("Telegram delivery failed");
    this.name = "TelegramDeliveryError";
  }
}

export function telegramBotConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN);
}

export function telegramAdminConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_ADMIN_CHAT_ID);
}

export function telegramWebhookConfigured(): boolean {
  return Boolean(
    process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_WEBHOOK_SECRET,
  );
}

export function telegramWebhookSecret(): string | null {
  return process.env.TELEGRAM_WEBHOOK_SECRET || null;
}

export function telegramAdminChatId(): string | null {
  return process.env.TELEGRAM_ADMIN_CHAT_ID || null;
}

export function getTelegramMiniAppUrl(): string | null {
  const candidate =
    process.env.OMSKDVIZH_PUBLIC_URL ??
    process.env.REPLIT_DOMAINS?.split(",")[0]?.trim() ??
    process.env.REPLIT_DEV_DOMAIN;
  if (!candidate) return null;
  try {
    const url = new URL(
      candidate.includes("://") ? candidate : `https://${candidate}`,
    );
    if (url.protocol !== "https:") return null;
    return new URL("/omskdvizh/student", url.origin).toString();
  } catch {
    return null;
  }
}

export async function callTelegramApi(
  method: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return false;
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new TelegramDeliveryError(null);
  }
  if (!response.ok) {
    throw new TelegramDeliveryError(response.status);
  }
  let body: { ok?: boolean } | null = null;
  try {
    body = (await response.json()) as { ok?: boolean };
  } catch {
    throw new TelegramDeliveryError(response.status);
  }
  if (body?.ok !== true) {
    throw new TelegramDeliveryError(response.status);
  }
  return true;
}

export async function sendTelegramMessage(
  chatId: string | number,
  text: string,
  replyMarkup?: InlineKeyboard | Record<string, unknown>,
): Promise<boolean> {
  return callTelegramApi("sendMessage", {
    chat_id: chatId,
    text,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

async function sendToAdmin(
  text: string,
  keyboard?: InlineKeyboard,
): Promise<boolean> {
  const chatId = telegramAdminChatId();
  if (!chatId || !telegramBotConfigured()) return false;
  return sendTelegramMessage(chatId, text, keyboard);
}

export async function notifyMembershipSale(
  membershipId: string,
): Promise<boolean> {
  if (!telegramAdminConfigured()) return false;
  const result = await resolveMembershipNotification(membershipId);
  if (!result) return false;
  const keyboard: InlineKeyboard = {
    inline_keyboard: [
      [
        {
          text: "Подтвердить оплату",
          callback_data: `pay_confirm:${membershipId}`,
        },
        {
          text: "Отклонить",
          callback_data: `reject:payment:${membershipId}`,
        },
      ],
    ],
  };
  return sendToAdmin(
    [
      "Новая продажа абонемента",
      `Клиент: ${result.member.name}`,
      `Телефон: ${result.member.phone}`,
      `Тариф: ${result.title}`,
      `Сумма: ${result.pricePaid.toLocaleString("ru-RU")} ₽`,
      "Подтвердите оплату после проверки.",
    ].join("\n"),
    keyboard,
  );
}

export async function notifyFreezeRequest(
  requestId: string,
): Promise<boolean> {
  if (!telegramAdminConfigured()) return false;
  const request = await getFreezeRequestNotification(requestId);
  if (!request) return false;
  const keyboard: InlineKeyboard = {
    inline_keyboard: [
      [
        {
          text: "Одобрить заморозку",
          callback_data: `freeze_ok:${requestId}`,
        },
        {
          text: "Отклонить",
          callback_data: `reject:freeze:${requestId}`,
        },
      ],
    ],
  };
  return sendToAdmin(
    [
      "Запрос на заморозку абонемента",
      `Клиент: ${request.member?.name ?? "не указан"}`,
      `Телефон: ${request.member?.phone ?? "не указан"}`,
      `Тариф: ${request.plan}`,
      `Дней: ${request.days}`,
    ].join("\n"),
    keyboard,
  );
}

export async function notifyTrialRequest(
  requestId: string,
): Promise<boolean> {
  if (!telegramAdminConfigured()) return false;
  const request = await resolveTrialNotification(requestId);
  if (!request) return false;
  return sendToAdmin(
    [
      "Новая заявка на пробное занятие",
      `Имя: ${request.displayName}`,
      `Телефон: ${request.phone ?? "не указан"}`,
      `Занятие: ${request.classTitle}`,
      `Начало: ${
        request.startsAt
          ? new Intl.DateTimeFormat("ru-RU", {
              timeZone: "Asia/Omsk",
              dateStyle: "medium",
              timeStyle: "short",
            }).format(request.startsAt)
          : "время уточняется"
      }`,
    ].join("\n"),
  );
}

export async function notifyWaitlistPromotion(
  memberId: string,
  classId: string,
): Promise<boolean> {
  const target = await resolveTelegramNotificationTarget(memberId);
  if (!target) return false;
  const classTitle = await getClassNotification(classId);
  return sendTelegramMessage(
    target.chatId,
    `Вам освободилось место на занятии «${classTitle}». Откройте личный кабинет, чтобы проверить запись.`,
  );
}

export async function notifyLowClassBalance(
  memberId: string,
): Promise<boolean> {
  const target = await resolveTelegramNotificationTarget(memberId);
  if (!target) return false;
  const [membership] = await db
    .select({
      remainingClasses: omskdvizhMembershipsTable.remainingClasses,
      title: omskdvizhMembershipsTable.title,
    })
    .from(omskdvizhMembershipsTable)
    .where(eq(omskdvizhMembershipsTable.memberId, memberId))
    .orderBy(desc(omskdvizhMembershipsTable.createdAt))
    .limit(1);
  if (!membership || membership.remainingClasses !== 1) return false;
  return sendTelegramMessage(
    target.chatId,
    `В абонементе «${membership.title}» осталось одно занятие. Планируйте следующее посещение заранее.`,
  );
}

export async function notifyMembershipDecision(
  membershipId: string,
  status: "confirmed" | "rejected",
): Promise<boolean> {
  const target = await getMembershipTelegramTarget(membershipId);
  if (!target) return false;
  const message =
    status === "confirmed"
      ? "Студия подтвердила оплату абонемента. Теперь можно записываться на занятия."
      : "Студия не подтвердила оплату абонемента. Свяжитесь с администратором, если это ошибка.";
  return sendTelegramMessage(target.chatId, message);
}

export async function notifyFreezeDecision(
  memberId: string,
  days: number,
  status: "approved" | "rejected",
): Promise<boolean> {
  const target = await resolveTelegramNotificationTarget(memberId);
  if (!target) return false;
  return sendTelegramMessage(
    target.chatId,
    status === "approved"
      ? `Студия одобрила заморозку на ${days} дн. Срок абонемента обновлён.`
      : `Студия отклонила запрос на заморозку на ${days} дн. Свяжитесь с администратором, если нужны подробности.`,
  );
}

export async function sendTelegramStartMessages(
  chatId: string | number,
): Promise<void> {
  await sendTelegramMessage(chatId, "Чтобы связать абонемент с личным кабинетом, отправьте свой номер телефона кнопкой ниже.", {
    keyboard: [[{ text: "Поделиться номером телефона", request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true,
  });
  const miniAppUrl = getTelegramMiniAppUrl();
  if (miniAppUrl) {
    await sendTelegramMessage(chatId, "Расписание и личный кабинет студии доступны в мини-приложении.", {
      inline_keyboard: [
        [{ text: "Открыть кабинет ученика", web_app: { url: miniAppUrl } }],
      ],
    });
  }
}

export async function sendTelegramContactResult(
  chatId: string | number,
  linked: boolean,
): Promise<void> {
  const text = linked
    ? "Профиль связан. Теперь откройте личный кабинет ученика."
    : "Не удалось найти карточку по этому номеру. Проверьте номер или обратитесь к администратору студии.";
  const miniAppUrl = getTelegramMiniAppUrl();
  await sendTelegramMessage(chatId, text, {
    remove_keyboard: true,
  });
  if (linked && miniAppUrl) {
    await sendTelegramMessage(chatId, "Откройте личный кабинет:", {
      inline_keyboard: [
        [{ text: "Перейти в кабинет", web_app: { url: miniAppUrl } }],
      ],
    });
  }
}

export async function sendWaitlistPromoNotice(
  memberId: string,
  classId: string,
): Promise<void> {
  try {
    await notifyWaitlistPromotion(memberId, classId);
  } catch {
    // Messaging failure must not roll back a booking update.
  }
}

export async function sendLowBalanceNotice(memberId: string): Promise<void> {
  try {
    await notifyLowClassBalance(memberId);
  } catch {
    // Messaging failure must not roll back attendance.
  }
}

export async function sendAdminBestEffort(
  kind: "membership" | "freeze" | "trial",
  id: string,
  log: (error: unknown) => void,
): Promise<void> {
  try {
    if (kind === "membership") await notifyMembershipSale(id);
    if (kind === "freeze") await notifyFreezeRequest(id);
    if (kind === "trial") await notifyTrialRequest(id);
  } catch (error) {
    log(error instanceof TelegramDeliveryError ? error.status : "failed");
  }
}

export async function sendStudentDecisionBestEffort(
  kind: "payment" | "freeze",
  idOrMemberId: string,
  status: "confirmed" | "rejected" | "approved",
  days?: number,
): Promise<void> {
  try {
    if (kind === "payment" && (status === "confirmed" || status === "rejected")) {
      await notifyMembershipDecision(idOrMemberId, status);
    } else if (kind === "freeze" && (status === "approved" || status === "rejected")) {
      await notifyFreezeDecision(idOrMemberId, days ?? 0, status);
    }
  } catch {
    // Telegram callbacks stay successful even if a student notification fails.
  }
}
