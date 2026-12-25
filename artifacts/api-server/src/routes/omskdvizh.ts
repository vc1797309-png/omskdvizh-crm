import {
  BookOsmkdvizhClassBody,
  BookOsmkdvizhClassResponse,
  CancelOsmkdvizhBookingParams,
  CancelOsmkdvizhBookingResponse,
  CheckinOsmkdvizhQrBody,
  CheckinOsmkdvizhQrResponse,
  DecideOsmkdvizhFreezeRequestBody,
  DecideOsmkdvizhFreezeRequestParams,
  DecideOsmkdvizhFreezeRequestResponse,
  DecideOsmkdvizhMembershipPaymentBody,
  DecideOsmkdvizhMembershipPaymentParams,
  DecideOsmkdvizhMembershipPaymentResponse,
  DecideOsmkdvizhTrialRequestBody,
  DecideOsmkdvizhTrialRequestParams,
  DecideOsmkdvizhTrialRequestResponse,
  FreezeOsmkdvizhMembershipBody,
  FreezeOsmkdvizhMembershipParams,
  FreezeOsmkdvizhMembershipResponse,
  GetOsmkdvizhConfigResponse,
  GetOsmkdvizhMemberPrintPassParams,
  GetOsmkdvizhMemberPrintPassResponse,
  GetOsmkdvizhMemberQrParams,
  GetOsmkdvizhMemberQrResponse,
  GetOsmkdvizhSessionResponse,
  GetOsmkdvizhStateResponse,
  LoginOsmkdvizhStaffBody,
  LoginOsmkdvizhStaffResponse,
  RecordOsmkdvizhAttendanceBody,
  RecordOsmkdvizhAttendanceResponse,
  SellOsmkdvizhMembershipBody,
  SellOsmkdvizhMembershipResponse,
} from "@workspace/api-zod";
import { Router, type IRouter, type RequestHandler } from "express";
import {
  bookClass,
  buildStaffCookieHeader,
  cancelBooking,
  checkStaffPassword,
  checkinWithQr,
  clearStaffCookieHeader,
  createMemberQrPass,
  createMemberPrintPass,
  createStaffCookieValue,
  databaseConfigured,
  freezeMembership,
  getLoginAttemptKey,
  getStaffState,
  OsmkdvizhServiceError,
  staffAuthConfigured,
  staffCookieMaxAgeSeconds,
  staffCookieName,
  staffSessionFromRequest,
  recordAttendance,
  sellMembership,
} from "../lib/omskdvizh-service";
import {
  telegramLoginConfigured,
  vkMiniAppConfigured,
} from "../lib/omskdvizh-student-auth";
import {
  decideFreezeRequest,
  setMembershipPaymentStatus,
  setTrialRequestStatus,
} from "../lib/omskdvizh-student-service";
import {
  sendAdminBestEffort,
  sendLowBalanceNotice,
  sendWaitlistPromoNotice,
} from "../lib/omskdvizh-telegram";

const router: IRouter = Router();

const requireStaff: RequestHandler = (req, res, next) => {
  if (!staffSessionFromRequest(req)) {
    res.status(401).json({ error: "Требуется вход в рабочую учётную запись." });
    return;
  }
  next();
};

function handleError(
  req: Parameters<Parameters<IRouter["get"]>[1]>[0],
  res: Parameters<Parameters<IRouter["get"]>[1]>[1],
  error: unknown,
): void {
  if (error instanceof OsmkdvizhServiceError) {
    req.log.warn(
      { status: error.status, message: error.message },
      "OmskDvizh request rejected",
    );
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
    res.status(409).json({ error: "Запись с такими данными уже существует." });
    return;
  }
  req.log.error({ err: error }, "OmskDvizh request failed");
  res.status(500).json({ error: "Внутренняя ошибка сервера." });
}

function logValidationFailure(
  req: Parameters<Parameters<IRouter["get"]>[1]>[0],
  message: string,
  issues: Array<{ path: PropertyKey[]; code: string }>,
): void {
  req.log.warn(
    {
      issues: issues.map((issue) => ({
        path: issue.path.map(String),
        code: issue.code,
      })),
    },
    message,
  );
}

