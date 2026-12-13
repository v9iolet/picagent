import { useEffect, useId, useState, type ComponentProps, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { useFormContext } from "react-hook-form";
import * as z from "zod";
import {
  bindEmailSchema, changePasswordSchema, loginSchema, registerSchema, resetPasswordSchema, sendCodeSchema,
} from "@picagent/shared/auth-schemas";
import { authApi, type EmailPurpose } from "../api/auth";
import { ApiHttpError } from "../api/http";
import { useAuth } from "../context/AuthContext";
import { useZodForm } from "../lib/form";
import { queryKeys } from "../lib/query";
import { Button } from "./shadcn/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "./shadcn/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "./shadcn/form";
import { Input } from "./shadcn/input";

type Mode = "login" | EmailPurpose;
const submitLabels: Record<Mode, string> = {
  login: "登录工作台", register: "注册账号", reset_password: "重置密码", change_password: "修改密码", bind_email: "绑定邮箱",
};
const usernameFormat = "3–32 位字母、数字、_ 或 -，首字符为字母或数字";
const messages = {
  username: "用户名格式不正确，" + usernameFormat,
  displayName: "显示昵称最多 40 字",
  emailCode: "请输入 6 位数字",
  password: "请输入 8–128 位密码",
  currentPassword: "请输入当前密码",
  confirmPassword: "两次输入的密码不一致",
  captchaId: "请等待图形验证码加载，或点击图片重试",
  captchaCode: "请输入 4 位图形验证码",
};
const challenge = {
  captchaId: sendCodeSchema.shape.captchaId,
  captchaCode: sendCodeSchema.shape.captchaCode.length(4),
};
const confirmation = { confirmPassword: z.string() };
const registration = registerSchema.extend(confirmation);
const reset = resetPasswordSchema.omit({ newPassword: true }).extend({
  password: resetPasswordSchema.shape.newPassword, ...confirmation,
});
const signIn = z.object({
  password: loginSchema.shape.password,
  username: loginSchema.shape.identifier.unwrap(), ...challenge,
});

function authSchema(mode: Mode, needEmail: boolean) {
  const base = changePasswordSchema.omit({ newPassword: true }).extend({
    password: changePasswordSchema.shape.newPassword, ...confirmation,
  });
  const change = needEmail ? base.extend(bindEmailSchema.shape) : base;
  const schema = { login: signIn, register: registration, bind_email: bindEmailSchema, change_password: change, reset_password: reset }[mode];
  const validator: z.ZodType<z.output<typeof schema>, z.input<typeof schema>> = schema;
  return validator.refine(data => !("confirmPassword" in data) || data.confirmPassword === data.password, {
    path: ["confirmPassword"],
  });
}
type Values = Record<"email" | "emailCode" | "username" | "displayName" | "password" | "currentPassword" |
  "confirmPassword" | "captchaCode" | "captchaId", string>;

function Field({ name, label, children, ...props }: ComponentProps<"input"> & { name: keyof Values; label: string; children?: ReactNode }) {
  const form = useFormContext<Values>();
  return <FormField control={form.control} name={name} defaultValue="" render={({ field }) => (
    <FormItem className="min-w-0 gap-1">
      <FormLabel>{label}</FormLabel>
      <div className="flex min-w-0 items-center gap-2">
        <FormControl>
          <Input {...props} {...field} className="h-9 min-w-0 text-sm!" onChange={event => {
            field.onChange(event);
            if (name === "password" && form.getFieldState("confirmPassword").isTouched) void form.trigger("confirmPassword");
          }} />
        </FormControl>
        {children}
      </div>
      <div className="min-h-4"><FormMessage /></div>
    </FormItem>
  )} />;
}

function Captcha({ autoFocus, refresh }: { autoFocus?: boolean; refresh(): void }) {
  const id = useId();
  const { register, setValue, clearErrors, formState: { errors } } = useFormContext<Values>();
  const { data, isError } = useQuery({
    queryKey: queryKeys.captcha(id), queryFn: authApi.getCaptcha, gcTime: 0, staleTime: Infinity, retry: false,
  });
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setValue("captchaId", data?.captchaId ?? "");
    if (data?.captchaId) clearErrors("captchaId");
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [data, setValue, clearErrors]);
  const remaining = data && Math.max(0, Math.ceil((Date.parse(data.expiresAt) - now) / 1000));
  return <div className="grid min-w-0 gap-1">
    <Field name="captchaCode" label="图形验证码" autoComplete="off" autoFocus={autoFocus} maxLength={4} placeholder="4 位验证码">
      <Button type="button" variant="outline" className="h-10 shrink-0 overflow-hidden px-0" aria-label="点击图片刷新验证码" onClick={refresh}>
        {data ? <img className="h-full" src={data.imageDataUrl} alt="图形验证码" /> : isError ? "点击重试" : "加载中…"}
      </Button>
    </Field>
    <input type="hidden" {...register("captchaId")} />
    {errors.captchaId && <p role="alert" className="text-destructive">{errors.captchaId.message}</p>}
    <div className="flex items-center justify-between text-xs text-muted-foreground">
      <span>{data ? remaining ? remaining + " 秒后过期" : "验证码已过期" : isError && "验证码加载失败"}</span>
      <Button type="button" variant="link" size="sm" onClick={refresh}>刷新验证码</Button>
    </div>
  </div>;
}

