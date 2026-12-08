import { useEffect, useRef, useState, type FormEvent } from "react";
import { authApi, type ApiCaptchaChallenge, type EmailPurpose } from "../api/auth";
import { ApiHttpError } from "../api/http";
import { useAuth } from "../context/AuthContext";
import { Icon } from "../pages/shared";
import "../pages/LoginPage.css";

type Mode = "login" | EmailPurpose;
const submitLabels: Record<Mode, string> = {
  login: "登录工作台", register: "注册账号", reset_password: "重置密码", change_password: "修改密码", bind_email: "绑定邮箱",
};

function Captcha({ required, onRefresh, seconds }: { required: boolean; onRefresh: () => void; seconds: number }) {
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
        required={required} placeholder="4 位验证码" />
      <input type="hidden" name="captchaId" value={challenge?.captchaId ?? ""} />
      <button type="button" aria-label="点击图片刷新验证码" onClick={onRefresh}>
        {challenge ? <img src={challenge.imageDataUrl} alt="图形验证码" /> : failed ? "点击重试" : "加载中…"}
      </button>
    </div>
    <div className="login-captcha-meta">
      <span>{challenge ? remaining ? remaining + " 秒后过期" : "验证码已过期" : failed && "验证码加载失败"}</span>
      <button type="button" onClick={onRefresh}>刷新验证码</button>
    </div>
  </>;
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
  const [username, setUsername] = useState("");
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

  async function sendCode() {
    if (!form.current || busy || cooldown || mode === "login") return;
    const emailField = form.current.elements.namedItem("email") as HTMLInputElement;
    if (!emailField.reportValidity()) return;
    const data = new FormData(form.current);
    const captchaId = String(data.get("captchaId") ?? "");
    const captchaCode = String(data.get("captchaCode") ?? "").trim();
    if (!captchaId || captchaCode.length !== 4) { setError("请输入 4 位图形验证码"); return; }
    setBusy(true);
    setError("");
    setSent(false);
    try {
      const result = await auth.sendEmailCode({ purpose: mode, email: change ? undefined : emailField.value.trim(), captchaId, captchaCode });
      setCooldownUntil(Math.floor(Date.now() / 1000) + result.cooldownSeconds);
      setSent(true);
    } catch (cause) {
      const retryAfter = cause instanceof ApiHttpError && cause.details?.retryAfterSeconds;
      if (typeof retryAfter === "number" && retryAfter > 0) {
        setCooldownUntil(Math.floor(Date.now() / 1000) + retryAfter);
      }
      setError(cause instanceof Error ? cause.message : "发送失败，请重试");
    } finally {
      refresh();
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "");
    const email = field("email").trim();
    const emailCode = field("emailCode");
    const password = field("password");
    if (!login && mode !== "bind_email" && password !== field("confirmPassword")) {
      setError("两次输入的密码不一致"); return;
    }
    setBusy(true);
    setError("");
    try {
      switch (mode) {
        case "login":
          if (!field("captchaId")) throw new Error("请刷新图形验证码后重试");
          await auth.login({ identifier: field("username").trim(), password, captchaId: field("captchaId"), captchaCode: field("captchaCode").trim() });
          break;
        case "register":
          await auth.register({ email, emailCode, username, displayName: field("displayName").trim() || undefined, password });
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

  const usernameHint = username && !/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/.test(username) ? "用户名格式不正确，" : "";
  return <form ref={form} onSubmit={submit}>
    {needEmail && <label>邮箱<input name="email" type="email" autoComplete="email" required
      readOnly={change || busy} defaultValue={change ? auth.user?.email ?? "" : ""} /></label>}
    {needEmail && <Captcha key={version} required={false} onRefresh={refresh} seconds={now} />}
    {needEmail && <>
      <button className="auth-send" type="button" disabled={busy || cooldown > 0} onClick={sendCode}>
        {cooldown > 0 ? cooldown + " 秒后重新获取" : "获取邮箱验证码"}
      </button>
      {sent && <p role="status">{mode === "reset_password" ? "若该邮箱已绑定有效账号，验证码已发送，请查收邮件" : "验证码已发送，请查收邮件"}</p>}
      <label>邮箱验证码<input name="emailCode" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} placeholder="6 位数字" required /></label>
    </>}
    {(login || register) && <label>{login ? "用户名或邮箱" : "用户名"}<input name="username" autoComplete="username" autoFocus={login}
      required pattern={register ? "[A-Za-z0-9][A-Za-z0-9_\\-]{2,31}" : undefined} value={username} onChange={event => setUsername(event.target.value)} /></label>}
    {register && <><small>{usernameHint}请使用 3–32 位字母、数字、下划线或连字符，首字符为字母或数字</small>
      <label>显示昵称（可选）<input name="displayName" autoComplete="nickname" maxLength={40} /></label></>}
    {change && <label>当前密码<input name="currentPassword" type="password" required autoComplete="current-password" /></label>}
    {mode !== "bind_email" && <>
      <label htmlFor="auth-password">{login || register ? "密码" : "新密码"}</label>
      <div className="login-password">
        <input id="auth-password" name="password" type={visible ? "text" : "password"} required minLength={login ? undefined : 8}
          maxLength={login ? undefined : 128} placeholder={login ? "请输入密码" : "8–128 位密码"} autoComplete={login ? "current-password" : "new-password"} />
        <button type="button" aria-label={visible ? "隐藏密码" : "显示密码"} aria-pressed={visible} onClick={() => setVisible(!visible)}><Icon name="eye" /></button>
      </div>
      {!login && <label>确认密码<input name="confirmPassword" type="password" autoComplete="new-password" required /></label>}
    </>}
    {login && <Captcha key={version} required onRefresh={refresh} seconds={now} />}
    {error && <p className="login-error" role="alert">{error}</p>}
    <button className="login-submit" type="submit" disabled={busy}>{submitLabels[mode]}<Icon name="arrow-right" /></button>
  </form>;
}
