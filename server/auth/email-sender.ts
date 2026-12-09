import { Resend, type CreateEmailOptions } from "resend";
import { AuthError } from "../errors/auth.js";
import type { EmailPurpose } from "./types.js";

export interface EmailSender {
  checkConfiguration?(): void;
  send(email: string, purpose: EmailPurpose, code: string, ttlSeconds: number): Promise<void>;
}

const labels = { register: "注册账号", reset_password: "找回密码", change_password: "修改密码", bind_email: "绑定邮箱" };

export function createEmailSender(env = process.env, deliver?: (message: CreateEmailOptions) => Promise<{ error: unknown }>): EmailSender {
  const key = env.RESEND_API_KEY?.trim();
  const from = env.RESEND_FROM?.trim();
  const devLog = env.NODE_ENV !== "production" && env.AUTH_EMAIL_DEV_LOG === "true";
  const client = key && from ? new Resend(key) : null;
  function checkConfiguration() {
    if (!client && !devLog) throw new AuthError("EMAIL_SERVICE_NOT_CONFIGURED", 503);
  }
  return {
    checkConfiguration,
    async send(email, purpose, code, ttlSeconds) {
      checkConfiguration();
      if (!client || !from) {
        console.info("[AUTH_DEV_EMAIL_OTP]", email, purpose, code);
        return;
      }
      const subject = `PicAgent ${labels[purpose]}验证码`;
      const text = `您正在${labels[purpose]}，验证码为 ${code}，有效期为 ${Math.ceil(ttlSeconds / 60)} 分钟。如非本人操作，请忽略本邮件。`;
      const message = { from, to: email, subject, text, html: `<p>${text}</p>` };
      try {
        const result = await (deliver ? deliver(message) : client.emails.send(message, { signal: AbortSignal.timeout(10_000) }));
        if (result.error) throw result.error;
      } catch (error) {
        const name = error && typeof error === "object" && "name" in error ? error.name : undefined;
        console.warn("[Resend] 发信失败", typeof name === "string" && /^[a-z_]{1,64}$/i.test(name) ? name : "unknown_error");
        throw new AuthError("EMAIL_DELIVERY_FAILED", 503);
      }
    },
  };
}