router.get("/omskdvizh/config", (_req, res): void => {
  const telegramAvailable = telegramLoginConfigured();
  const vkAvailable = vkMiniAppConfigured();
  res.json(
    GetOsmkdvizhConfigResponse.parse({
      databaseEnabled: databaseConfigured(),
      staffPasswordConfigured: staffAuthConfigured(),
      studentLoginAvailable:
        databaseConfigured() && (telegramAvailable || vkAvailable),
      telegramMiniAppAvailable: telegramAvailable,
      vkMiniAppAvailable: vkAvailable,
    }),
  );
});

router.get("/omskdvizh/auth/session", (req, res): void => {
  const session = staffSessionFromRequest(req);
  res.json(
    GetOsmkdvizhSessionResponse.parse({
      authenticated: Boolean(session),
      expiresAt: session?.expiresAt ?? null,
    }),
  );
});

router.post("/omskdvizh/auth/login", async (req, res): Promise<void> => {
  const parsed = LoginOsmkdvizhStaffBody.safeParse(req.body);
  if (!parsed.success) {
    logValidationFailure(req, "Invalid OmskDvizh login body", parsed.error.issues);
    res.status(400).json({ error: "Проверьте пароль." });
    return;
  }
  try {
    const ipHash = await getLoginAttemptKey(req);
    await checkStaffPassword(parsed.data.password, ipHash);
    const { value, expiresAt } = createStaffCookieValue();
    res.setHeader("Set-Cookie", buildStaffCookieHeader(value));
    res.json(
      LoginOsmkdvizhStaffResponse.parse({
        authenticated: true,
        expiresAt,
      }),
    );
  } catch (error) {
    handleError(req, res, error);
  }
});

router.post("/omskdvizh/auth/logout", (req, res): void => {
  if (req.headers.cookie?.includes(`${staffCookieName()}=`)) {
    res.setHeader("Set-Cookie", clearStaffCookieHeader());
  }
  res.status(204).end();
});

router.use(requireStaff);

router.get("/omskdvizh/state", async (req, res): Promise<void> => {
  try {
    const state = await getStaffState();
    res.json(GetOsmkdvizhStateResponse.parse(state));
  } catch (error) {
    handleError(req, res, error);
  }
});

router.post("/omskdvizh/classes/book", async (req, res): Promise<void> => {
  const parsed = BookOsmkdvizhClassBody.safeParse(req.body);
  if (!parsed.success) {
    logValidationFailure(req, "Invalid OmskDvizh booking body", parsed.error.issues);
    res.status(400).json({ error: "Не удалось оформить запись." });
    return;
  }
  try {
    const result = await bookClass(parsed.data.classId, parsed.data.memberId);
      if (result.promotedMemberId) {
        await sendWaitlistPromoNotice(
          result.promotedMemberId,
          result.booking.classId,
        ).catch(() => undefined);
      }
    res.json(
      BookOsmkdvizhClassResponse.parse({
        booking: {
          id: result.booking.id,
          classId: result.booking.classId,
          memberId: result.booking.memberId,
          status: result.booking.status,
          created: result.booking.createdAt.getTime(),
        },
        promotedMemberId: result.promotedMemberId,
        replayed: result.replayed,
      }),
    );
  } catch (error) {
    handleError(req, res, error);
  }
});

router.post(
  "/omskdvizh/bookings/:bookingId/cancel",
  async (req, res): Promise<void> => {
    const parsed = CancelOsmkdvizhBookingParams.safeParse(req.params);
    if (!parsed.success) {
      logValidationFailure(req, "Invalid OmskDvizh booking ID", parsed.error.issues);
      res.status(400).json({ error: "Некорректная запись." });
      return;
    }
    try {
      const result = await cancelBooking(parsed.data.bookingId);
      if (result.promotedMemberId) {
        await sendWaitlistPromoNotice(
          result.promotedMemberId,
          result.booking.classId,
        ).catch(() => undefined);
      }
      res.json(
        CancelOsmkdvizhBookingResponse.parse({
          booking: {
            id: result.booking.id,
            classId: result.booking.classId,
            memberId: result.booking.memberId,
            status: result.booking.status,
            created: result.booking.createdAt.getTime(),
          },
          promotedMemberId: result.promotedMemberId,
          replayed: result.replayed,
        }),
      );
    } catch (error) {
      handleError(req, res, error);
    }
  },
);

