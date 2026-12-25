import { timingSafeEqual } from "node:crypto";
import { Router, type IRouter } from "express";
import {
  decideFreezeRequest,
  linkTelegramByPhone,
  setMembershipPaymentStatus,
} from "../lib/omskdvizh-student-service";
import {
  buildStudentCookieHeader,
  createStudentCookieValue,
  getStudentCookieName,
  isStudentLinked,
  studentSessionFromRequest,
  verifyTelegramInitData,
  verifyVkLaunchParams,
  clearStudentCookieHeader,
  telegramLoginConfigured,
  vkMiniAppConfigured,
} from "../lib/omskdvizh-student-auth";
import {
  BookOsmkdvizhStudentClassBody,
  BookOsmkdvizhStudentClassResponse,
  CancelOsmkdvizhStudentBookingParams,
  CancelOsmkdvizhStudentBookingResponse,
  GetOsmkdvizhStudentProfileResponse,
  GetOsmkdvizhStudentQrResponse,
  GetOsmkdvizhStudentScheduleResponse,
  GetOsmkdvizhStudentSessionResponse,
  HandleOsmkdvizhTelegramWebhookBody,
  HandleOsmkdvizhTelegramWebhookResponse,
  LoginOsmkdvizhStudentTelegramBody,
  LoginOsmkdvizhStudentTelegramResponse,
  LoginOsmkdvizhStudentVkBody,
  LoginOsmkdvizhStudentVkResponse,
  RequestOsmkdvizhStudentFreezeBody,
  RequestOsmkdvizhStudentFreezeResponse,
  RequestOsmkdvizhTrialBody,
  RequestOsmkdvizhTrialResponse,
} from "@workspace/api-zod";
import {
  bookForStudent,
  cancelStudentBooking,
  createStudentTrialRequest,
  getStudentProfile,
  getStudentQrPass,
  getStudentSchedule,
  requestStudentFreeze,
} from "../lib/omskdvizh-student-service";
import { OsmkdvizhServiceError } from "../lib/omskdvizh-service";
import {
  sendAdminBestEffort,
  sendStudentDecisionBestEffort,
  sendTelegramStartMessages,
  sendTelegramContactResult,
  telegramAdminChatId,
  telegramWebhookConfigured,
  telegramWebhookSecret,
  callTelegramApi,
  sendWaitlistPromoNotice,
} from "../lib/omskdvizh-telegram";

const router: IRouter = Router();

function secureEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

function reportError(
  req: Parameters<Parameters<IRouter["get"]>[1]>[0],
  res: Parameters<Parameters<IRouter["get"]>[1]>[1],
  error: unknown,
): void {
  if (error instanceof OsmkdvizhServiceError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const code =
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
      ? error.code
      : undefined;
  if (code === "23505") {
    res.status(409).json({ error: "Эта запись уже связана с другим профилем." });
    return;
  }
  req.log.error({ err: error }, "OmskDvizh student request failed");
  res.status(500).json({ error: "Внутренняя ошибка сервера." });
}

function getStudentIdentity(req: Parameters<Parameters<IRouter["get"]>[1]>[0]) {
  const identity = studentSessionFromRequest(req);
  if (!identity) {
    throw new OsmkdvizhServiceError("Требуется подтверждённый вход ученика.", 401);
  }
  return identity;
}

function bookingResult(result: {
  booking: {
    id: string;
    classId: string;
    memberId: string;
    status: string;
    createdAt: Date;
  };
  promotedMemberId: string | null;
  replayed: boolean;
}) {
  return {
    booking: {
      id: result.booking.id,
      classId: result.booking.classId,
      memberId: result.booking.memberId,
      status: result.booking.status,
      created: result.booking.createdAt.getTime(),
    },
    promotedMemberId: result.promotedMemberId,
    replayed: result.replayed,
  };
}

router.post("/omskdvizh/auth/telegram", async (req, res): Promise<void> => {
  const parsed = LoginOsmkdvizhStudentTelegramBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Откройте Mini App заново из Telegram." });
    return;
  }
  try {
    if (!telegramLoginConfigured()) {
      throw new OsmkdvizhServiceError(
        "Вход через Telegram пока не настроен.",
        503,
      );
    }
    const identity = verifyTelegramInitData(parsed.data.initData);
    const { value, expiresAt } = createStudentCookieValue(identity);
    const linked = await isStudentLinked(identity);
    res.setHeader("Set-Cookie", buildStudentCookieHeader(value));
    res.json(
      LoginOsmkdvizhStudentTelegramResponse.parse({
        authenticated: true,
        linked,
        displayName: identity.displayName,
        username: identity.username,
        provider: identity.provider,
        expiresAt,
      }),
    );
  } catch (error) {
    reportError(req, res, error);
  }
});

