import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { authApi, type ApiCaptchaChallenge, type EmailPurpose } from "../api/auth";
import { ApiHttpError } from "../api/http";
import { useAuth } from "../context/AuthContext";
import { Modal } from "./ui/Modal";
import { Icon } from "../pages/shared";
import "../pages/LoginPage.css";

type Mode = "login" | EmailPurpose;
const submitLabels: Record<Mode, string> = {
  login: "登录工作台", register: "注册账号", reset_password: "重置密码", change_password: "修改密码", bind_email: "绑定邮箱",
};

function Captcha({ required, onRefresh, seconds, autoFocus, error }: { required: boolean; onRefresh: () => void; seconds: number; autoFocus?: boolean; error?: string }) {
  const [challenge, setChallenge] = useState<ApiCaptchaChallenge>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    authApi.getCaptcha().then(value => { if (active) setChallenge(value); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  const remaining = challenge && Math.max(0, Math.ceil(Date.parse(challenge.expiresAt) / 1000) - seconds);
  return <>
    <label htmlFor="auth-captcha">图形验证码</label>
    <div className="login-captcha">
      <input id="auth-captcha" name="captchaCode" autoComplete="off" maxLength={4} minLength={required ? 4 : undefined}
        required={required} autoFocus={autoFocus} aria-invalid={error ? true : undefined}
        aria-describedby={error ? "captcha-error" : undefined} placeholder="4 位验证码" />
      <input type="hidden" name="captchaId" value={challenge?.captchaId ?? ""} />
      <button type="button" aria-label="点击图片刷新验证码" onClick={onRefresh}>
        {challenge ? <img src={challenge.imageDataUrl} alt="图形验证码" /> : failed ? "点击重试" : "加载中…"}
      </button>
    </div>
    {error && <p id="captcha-error" role="alert" className="login-error">{error}</p>}
    <div className="login-captcha-meta">
      <span>{challenge ? remaining ? remaining + " 秒后过期" : "验证码已过期" : failed && "验证码加载失败"}</span>
      <button type="button" onClick={onRefresh}>刷新验证码</button>
    </div>
  </>;
}

const usernameFormat = "3–32 位字母、数字、_ 或 -，首字符为字母或数字";

function fieldMessage(input: HTMLInputElement): string {
  const { name, value, validity } = input;
  if (validity.valueMissing) return "请填写此项";
  switch (name) {
    case "email":
      return validity.typeMismatch || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || value.length > 254
        ? "请输入有效的邮箱地址" : "";
    case "username":
      return validity.patternMismatch ? "用户名格式不正确，" + usernameFormat : "";
    case "displayName":
      return [...value.trim()].length > 40 ? "显示昵称最多 40 字" : "";
    case "emailCode":
      return validity.patternMismatch ? "请输入 6 位数字" : "";
    case "password":
      return [...value].length < 8 || [...value].length > 128 ? "请输入 8–128 位密码" : "";
    case "confirmPassword": {
      const password = input.form?.elements.namedItem("password") as HTMLInputElement;
      return value !== password.value ? "两次输入的密码不一致" : "";
    }
    default:
      return "";
  }
}

export function AuthForm({ mode, onSuccess }: { mode: Mode; onSuccess: () => void }) {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [version, setVersion] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [captchaOpen, setCaptchaOpen] = useState(false);
  const [captchaError, setCaptchaError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const fieldId = useId();
  const form = useRef<HTMLFormElement>(null);
  const refresh = () => setVersion(value => value + 1);
  const login = mode === "login";
  const register = mode === "register";
  const change = mode === "change_password";
  const needEmail = !login && (!change || Boolean(auth.user?.email && auth.user.emailVerified));
  const cooldown = Math.max(0, cooldownUntil - now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  function validate(input: HTMLInputElement) {
    const message = fieldMessage(input);
    setFieldErrors(previous => previous[input.name] === message ? previous : { ...previous, [input.name]: message });
    return !message;
  }

  function validateField(target: EventTarget, onBlur: boolean) {
    if (login || !(target instanceof HTMLInputElement)) return;
    if (onBlur || fieldErrors[target.name]) validate(target);
    if (target.name === "password" && fieldErrors.confirmPassword) {
      const confirmation = target.form?.elements.namedItem("confirmPassword");
      if (confirmation instanceof HTMLInputElement) validate(confirmation);
    }
  }

  function startCooldown(seconds: number) {
    const at = Math.floor(Date.now() / 1000);
    setNow(at);
    setCooldownUntil(at + seconds);
  }

  function accessibility(name: string) {
    return { "aria-invalid": Boolean(fieldErrors[name]), "aria-describedby": fieldErrors[name] ? fieldId + name : undefined };
  }

  function fieldError(name: string) {
    return fieldErrors[name] && <p role="alert" className="auth-field-error" id={fieldId + name}>{fieldErrors[name]}</p>;
  }

  function openCaptcha() {
    const email = form.current?.elements.namedItem("email") as HTMLInputElement;
    if (!validate(email)) { email.focus(); return; }
    setCaptchaError("");
    setError("");
    setCaptchaOpen(true);
  }

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.current || busy || cooldown || mode === "login") return;
    const emailField = form.current.elements.namedItem("email") as HTMLInputElement;
    const data = new FormData(event.currentTarget);
    const captchaId = String(data.get("captchaId") ?? "");
    const captchaCode = String(data.get("captchaCode") ?? "").trim();
    if (!captchaId) { setCaptchaError("请等待图形验证码加载，或点击图片重试"); return; }
    if (captchaCode.length !== 4) { setCaptchaError("请输入 4 位图形验证码"); return; }
    setBusy(true);
    setError("");
    setSent(false);
    try {
      const result = await auth.sendEmailCode({ purpose: mode, email: change ? undefined : emailField.value.trim(), captchaId, captchaCode });
      startCooldown(result.cooldownSeconds);
      setCaptchaOpen(false);
      setSent(true);
    } catch (cause) {
      const retryAfter = cause instanceof ApiHttpError && cause.details?.retryAfterSeconds;
      if (typeof retryAfter === "number" && retryAfter > 0) {
        startCooldown(retryAfter);
      }
      const message = cause instanceof Error ? cause.message : "发送失败，请重试";
      if (cause instanceof ApiHttpError && ["INVALID_CAPTCHA", "CAPTCHA_EXPIRED", "CAPTCHA_REQUIRED"].includes(cause.code ?? "")) {
        setCaptchaError(message);
        refresh();
      } else {
        setCaptchaOpen(false);
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!login) {
      const inputs = Array.from(event.currentTarget.querySelectorAll("input"));
      const errors = Object.fromEntries(inputs.map(input => [input.name, fieldMessage(input)]));
      setFieldErrors(errors);
      const invalid = inputs.find(input => errors[input.name]);
      if (invalid) { invalid.focus(); return; }
    }
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "");
    const email = field("email").trim();
    const emailCode = field("emailCode");
    const password = field("password");
    setBusy(true);
    setError("");
    try {
      switch (mode) {
        case "login":
          if (!field("captchaId")) throw new Error("请刷新图形验证码后重试");
          await auth.login({ identifier: field("username").trim(), password, captchaId: field("captchaId"), captchaCode: field("captchaCode").trim() });
          break;
        case "register":
          await auth.register({ email, emailCode, username: field("username"), displayName: field("displayName").trim() || undefined, password });
          break;
        case "reset_password":
          await auth.resetPassword({ email, emailCode, newPassword: password }); break;
        case "change_password":
          await auth.changePassword({ currentPassword: field("currentPassword"), newPassword: password, emailCode: needEmail ? emailCode : undefined }); break;
        case "bind_email":
          await auth.bindEmail({ email, emailCode }); break;
      }
      onSuccess();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "提交失败，请重试");
      if (login) refresh();
    } finally {
      setBusy(false);
    }
  }

  return <><form ref={form} onSubmit={submit} noValidate={!login}
    onBlur={event => validateField(event.target, true)} onChange={event => validateField(event.target, false)}>
    {needEmail && <>
      <label>邮箱<input name="email" type="email" autoComplete="email" required
      placeholder="请输入邮箱地址" {...accessibility("email")} readOnly={change || busy} defaultValue={change ? auth.user?.email ?? "" : ""} /></label>{fieldError("email")}
      <button className="auth-send" type="button" disabled={busy || cooldown > 0} onClick={openCaptcha}>
        {cooldown > 0 ? cooldown + " 秒后重新获取" : "获取邮箱验证码"}
      </button>
      {sent && <p role="status">{mode === "reset_password" ? "若该邮箱已绑定有效账号，验证码已发送，请查收邮件" : "验证码已发送，请查收邮件"}</p>}
      <label>邮箱验证码<input name="emailCode" {...accessibility("emailCode")} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} placeholder="请输入 6 位数字" required /></label>{fieldError("emailCode")}
    </>}
    {(login || register) && <label>{login ? "用户名或邮箱" : "用户名"}<input name="username" autoComplete="username" autoFocus={login}
      required pattern={register ? "[A-Za-z0-9][A-Za-z0-9_\\-]{2,31}" : undefined} placeholder={register ? usernameFormat : "请输入用户名或邮箱"} {...accessibility("username")} /></label>}
    {register && <>{fieldError("username")}
      <label>显示昵称（可选）<input name="displayName" autoComplete="nickname" {...accessibility("displayName")} placeholder="最多 40 字，可留空" /></label>{fieldError("displayName")}</>}
    {change && <><label>当前密码<input name="currentPassword" type="password" required autoComplete="current-password"
      placeholder="请输入当前密码" {...accessibility("currentPassword")} /></label>{fieldError("currentPassword")}</>}
    {mode !== "bind_email" && <>
      <label htmlFor="auth-password">{login || register ? "密码" : "新密码"}</label>
      <div className="login-password">
        <input id="auth-password" name="password" {...accessibility("password")} type={visible ? "text" : "password"} required placeholder={login ? "请输入密码" : "8–128 位密码"} autoComplete={login ? "current-password" : "new-password"} />
        <button type="button" aria-label={visible ? "隐藏密码" : "显示密码"} aria-pressed={visible} onClick={() => setVisible(!visible)}><Icon name="eye" /></button>
      </div>
      {fieldError("password")}
      {!login && <><label>确认密码<input name="confirmPassword" {...accessibility("confirmPassword")} placeholder="请再次输入密码" type="password" autoComplete="new-password" required /></label>{fieldError("confirmPassword")}</>}
    </>}
    {login && <Captcha key={version} required onRefresh={refresh} seconds={now} />}
    {error && <p className="login-error" role="alert">{error}</p>}
    <button className="login-submit" type="submit" disabled={busy}>{submitLabels[mode]}<Icon name="arrow-right" /></button>
  </form>
    {captchaOpen && <Modal size="sm" className="login-card" aria-label="验证后发送邮箱验证码" onClose={() => setCaptchaOpen(false)} dismissDisabled={busy}>
      <form onSubmit={sendCode} noValidate>
        <Captcha key={version} required autoFocus seconds={now} error={captchaError} onRefresh={refresh} />
        <button className="login-submit" type="submit" disabled={busy}>确认发送</button>
        <button className="auth-send" type="button" disabled={busy} onClick={() => setCaptchaOpen(false)}>取消</button>
      </form>
    </Modal>}
  </>;
}