router.post("/omskdvizh/classes/attendance", async (req, res): Promise<void> => {
  const parsed = RecordOsmkdvizhAttendanceBody.safeParse(req.body);
  if (!parsed.success) {
    logValidationFailure(req, "Invalid OmskDvizh attendance body", parsed.error.issues);
    res.status(400).json({ error: "Не удалось отметить посещение." });
    return;
  }
  try {
    const result = await recordAttendance(
      parsed.data.classId,
      parsed.data.memberId,
      parsed.data.status,
    );
    if (
      result.status === "attended" &&
      !result.replayed &&
      result.remaining === 1
    ) {
      await sendLowBalanceNotice(result.memberId);
    }
    res.json(RecordOsmkdvizhAttendanceResponse.parse(result));
  } catch (error) {
    handleError(req, res, error);
  }
});

router.post("/omskdvizh/checkin/qr", async (req, res): Promise<void> => {
  const parsed = CheckinOsmkdvizhQrBody.safeParse(req.body);
  if (!parsed.success) {
    logValidationFailure(req, "Invalid OmskDvizh QR check-in body", parsed.error.issues);
    res.status(400).json({ error: "QR-пропуск не прошёл проверку." });
    return;
  }
  try {
    const result = await checkinWithQr(
      parsed.data.classId,
      parsed.data.payload,
    );
    if (
      result.status === "attended" &&
      !result.replayed &&
      result.remaining === 1
    ) {
      await sendLowBalanceNotice(result.memberId);
    }
    res.json(CheckinOsmkdvizhQrResponse.parse(result));
  } catch (error) {
    handleError(req, res, error);
  }
});

router.get(
  "/omskdvizh/members/:memberId/qr",
  async (req, res): Promise<void> => {
    const parsed = GetOsmkdvizhMemberQrParams.safeParse(req.params);
    if (!parsed.success) {
      logValidationFailure(req, "Invalid OmskDvizh QR member ID", parsed.error.issues);
      res.status(400).json({ error: "Некорректный профиль ученика." });
      return;
    }
    try {
      const pass = await createMemberQrPass(parsed.data.memberId);
      res.json(GetOsmkdvizhMemberQrResponse.parse(pass));
    } catch (error) {
      handleError(req, res, error);
    }
  },
);

router.get(
  "/omskdvizh/members/:memberId/print-pass",
  async (req, res): Promise<void> => {
    const parsed = GetOsmkdvizhMemberPrintPassParams.safeParse(req.params);
    if (!parsed.success) {
      logValidationFailure(
        req,
        "Invalid OmskDvizh print-pass member ID",
        parsed.error.issues,
      );
      res.status(400).json({ error: "Некорректный профиль ученика." });
      return;
    }
    try {
      const pass = await createMemberPrintPass(parsed.data.memberId);
      res.json(GetOsmkdvizhMemberPrintPassResponse.parse(pass));
    } catch (error) {
      handleError(req, res, error);
    }
  },
);

router.post("/omskdvizh/memberships/sell", async (req, res): Promise<void> => {
  const parsed = SellOsmkdvizhMembershipBody.safeParse(req.body);
  if (!parsed.success) {
    logValidationFailure(req, "Invalid OmskDvizh membership sale body", parsed.error.issues);
    res.status(400).json({ error: "Проверьте данные абонемента." });
    return;
  }
  try {
    const member = await sellMembership(parsed.data);
    if (member.membershipId) {
      await sendAdminBestEffort("membership", member.membershipId, (status) => {
        req.log.warn({ status }, "Telegram sale notification failed");
      });
    }
    res.status(201).json(SellOsmkdvizhMembershipResponse.parse(member));
  } catch (error) {
    handleError(req, res, error);
  }
});

