import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { eq } from "drizzle-orm";
import { db, omskdvizhMembersTable } from "@workspace/db";
import { OsmkdvizhServiceError } from "./omskdvizh-service";

const STUDENT_COOKIE = "omskdvizh_student";
const STUDENT_SESSION_HOURS = 12;
const MAX_AUTH_AGE_SECONDS = 60 * 60;

export type StudentProvider = "telegram" | "vk";

export type StudentIdentity = {
  provider: StudentProvider;
  externalUserId: string;
  displayName: string;
  username: string | null;
};

export type StudentSessionClaims = StudentIdentity & {
  exp: number;
};

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new OsmkdvizhServiceError(
      "Настройте SESSION_SECRET длиной не менее 32 символов.",
      503,
    );
  }
  return secret;
}

function sign(value: string, secret: string): string {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return (
    leftBytes.length === rightBytes.length &&
    leftBytes.length > 0 &&
    timingSafeEqual(leftBytes, rightBytes)
  );
}

function sanitizeName(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 160);
}

export function telegramLoginConfigured(): boolean {
  const secret = process.env.SESSION_SECRET;
  return Boolean(
    process.env.TELEGRAM_BOT_TOKEN &&
      secret &&
      Buffer.byteLength(secret) >= 32,
  );
}

export function vkMiniAppConfigured(): boolean {
  const secret = process.env.SESSION_SECRET;
  return Boolean(
    process.env.VK_APP_ID &&
      process.env.VK_APP_SECRET &&
      secret &&
      Buffer.byteLength(secret) >= 32,
  );
}

