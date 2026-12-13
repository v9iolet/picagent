import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AdminUserSummary } from "@picagent/shared/admin-users";
import { adminCreateUserSchema, adminDeleteUserSchema, adminResetPasswordSchema, adminStatusSchema } from "@picagent/shared/auth-schemas";
import { patchJson, postJson, request } from "../api/http";
import { ConfirmAction } from "../components/ConfirmAction";
import { Field } from "../components/Field";
import { Button } from "../components/shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "../components/shadcn/dialog";
import { Input } from "../components/shadcn/input";
import { Label } from "../components/shadcn/label";
import { useAuth } from "../context/AuthContext";
import { draftScope } from "../lib/draft-scope";
import { useZodForm } from "../lib/form";
import { queryKeys } from "../lib/query";

export type UserAction = { type: "新建用户" } | { type: "重置密码" | "删除" | "强制下线" | "启用" | "禁用"; user: AdminUserSummary };
const base = "/api/admin/users";
const warnings = {
  禁用: "所有已登录设备的会话将立即中断。重新启用后才能登录。",
  强制下线: "所有已登录设备的会话将立即中断。",
  启用: "启用后，用户可以使用原密码重新登录。",
  删除: "删除后立即下线且不可恢复登录。原用户名与邮箱永久锁定，不能重新注册，历史审计记录保留。",
};

function generatePassword() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  return Array.from(crypto.getRandomValues(new Uint8Array(15)), n => alphabet[n % alphabet.length]).join("");
}

export function AdminUserDialog({ action, close }: { action: UserAction; close(): void }) {
  const [automatic, setAutomatic] = useState(true);
  const [copyStatus, setCopyStatus] = useState("");
  const client = useQueryClient();
  const key = queryKeys.users(draftScope(useAuth()));
  const type = action.type;
  const user = "user" in action ? action.user : null;
  const title = type + (user ? " · @" + user.username : "");
  const path = base + "/" + user?.id;
  const create = useZodForm(adminCreateUserSchema, { mode: "onTouched", defaultValues: { role: "user" } });
  const reset = useZodForm(adminResetPasswordSchema.options[1], { mode: "onTouched" });
  const remove = useZodForm(adminDeleteUserSchema.refine(data => data.confirmUsername === user?.username,
    { path: ["confirmUsername"], error: "USERNAME_CONFIRMATION_MISMATCH" }), { mode: "onTouched" });
  const operation = useMutation({
    gcTime: 0,
    mutationFn: async (input?: object) => {
      switch (type) {
        case "新建用户": await postJson(base, input); break;
        case "禁用": case "启用":
          await patchJson(path + "/status", adminStatusSchema.parse({ status: type === "禁用" ? "disabled" : "active" }));
          break;
        case "删除":
          await request(path, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
          break;
        case "强制下线": await postJson(path + "/revoke-sessions", {}); break;
        case "重置密码":
          return (await postJson<{ temporaryPassword?: string }>(path + "/reset-password", adminResetPasswordSchema.parse(input))).temporaryPassword;
      }
    },
    onSuccess: async temporary => {
      await client.invalidateQueries({ queryKey: key });
      if (!temporary) close();
    },
  });
  const busy = operation.isPending;
  const temporary = operation.data;
  const error = operation.error && <p role="alert" className="text-destructive">{operation.error.message}</p>;
  if (type !== "新建用户" && type !== "重置密码") {
    const confirm = type === "删除" ? remove.handleSubmit(values => operation.mutate(values)) : () => operation.mutate(undefined);
    return <ConfirmAction title={title} description={warnings[type]} danger={type !== "启用"} busy={busy}
      onCancel={close} confirmLabel={"确认" + type} onConfirm={confirm}
      disabled={type === "删除" && remove.watch("confirmUsername") !== user?.username}>
      {type === "删除" && <Field label="输入用户名确认删除" error={remove.formState.errors.confirmUsername?.message}>
        <Input autoComplete="off" {...remove.register("confirmUsername")} />
      </Field>}
      {error}
    </ConfirmAction>;
  }

  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setCopyStatus("已复制"); }
    catch { setCopyStatus("复制失败，请选中密码后手动复制"); }
  }
  const submit = type === "新建用户" ? create.handleSubmit(values => operation.mutate(values))
    : automatic ? (event: React.FormEvent) => { event.preventDefault(); operation.mutate({ generateTemporary: true }); }
    : reset.handleSubmit(values => operation.mutate(values));
  const { errors } = create.formState;
  return <Dialog open onOpenChange={value => { if (!value && !busy) close(); }}>
    <DialogContent className="max-w-md" onInteractOutside={event => { if (temporary) event.preventDefault(); }}>
      <DialogTitle className="text-lg wrap-anywhere">{title}</DialogTitle>
      <DialogDescription className="text-muted-foreground">{temporary ? "临时密码仅展示一次，请复制后交给账号使用者。"
        : type === "新建用户" ? "填写邮箱后直接标记为已验证，无需发码。" : "重置后所有已登录设备的会话将立即中断。"}</DialogDescription>
      {temporary ? <>
        <output className="rounded-md bg-muted p-3 text-center font-mono text-lg">{temporary}</output>
        <DialogFooter>
          <Button variant="outline" onClick={() => copy(temporary)}>一键复制</Button>
          <Button onClick={close}>完成</Button>
        </DialogFooter>
      </> : <form className="grid gap-4" onSubmit={submit} noValidate>
        {type === "新建用户" ? <>
          <Field label="用户名" error={errors.username?.message}><Input {...create.register("username")} placeholder="3–32 位字母、数字、_ 或 -" /></Field>
          <Field label="显示昵称（选填）" error={errors.displayName?.message}><Input {...create.register("displayName")} /></Field>
          <Field label="绑定邮箱（选填）" error={errors.email?.message}><Input type="email" {...create.register("email")} /></Field>
          <div className="flex gap-3" role="radiogroup" aria-label="角色">
            <Label><input type="radio" value="user" {...create.register("role")} />普通用户</Label>
            <Label><input type="radio" value="admin" {...create.register("role")} />管理员</Label>
          </div>
          <Field label="初始密码" error={errors.password?.message}>
            <Input type="password" autoComplete="new-password" placeholder="8–128 位密码" {...create.register("password", { onChange: () => setCopyStatus("") })} />
          </Field>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => {
              create.setValue("password", generatePassword(), { shouldValidate: true });
              setCopyStatus("");
            }}>随机生成</Button>
            <Button type="button" variant="outline" disabled={!create.watch("password")} onClick={() => copy(create.getValues("password"))}>复制密码</Button>
          </div>
        </> : <>
          <div className="flex gap-3" role="radiogroup" aria-label="重置方式">
            <Label><input type="radio" name="resetMode" checked={automatic} onChange={() => setAutomatic(true)} />自动生成临时密码</Label>
            <Label><input type="radio" name="resetMode" checked={!automatic} onChange={() => setAutomatic(false)} />手动设置新密码</Label>
          </div>
          {!automatic && <Field label="新密码" error={reset.formState.errors.newPassword?.message}>
            <Input type="password" autoComplete="new-password" {...reset.register("newPassword")} />
          </Field>}
        </>}
        {error}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
          <Button disabled={busy}>{busy ? "处理中…" : type === "新建用户" ? "创建账号" : "确认重置密码"}</Button>
        </DialogFooter>
      </form>}
      {copyStatus && <p role="status">{copyStatus}</p>}
    </DialogContent>
  </Dialog>;
}