router.post(
  "/omskdvizh/memberships/:membershipId/payment",
  async (req, res): Promise<void> => {
    const params = DecideOsmkdvizhMembershipPaymentParams.safeParse(req.params);
    const body = DecideOsmkdvizhMembershipPaymentBody.safeParse(req.body);
    if (!params.success || !body.success) {
      if (!params.success) {
        logValidationFailure(
          req,
          "Invalid OmskDvizh membership payment ID",
          params.error.issues,
        );
      }
      if (!body.success) {
        logValidationFailure(
          req,
          "Invalid OmskDvizh membership payment decision",
          body.error.issues,
        );
      }
      res.status(400).json({ error: "Проверьте решение по оплате." });
      return;
    }
    try {
      const result = await setMembershipPaymentStatus(
        params.data.membershipId,
        body.data.status,
      );
      if (!result.memberId || !result.status) {
        res.status(404).json({ error: "Абонемент не найден." });
        return;
      }
      res.json(
        DecideOsmkdvizhMembershipPaymentResponse.parse({
          id: params.data.membershipId,
          status: result.status,
          changed: result.changed,
        }),
      );
    } catch (error) {
      handleError(req, res, error);
    }
  },
);

router.post(
  "/omskdvizh/freeze-requests/:requestId/decision",
  async (req, res): Promise<void> => {
    const params = DecideOsmkdvizhFreezeRequestParams.safeParse(req.params);
    const body = DecideOsmkdvizhFreezeRequestBody.safeParse(req.body);
    if (!params.success || !body.success) {
      if (!params.success) {
        logValidationFailure(
          req,
          "Invalid OmskDvizh freeze request ID",
          params.error.issues,
        );
      }
      if (!body.success) {
        logValidationFailure(
          req,
          "Invalid OmskDvizh freeze decision",
          body.error.issues,
        );
      }
      res.status(400).json({ error: "Проверьте решение по заморозке." });
      return;
    }
    try {
      const result = await decideFreezeRequest(
        params.data.requestId,
        body.data.status,
      );
      if (!result.memberId || !result.status) {
        res.status(404).json({ error: "Запрос на заморозку не найден." });
        return;
      }
      res.json(
        DecideOsmkdvizhFreezeRequestResponse.parse({
          id: params.data.requestId,
          status: result.status,
          changed: result.changed,
        }),
      );
    } catch (error) {
      handleError(req, res, error);
    }
  },
);

router.post(
  "/omskdvizh/trial-requests/:requestId/decision",
  async (req, res): Promise<void> => {
    const params = DecideOsmkdvizhTrialRequestParams.safeParse(req.params);
    const body = DecideOsmkdvizhTrialRequestBody.safeParse(req.body);
    if (!params.success || !body.success) {
      if (!params.success) {
        logValidationFailure(
          req,
          "Invalid OmskDvizh trial request ID",
          params.error.issues,
        );
      }
      if (!body.success) {
        logValidationFailure(
          req,
          "Invalid OmskDvizh trial decision",
          body.error.issues,
        );
      }
      res.status(400).json({ error: "Проверьте решение по заявке." });
      return;
    }
    try {
      const result = await setTrialRequestStatus(
        params.data.requestId,
        body.data.status,
      );
      res.json(
        DecideOsmkdvizhTrialRequestResponse.parse({
          id: result.id,
          status: result.status,
          changed: result.changed,
        }),
      );
    } catch (error) {
      handleError(req, res, error);
    }
  },
);

router.post(
  "/omskdvizh/memberships/:membershipId/freeze",
  async (req, res): Promise<void> => {
    const params = FreezeOsmkdvizhMembershipParams.safeParse(req.params);
    const body = FreezeOsmkdvizhMembershipBody.safeParse(req.body);
    if (!params.success || !body.success) {
      if (!params.success) {
        logValidationFailure(req, "Invalid OmskDvizh membership ID", params.error.issues);
      }
      if (!body.success) {
        logValidationFailure(req, "Invalid OmskDvizh freeze body", body.error.issues);
      }
      res.status(400).json({ error: "Проверьте срок заморозки." });
      return;
    }
    try {
      const member = await freezeMembership(
        params.data.membershipId,
        body.data.days,
      );
      res.json(FreezeOsmkdvizhMembershipResponse.parse(member));
    } catch (error) {
      handleError(req, res, error);
    }
  },
);

export default router;