export function verifyTelegramInitData(rawInitData: string): StudentIdentity {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken || !sessionSecret()) {
    throw new OsmkdvizhServiceError(
      "Вход через Telegram пока не настроен.",
      503,
    );
  }
  if (rawInitData.length > 4096) {
    throw new OsmkdvizhServiceError("Данные Telegram слишком длинные.", 400);
  }

  const params = new URLSearchParams(rawInitData);
  const suppliedHash = params.get("hash");
  const authDate = Number(params.get("auth_date"));
  if (!suppliedHash || !/^[a-f0-9]{64}$/i.test(suppliedHash)) {
    throw new OsmkdvizhServiceError(
      "Подпись Telegram Mini App отсутствует или неверна.",
      400,
    );
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (
    !Number.isInteger(authDate) ||
    authDate > nowSeconds + 60 ||
    nowSeconds - authDate > MAX_AUTH_AGE_SECONDS
  ) {
    throw new OsmkdvizhServiceError(
      "Данные Telegram Mini App устарели. Откройте приложение заново.",
      400,
    );
  }

  const dataCheckString = [...params.entries()]
    .filter(([key]) => key !== "hash")
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData")
    .update(botToken)
    .digest();
  const expectedHash = createHmac("sha256", secretKey)
    .update(dataCheckString)
    .digest("hex");
  if (!safeEqual(expectedHash.toLowerCase(), suppliedHash.toLowerCase())) {
    throw new OsmkdvizhServiceError(
      "Подпись Telegram Mini App не прошла проверку.",
      401,
    );
  }

  let user: {
    id?: number | string;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  try {
    user = JSON.parse(params.get("user") ?? "") as typeof user;
  } catch {
    throw new OsmkdvizhServiceError(
      "Telegram не передал данные пользователя.",
      400,
    );
  }
  const externalUserId = String(user.id ?? "");
  const displayName = sanitizeName(
    [user.first_name, user.last_name].filter(Boolean).join(" "),
  );
  if (!/^\d{1,20}$/.test(externalUserId) || !displayName) {
    throw new OsmkdvizhServiceError(
      "Данные пользователя Telegram неполные.",
      400,
    );
  }
  return {
    provider: "telegram",
    externalUserId,
    displayName,
    username:
      typeof user.username === "string"
        ? user.username.replace(/^@/, "").slice(0, 64)
        : null,
  };
}

export function verifyVkLaunchParams(rawLaunchParams: string): StudentIdentity {
  if (!vkMiniAppConfigured()) {
    throw new OsmkdvizhServiceError(
      "Вход через VK Mini Apps пока не настроен.",
      503,
    );
  }
  if (rawLaunchParams.length > 8192) {
    throw new OsmkdvizhServiceError("Параметры VK слишком длинные.", 400);
  }
  const params = new URLSearchParams(rawLaunchParams);
  const suppliedSign = params.get("sign");
  if (!suppliedSign) {
    throw new OsmkdvizhServiceError(
      "Подпись VK Mini Apps отсутствует.",
      400,
    );
  }
  const appId = params.get("vk_app_id");
  if (appId !== process.env.VK_APP_ID) {
    throw new OsmkdvizhServiceError(
      "Параметры относятся к другому приложению VK.",
      401,
    );
  }
  const timestamp = Number(params.get("vk_ts"));
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (
    !Number.isInteger(timestamp) ||
    timestamp > nowSeconds + 60 ||
    nowSeconds - timestamp > MAX_AUTH_AGE_SECONDS
  ) {
    throw new OsmkdvizhServiceError(
      "Параметры VK устарели. Откройте приложение заново.",
      400,
    );
  }
  const signedParams = [...params.entries()]
    .filter(([key]) => key.startsWith("vk_"))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  const expectedSign = createHmac("sha256", process.env.VK_APP_SECRET!)
    .update(signedParams)
    .digest("base64url");
  if (!safeEqual(expectedSign, suppliedSign)) {
    throw new OsmkdvizhServiceError(
      "Подпись VK Mini Apps не прошла проверку.",
      401,
    );
  }
  const externalUserId = params.get("vk_user_id") ?? "";
  const displayName = sanitizeName(
    [params.get("vk_user_first_name"), params.get("vk_user_last_name")]
      .filter(Boolean)
      .join(" "),
  ) || "Пользователь VK";
  if (!/^\d{1,20}$/.test(externalUserId)) {
    throw new OsmkdvizhServiceError(
      "VK не передал данные пользователя.",
      400,
    );
  }
  const username = params.get("vk_user_screen_name");
  return {
    provider: "vk",
    externalUserId,
    displayName,
    username:
      username && username !== "undefined" && username !== "unknown"
        ? username.slice(0, 64)
        : null,
  };
}

export function createStudentCookieValue(identity: StudentIdentity): {
  value: string;
  expiresAt: string;
} {
  const exp = Date.now() + STUDENT_SESSION_HOURS * 60 * 60 * 1000;
  const payload = Buffer.from(
    JSON.stringify({ ...identity, exp } satisfies StudentSessionClaims),
  ).toString("base64url");
  const value = `${payload}.${sign(payload, sessionSecret())}`;
  return { value, expiresAt: new Date(exp).toISOString() };
}

function readCookie(req: Request): string | null {
  const cookie = req.headers.cookie
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${STUDENT_COOKIE}=`));
  if (!cookie) return null;
  try {
    return decodeURIComponent(cookie.slice(STUDENT_COOKIE.length + 1));
  } catch {
    return null;
  }
}

export function studentSessionFromRequest(
  req: Request,
): StudentSessionClaims | null {
  let secret: string;
  try {
    secret = sessionSecret();
  } catch {
    return null;
  }
  const value = readCookie(req);
  if (!value) return null;
  const separator = value.lastIndexOf(".");
  if (separator <= 0) return null;
  const payloadPart = value.slice(0, separator);
  if (!safeEqual(sign(payloadPart, secret), value.slice(separator + 1))) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(payloadPart, "base64url").toString("utf8"),
    ) as Partial<StudentSessionClaims>;
    if (
      !payload.exp ||
      payload.exp <= Date.now() ||
      !["telegram", "vk"].includes(payload.provider ?? "") ||
      !/^\d{1,20}$/.test(payload.externalUserId ?? "") ||
      !payload.displayName
    ) {
      return null;
    }
    return payload as StudentSessionClaims;
  } catch {
    return null;
  }
}

export function buildStudentCookieHeader(value: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${STUDENT_COOKIE}=${encodeURIComponent(value)}; Path=/api/omskdvizh; HttpOnly; SameSite=Strict; Max-Age=${STUDENT_SESSION_HOURS * 60 * 60}${secure}`;
}

export function clearStudentCookieHeader(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${STUDENT_COOKIE}=; Path=/api/omskdvizh; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

export async function isStudentLinked(identity: StudentIdentity): Promise<boolean> {
  const [member] = await db
    .select({ id: omskdvizhMembersTable.id })
    .from(omskdvizhMembersTable)
    .where(
      identity.provider === "telegram"
        ? eq(omskdvizhMembersTable.telegramChatId, identity.externalUserId)
        : eq(omskdvizhMembersTable.vkUserId, identity.externalUserId),
    )
    .limit(1);
  return Boolean(member);
}

export function getTelegramStudentIdentity(
  req: Request,
): StudentSessionClaims | null {
  const session = studentSessionFromRequest(req);
  return session?.provider === "telegram" ? session : null;
}

export function getStudentCookieName(): string {
  return STUDENT_COOKIE;
}