router.post("/omskdvizh/auth/vk", async (req, res): Promise<void> => {
  const parsed = LoginOsmkdvizhStudentVkBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Откройте Mini App заново из ВКонтакте." });
    return;
  }
  try {
    if (!vkMiniAppConfigured()) {
      throw new OsmkdvizhServiceError(
        "Вход через VK Mini Apps пока не настроен.",
        503,
      );
    }
    const identity = verifyVkLaunchParams(parsed.data.launchParams);
    const { value, expiresAt } = createStudentCookieValue(identity);
    const linked = await isStudentLinked(identity);
    res.setHeader("Set-Cookie", buildStudentCookieHeader(value));
    res.json(
      LoginOsmkdvizhStudentVkResponse.parse({
        authenticated: true,
        linked,
        displayName: identity.displayName,
        username: identity.username,
        provider: identity.provider,
        expiresAt,
      }),
    );
  } catch (error) {
    reportError(req, res, error);
  }
});

router.get("/omskdvizh/student/session", async (req, res): Promise<void> => {
  try {
    const identity = studentSessionFromRequest(req);
    if (!identity) {
      res.json(
        GetOsmkdvizhStudentSessionResponse.parse({
          authenticated: false,
          linked: false,
          displayName: "",
          username: null,
          provider: null,
          expiresAt: null,
        }),
      );
      return;
    }
    res.json(
      GetOsmkdvizhStudentSessionResponse.parse({
        authenticated: true,
        linked: await isStudentLinked(identity),
        displayName: identity.displayName,
        username: identity.username,
        provider: identity.provider,
        expiresAt: new Date(identity.exp).toISOString(),
      }),
    );
  } catch (error) {
    reportError(req, res, error);
  }
});

router.post("/omskdvizh/student/logout", (req, res): void => {
  if (req.headers.cookie?.includes(`${getStudentCookieName()}=`)) {
    res.setHeader("Set-Cookie", clearStudentCookieHeader());
  }
  res.status(204).end();
});

router.get("/omskdvizh/student/profile", async (req, res): Promise<void> => {
  try {
    const result = await getStudentProfile(getStudentIdentity(req));
    res.json(GetOsmkdvizhStudentProfileResponse.parse(result));
  } catch (error) {
    reportError(req, res, error);
  }
});

router.get("/omskdvizh/student/qr", async (req, res): Promise<void> => {
  try {
    const pass = await getStudentQrPass(getStudentIdentity(req));
    res.json(GetOsmkdvizhStudentQrResponse.parse(pass));
  } catch (error) {
    reportError(req, res, error);
  }
});

router.get("/omskdvizh/student/schedule", async (req, res): Promise<void> => {
  try {
    const identity = studentSessionFromRequest(req);
    const result = await getStudentSchedule(identity ?? undefined);
    res.json(GetOsmkdvizhStudentScheduleResponse.parse(result));
  } catch (error) {
    reportError(req, res, error);
  }
});

