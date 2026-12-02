import { createHash } from "node:crypto";
import { createTransport, type Transporter } from "nodemailer";
import type { BugReportNotification } from "@lumatl/shared-types";

export type AccountMailKind = "verify" | "reset";

export type AccountMailer = {
  send(input: {
    to: string;
    kind: AccountMailKind;
    token: string;
  }): Promise<void>;
  sendSupportNotification(input: {
    to: string;
    kind: BugReportNotification["kind"];
    report_id: string;
    idempotency_key: string;
    portal: "customer" | "staff";
  }): Promise<void>;
};

export const testAccountMailMessages: Array<{
  to: string;
  kind: AccountMailKind;
  token: string;
}> = [];

export const testSupportMailMessages: Array<{
  to: string;
  kind: BugReportNotification["kind"];
  report_id: string;
  idempotency_key: string;
  portal: "customer" | "staff";
}> = [];

export function createAccountMailer(env: NodeJS.ProcessEnv = process.env): AccountMailer | null {
  if (env.NODE_ENV === "test") {
    return {
      async send(message) {
        testAccountMailMessages.push({ ...message });
      },
      async sendSupportNotification(message) {
        testSupportMailMessages.push({ ...message });
      },
    };
  }
  const host = env.LUMATL_SMTP_HOST?.trim();
  const user = env.LUMATL_SMTP_USER?.trim();
  const password = env.LUMATL_SMTP_PASSWORD;
  const from = env.LUMATL_SMTP_FROM?.trim() || "no-reply@lumatl.ru";
  const port = Number(env.LUMATL_SMTP_PORT ?? 465);
  if (!host && !user && !password) return null;
  if (!host || !user || !password || !Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("SMTP configuration requires a host, user, password, and valid port");
  }
  if (from.toLowerCase() !== "no-reply@lumatl.ru") {
    throw new Error("LUMATL_SMTP_FROM must be no-reply@lumatl.ru");
  }

  const transporter: Transporter = createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass: password },
    requireTLS: port !== 465,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  const publicUrl = env.LUMATL_PUBLIC_URL?.trim() || "https://lumatl.ru";
  const adminPortalUrl = env.LUMATL_ADMIN_URL?.trim() || "https://admin.lumatl.ru";
  let baseUrl: URL;
  let adminBaseUrl: URL;
  try {
    baseUrl = new URL(publicUrl);
    adminBaseUrl = new URL(adminPortalUrl);
  } catch {
    throw new Error("LUMATL_PUBLIC_URL and LUMATL_ADMIN_URL must be absolute HTTPS URLs");
  }
  if (baseUrl.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(baseUrl.hostname)) {
    throw new Error("LUMATL_PUBLIC_URL must use HTTPS");
  }
  if (adminBaseUrl.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(adminBaseUrl.hostname)) {
    throw new Error("LUMATL_ADMIN_URL must use HTTPS");
  }

  return {
    async send({ to, kind, token }) {
      const url = new URL("/", baseUrl);
      url.hash = new URLSearchParams({
        action: kind === "verify" ? "verify-email" : "reset-password",
        token,
      }).toString();
      const verification = kind === "verify";
      await transporter.sendMail({
        from: { name: "LumaTL", address: from },
        to,
        subject: verification ? "Подтвердите адрес электронной почты LumaTL" : "Сброс пароля LumaTL",
        text: verification
          ? `Чтобы подтвердить адрес электронной почты, откройте ссылку:\n${url}\n\nСсылка действует 24 часа. Если вы не регистрировались в LumaTL, просто проигнорируйте это письмо.`
          : `Чтобы задать новый пароль, откройте ссылку:\n${url}\n\nСсылка действует 1 час. Если вы не запрашивали сброс пароля, просто проигнорируйте это письмо.`,
      });
    },
    async sendSupportNotification({ to, kind, idempotency_key, portal }) {
      const url = portal === "staff" ? new URL("/support", adminBaseUrl) : new URL("/cabinet", baseUrl);
      if (portal === "customer") url.hash = "support";
      const subjects: Record<BugReportNotification["kind"], string> = {
        bug_report: "Новое обращение LumaTL",
        bug_report_reply: "Новое сообщение по обращению LumaTL",
        bug_report_status: "Обновился статус обращения LumaTL",
      };
      const descriptions: Record<BugReportNotification["kind"], string> = portal === "staff" ? {
        bug_report: "В очереди поддержки появилось новое обращение.",
        bug_report_reply: "В рабочей панели появилось новое сообщение по обращению.",
        bug_report_status: "Статус обращения изменился.",
      } : {
        bug_report: "Ваше обращение зарегистрировано.",
        bug_report_reply: "В личном кабинете появилось новое сообщение по вашему обращению.",
        bug_report_status: "Статус вашего обращения изменился.",
      };
      const messageId = createHash("sha256").update(idempotency_key).digest("hex").slice(0, 32);
      await transporter.sendMail({
        messageId: `<support-${messageId}@lumatl.ru>`,
        from: { name: "LumaTL", address: from },
        to,
        subject: subjects[kind],
        text: `${descriptions[kind]}\n\nОткройте личный кабинет LumaTL: ${url}\n\nВ письме нет текста обращения или вложений.`,
      });
    },
  };
}
