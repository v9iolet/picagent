import { useState, type FormEvent } from "react";
import type { AdminUserSummary } from "@picagent/shared/admin-users";
import { patchJson, postJson, request } from "../api/http";
import { Modal } from "../components/ui/Modal";

export type UserAction = { type: "新建用户" } | { type: "重置密码" | "删除" | "强制下线" | "启用" | "禁用"; user: AdminUserSummary };
const base = "/api/admin/users";

export function AdminUserDialog({ action, close, refresh }: { action: UserAction; close(): void; refresh(): void }) {
  const [password, setPassword] = useState("");
  const [temporary, setTemporary] = useState("");
  const [automatic, setAutomatic] = useState(true);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const type = action.type;
  const user = "user" in action ? action.user : null;
  const title = type + (user ? " · @" + user.username : "");
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setCopied(true); }
    catch { setError("复制失败，请选中密码后手动复制"); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const path = base + "/" + user?.id;
    try {
      switch (type) {
        case "新建用户":
          await postJson(base, { ...fields, password });
          break;
        case "启用": case "禁用":
          await patchJson(path + "/status", { status: type === "禁用" ? "disabled" : "active" });
          break;
        case "删除":
          await request(path, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmUsername: confirm }) });
          break;
        case "强制下线":
          await postJson(path + "/revoke-sessions", {});
          break;
        case "重置密码": {
          const result = await postJson<{ temporaryPassword?: string }>(path + "/reset-password", automatic ? { generateTemporary: true } : { newPassword: password });
          if (result.temporaryPassword) {
            setTemporary(result.temporaryPassword);
            refresh();
            return;
          }
        }
      }
      refresh();
      close();
    } catch (e) { setError(e instanceof Error ? e.message : "操作失败"); }
    finally { setBusy(false); }
  }

  return <Modal aria-label={title} size="sm" onClose={close} dismissDisabled={busy} closeOnBackdrop={!temporary} className="users-dialog">
    <h2>{title}</h2>
    {temporary ? <>
      <p>临时密码仅展示一次，请复制后交给账号使用者。</p>
      <output>{temporary}</output>
      <footer><button type="button" onClick={() => copy(temporary)}>{copied ? "已复制" : "一键复制"}</button><button type="button" onClick={close}>完成</button></footer>
    </> : <form onSubmit={submit}>
      {type === "新建用户" && <>
        <label>用户名<input name="username" required pattern="[A-Za-z0-9][A-Za-z0-9_\-]{2,31}" title="3 至 32 位字母、数字、下划线或连字符，以字母或数字开头" /></label>
        <label>显示昵称（选填）<input name="displayName" maxLength={40} /></label>
        <label>绑定邮箱（选填）<input name="email" type="email" /></label>
        <small>填写后直接标记为已验证，无需发码。</small>
        <fieldset><legend>角色</legend><label><input type="radio" name="role" value="user" defaultChecked />普通用户</label><label><input type="radio" name="role" value="admin" />管理员</label></fieldset>
      </>}
      {type === "重置密码" && <fieldset><legend>重置方式</legend>
        <label><input type="radio" name="resetMode" checked={automatic} onChange={() => setAutomatic(true)} />自动生成临时密码</label>
        <label><input type="radio" name="resetMode" checked={!automatic} onChange={() => setAutomatic(false)} />手动设置新密码</label>
      </fieldset>}
      {(type === "新建用户" || (type === "重置密码" && !automatic)) && <label>{type === "新建用户" ? "初始密码" : "新密码"}
        <input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={password} onChange={e => { setPassword(e.target.value); setCopied(false); }} />
      </label>}
      {type === "新建用户" && <div><button type="button" onClick={() => {
        setPassword(Array.from(crypto.getRandomValues(new Uint8Array(15)), n => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"[n % 64]).join(""));
        setCopied(false);
      }}>随机生成</button> <button type="button" disabled={!password} onClick={() => copy(password)}>{copied ? "已复制" : "复制密码"}</button></div>}
      {(type === "禁用" || type === "强制下线") && <p>所有已登录设备的会话将立即中断。{type === "禁用" && "重新启用后才能登录。"}</p>}
      {type === "启用" && <p>启用后，用户可以使用原密码重新登录。</p>}
      {type === "删除" && <><p className="users-warning">删除后立即下线且不可恢复登录。原用户名与邮箱永久锁定，不能重新注册，历史审计记录保留。</p>
        <label>输入用户名确认删除<input value={confirm} autoComplete="off" onChange={e => setConfirm(e.target.value)} /></label></>}
      <footer><button type="button" disabled={busy} onClick={close}>取消</button>
        <button className={type === "删除" ? "users-danger" : "users-primary"} disabled={busy || (type === "删除" && confirm !== user?.username)}>{busy ? "处理中…" : type === "新建用户" ? "创建账号" : "确认" + type}</button>
      </footer>
    </form>}
    {error && <p role="alert">{error}</p>}
  </Modal>;
}