router.post("/omskdvizh/student/bookings", async (req, res): Promise<void> => {
  const parsed = BookOsmkdvizhStudentClassBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Выберите занятие для записи." });
    return;
  }
  try {
    const result = await bookForStudent(
      getStudentIdentity(req),
      parsed.data.classId,
    );
    if (result.promotedMemberId) {
      await sendWaitlistPromotionSafely(result.promotedMemberId, result.booking.classId);
    }
    res.json(BookOsmkdvizhStudentClassResponse.parse(bookingResult(result)));
  } catch (error) {
    reportError(req, res, error);
  }
});

router.post(
  "/omskdvizh/student/bookings/:bookingId/cancel",
  async (req, res): Promise<void> => {
    const parsed = CancelOsmkdvizhStudentBookingParams.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: "Некорректный номер записи." });
      return;
    }
    try {
      const result = await cancelStudentBooking(
        getStudentIdentity(req),
        parsed.data.bookingId,
      );
      if (result.promotedMemberId) {
        await sendWaitlistPromotionSafely(
          result.promotedMemberId,
          result.booking.classId,
        );
      }
      res.json(
        CancelOsmkdvizhStudentBookingResponse.parse(bookingResult(result)),
      );
    } catch (error) {
      reportError(req, res, error);
    }
  },
);

router.post("/omskdvizh/student/freeze", async (req, res): Promise<void> => {
  const parsed = RequestOsmkdvizhStudentFreezeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Проверьте число дней заморозки." });
    return;
  }
  try {
    const request = await requestStudentFreeze(
      getStudentIdentity(req),
      parsed.data.days,
    );
    await sendAdminBestEffort("freeze", request.id, (status) => {
      req.log.warn({ status }, "Telegram freeze notification failed");
    });
    res.status(201).json(RequestOsmkdvizhStudentFreezeResponse.parse(request));
  } catch (error) {
    reportError(req, res, error);
  }
});

router.post("/omskdvizh/student/trials", async (req, res): Promise<void> => {
  const parsed = RequestOsmkdvizhTrialBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Проверьте данные заявки." });
    return;
  }
  try {
    const request = await createStudentTrialRequest(
      getStudentIdentity(req),
      parsed.data.classId,
      parsed.data.phone,
    );
    await sendAdminBestEffort("trial", request.id, (status) => {
      req.log.warn({ status }, "Telegram trial notification failed");
    });
    res.status(201).json(RequestOsmkdvizhTrialResponse.parse(request));
  } catch (error) {
    reportError(req, res, error);
  }
});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

type TelegramMessage = {
  message_id?: number;
  text?: string;
  chat?: { id?: number; type?: string };
  from?: { id?: number };
  contact?: { phone_number?: string; user_id?: number };
};

type TelegramCallback = {
  id?: string;
  data?: string;
  message?: { chat?: { id?: number } };
};