export function AuthForm({ mode, onSuccess }: { mode: Mode; onSuccess: () => void }) {
  const auth = useAuth();
  const login = mode === "login";
  const register = mode === "register";
  const change = mode === "change_password";
  const needEmail = !login && (!change || Boolean(auth.user?.email && auth.user.emailVerified));
  const [visible, setVisible] = useState(false);
  const [version, setVersion] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [captchaOpen, setCaptchaOpen] = useState(false);
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  useEffect(() => {
    if (!cooldownUntil) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= cooldownUntil) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownUntil]);

  const form = useZodForm<z.input<ReturnType<typeof authSchema>>, z.output<ReturnType<typeof authSchema>>>(authSchema(mode, needEmail), {
    mode: "onTouched", defaultValues: change && needEmail ? { email: auth.user?.email ?? "" } : {},
    messages: login ? { ...messages, username: "请输入用户名或邮箱", password: "请输入密码" } : messages,
  });
  const codeForm = useZodForm(z.object(challenge), { messages });
  function refresh() {
    if (login) form.resetField("captchaCode");
    else codeForm.reset();
    setVersion(value => value + 1);
  }
  function startCooldown(seconds: number) {
    const at = Date.now();
    setNow(at);
    setCooldownUntil(at + seconds * 1000);
  }
  const send = useMutation({
    gcTime: 0,
    mutationFn: auth.sendEmailCode,
    onSuccess: result => {
      startCooldown(result.cooldownSeconds);
      setCaptchaOpen(false);
    },
    onError: cause => {
      if (cause instanceof ApiHttpError) {
        const retryAfter = cause.details?.retryAfterSeconds;
        if (typeof retryAfter === "number" && retryAfter > 0) startCooldown(retryAfter);
        if (["INVALID_CAPTCHA", "CAPTCHA_EXPIRED", "CAPTCHA_REQUIRED"].includes(cause.code ?? "")) {
          refresh();
          return;
        }
      }
      setCaptchaOpen(false);
    },
  });
  const submit = useMutation({
    gcTime: 0,
    mutationFn: async (values: z.output<ReturnType<typeof authSchema>>) => {
      if ("captchaId" in values) {
        const { username, ...rest } = values;
        await auth.login({ identifier: username, ...rest });
      } else if ("username" in values) {
        const { confirmPassword, displayName, ...account } = values;
        await auth.register({ ...account, displayName: displayName || undefined });
      } else if ("currentPassword" in values) {
        await auth.changePassword({ currentPassword: values.currentPassword, newPassword: values.password, emailCode: values.emailCode });
      } else if ("password" in values) {
        await auth.resetPassword({ email: values.email, emailCode: values.emailCode, newPassword: values.password });
      } else await auth.bindEmail(values);
    },
    onSuccess,
    onError: () => { if (login) refresh(); },
  });
  const busy = submit.isPending || send.isPending;
  async function openCaptcha() {
    if (!await form.trigger("email", { shouldFocus: true })) return;
    submit.reset();
    send.reset();
    codeForm.reset({ captchaId: "", captchaCode: "" });
    setCaptchaOpen(true);
  }
  const error = submit.error ?? (!captchaOpen && send.error);
  return <>
    <Form {...form}>
      <form className="grid grid-cols-1 gap-1" onSubmit={form.handleSubmit(data => submit.mutate(data))} noValidate>
        {needEmail && <>
          <Field label="邮箱" name="email" type="email" autoComplete="email" placeholder="请输入邮箱地址" readOnly={change || busy} />
          <Field name="emailCode" label="邮箱验证码" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="请输入 6 位数字">
            <Button variant="outline" className="h-9 shrink-0" type="button" disabled={busy || cooldown > 0} onClick={openCaptcha}>
              {cooldown > 0 ? cooldown + " 秒后重新获取" : "获取邮箱验证码"}
            </Button>
          </Field>
          {send.isSuccess && <p className="text-emerald-800" role="status">{mode === "reset_password" ? "若该邮箱已绑定有效账号，验证码已发送，请查收邮件" : "验证码已发送，请查收邮件"}</p>}
        </>}
        {(login || register) && <Field label={login ? "用户名或邮箱" : "用户名"} name="username" autoComplete="username" autoFocus={login}
          pattern={register ? "[A-Za-z0-9][A-Za-z0-9_\\-]{2,31}" : undefined} placeholder={register ? usernameFormat : "请输入用户名或邮箱"} />}
        {register && <Field label="显示昵称（可选）" name="displayName" autoComplete="nickname" placeholder="最多 40 字，可留空" />}
        {change && <Field label="当前密码" name="currentPassword" type="password" autoComplete="current-password" placeholder="请输入当前密码" />}
        {mode !== "bind_email" && <>
          <Field label={login || register ? "密码" : "新密码"} name="password" type={visible ? "text" : "password"}
            placeholder={login ? "请输入密码" : "8–128 位密码"} autoComplete={login ? "current-password" : "new-password"}>
            <Button type="button" variant="outline" size="icon" className="size-9 shrink-0" aria-label={visible ? "隐藏密码" : "显示密码"}
              aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff /> : <Eye />}</Button>
          </Field>
          {!login && <Field label="确认密码" name="confirmPassword" placeholder="请再次输入密码" type="password" autoComplete="new-password" />}
        </>}
        {login && <Captcha key={version} refresh={refresh} />}
        {error && <p className="text-destructive" role="alert">{error.message}</p>}
        <Button size="lg" type="submit" disabled={busy}>{submitLabels[mode]}<ArrowRight /></Button>
      </form>
    </Form>
    <Dialog open={captchaOpen} onOpenChange={open => { if (!busy) setCaptchaOpen(open); }}>
      <DialogContent className="max-w-sm" aria-describedby={undefined}>
        <DialogTitle className="text-lg">验证后发送邮箱验证码</DialogTitle>
        <Form {...codeForm}>
          <form className="grid gap-3" noValidate onSubmit={codeForm.handleSubmit(data => {
            if (!busy && !cooldown && mode !== "login") {
              send.mutate({ purpose: mode, email: change ? undefined : form.getValues("email").trim(), ...data });
            }
          })}>
            <Captcha key={version} autoFocus refresh={refresh} />
            {send.error && <p className="text-destructive" role="alert">{send.error.message}</p>}
            <DialogFooter>
              <Button variant="outline" type="button" disabled={busy} onClick={() => setCaptchaOpen(false)}>取消</Button>
              <Button type="submit" disabled={busy}>确认发送</Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  </>;
}