async function processTelegramUpdate(
  update: Record<string, unknown>,
  req: Parameters<Parameters<IRouter["post"]>[1]>[0],
): Promise<void> {
  const message = isPlainObject(update.message)
    ? (update.message as TelegramMessage)
    : null;
  if (message?.chat?.type === "private" && message.chat.id && message.from?.id === message.chat.id) {
    const chatId = message.chat.id;
    const contact = message.contact;
    if (
      contact?.phone_number &&
      contact.user_id !== undefined &&
      Number.isInteger(contact.user_id)
    ) {
      const result =
        contact.user_id === message.from.id
          ? await linkTelegramByPhone(
              String(chatId),
              String(message.from.id),
              contact.phone_number,
            )
          : { linked: false, alreadyLinked: false };
      await sendTelegramContactResult(chatId, result.linked);
      return;
    }
    if (message.text?.split(/\s+/, 1)[0]?.startsWith("/start")) {
      await sendTelegramStartMessages(chatId);
    }
    return;
  }

  const callback = isPlainObject(update.callback_query)
    ? (update.callback_query as TelegramCallback)
    : null;
  if (!callback?.id || !callback.data) return;
  const chatId = callback.message?.chat?.id;
  const adminChatId = telegramAdminChatId();
  if (!adminChatId || String(chatId) !== adminChatId) {
    await callTelegramApi("answerCallbackQuery", {
      callback_query_id: callback.id,
      text: "Нет доступа к этому действию.",
      show_alert: true,
    });
    return;
  }

  const paymentDecision = /^(pay_confirm|reject:payment):([0-9a-f-]{36})$/i.exec(
    callback.data,
  );
  const freezeDecision = /^(freeze_ok|reject:freeze):([0-9a-f-]{36})$/i.exec(
    callback.data,
  );
  if (paymentDecision) {
    const status =
      paymentDecision[1] === "pay_confirm" ? "confirmed" : "rejected";
    const result = await setMembershipPaymentStatus(
      paymentDecision[2],
      status,
    );
    if (result.changed) {
      await sendStudentDecisionBestEffort("payment", paymentDecision[2], status);
    }
    await callTelegramApi("answerCallbackQuery", {
      callback_query_id: callback.id,
      text: result.changed
        ? status === "confirmed"
          ? "Оплата подтверждена."
          : "Оплата отклонена."
        : "Этот абонемент уже обработан.",
    });
    return;
  }
  if (freezeDecision) {
    const status =
      freezeDecision[1] === "freeze_ok" ? "approved" : "rejected";
    const result = await decideFreezeRequest(freezeDecision[2], status);
    if (result.changed && result.memberId) {
      await sendStudentDecisionBestEffort(
        "freeze",
        result.memberId,
        status,
        result.days,
      );
    }
    await callTelegramApi("answerCallbackQuery", {
      callback_query_id: callback.id,
      text: result.changed
        ? status === "approved"
          ? "Заморозка одобрена."
          : "Запрос отклонён."
        : "Этот запрос уже обработан.",
    });
    return;
  }
  req.log.warn(
    { updateId: update.update_id },
    "Unsupported Telegram callback received",
  );
  await callTelegramApi("answerCallbackQuery", {
    callback_query_id: callback.id,
    text: "Действие не распознано.",
  });
}

async function sendWaitlistPromotionSafely(
  memberId: string,
  classId: string,
): Promise<void> {
  try {
    await sendWaitlistPromoNotice(memberId, classId);
  } catch {
    // Promotion is committed independently of Telegram delivery.
  }
}

router.post("/telegram/webhook", async (req, res): Promise<void> => {
  if (!telegramWebhookConfigured()) {
    res.json(HandleOsmkdvizhTelegramWebhookResponse.parse({ ok: true }));
    return;
  }
  const suppliedSecret = req.get("x-telegram-bot-api-secret-token") ?? "";
  const expectedSecret = telegramWebhookSecret() ?? "";
  if (!secureEqual(suppliedSecret, expectedSecret)) {
    res.status(401).json({ error: "Неверная подпись webhook." });
    return;
  }
  const parsed = HandleOsmkdvizhTelegramWebhookBody.safeParse(req.body);
  if (!parsed.success || !isPlainObject(parsed.data)) {
    res.status(400).json({ error: "Некорректное событие Telegram." });
    return;
  }
  try {
    await processTelegramUpdate(parsed.data, req);
    res.json(HandleOsmkdvizhTelegramWebhookResponse.parse({ ok: true }));
  } catch (error) {
    req.log.error(
      {
        updateId:
          isPlainObject(parsed.data) && typeof parsed.data.update_id === "number"
            ? parsed.data.update_id
            : undefined,
        error:
          error &&
          typeof error === "object" &&
          "status" in error &&
          typeof error.status === "number"
            ? error.status
            : "failed",
      },
      "Telegram webhook event failed",
    );
    res.status(500).json({ error: "Не удалось обработать событие Telegram." });
  }
});

export default router;
