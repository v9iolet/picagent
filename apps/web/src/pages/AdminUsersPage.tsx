import { useEffect, useState } from "react";
import type { AdminUserList } from "@picagent/shared/admin-users";
import { getJson } from "../api/http";
import { AppShell } from "../components/AppShell";
import { InfoTip } from "../components/ui/InfoTip";
import { useAuth } from "../context/AuthContext";
import { AdminUserDialog, type UserAction } from "./AdminUserDialog";
import "./AdminUsersPage.css";

const statuses = [["", "常规列表"], ["active", "仅正常"], ["disabled", "仅已禁用"], ["deleted", "已删除归档"]];
const date = (value: string | null) => value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "暂无";

export default function AdminUsersPage({ navigate }: { navigate(to: string): void }) {
  const { user } = useAuth();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<AdminUserList | null>(null);
  const [error, setError] = useState("");
  const [action, setAction] = useState<UserAction | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    const params = new URLSearchParams({ query, role, page: String(page) });
    if (status) params.set("status", status);
    setData(null);
    setError("");
    getJson<AdminUserList>("/api/admin/users?" + params, { signal: abort.signal }).then(result => {
      if (abort.signal.aborted) return;
      if (page > 1 && !result.items.length) setPage(Math.max(1, Math.ceil(result.total / result.pageSize)));
      else setData(result);
    }).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [query, role, status, page, revision]);
  const refresh = () => setRevision(n => n + 1);
  return <AppShell activeNav="users" navigate={navigate} crumbs={[{ label: "用户管理" }]}>
    <main className="users-page">
      <header><h1>用户管理</h1><button type="button" className="users-primary" onClick={() => setAction({ type: "新建用户" })}>＋ 新建用户</button></header>
      <section className="users-metrics" aria-label="全站账号概览">
        {([["正常启用用户", "totalActive"], ["已禁用用户", "totalDisabled"], ["管理员账号", "totalAdmins"]] as const).map(([label, key]) =>
          <div key={key}><span>{label}</span><strong>{data?.summary[key] ?? "—"}</strong></div>)}
      </section>
      <section className="users-panel" aria-label="用户列表">
        <form className="users-filter" onSubmit={e => { e.preventDefault(); setQuery(search.trim()); setPage(1); }}>
          <input type="search" aria-label="搜索用户" placeholder="搜索用户名、昵称或邮箱" value={search} onChange={e => setSearch(e.target.value)} />
          <button>搜索</button>
          <select aria-label="筛选角色" value={role} onChange={e => { setRole(e.target.value); setPage(1); }}><option value="all">全部角色</option><option value="user">普通用户</option><option value="admin">管理员</option></select>
        </form>
        <div className="users-tabs">{statuses.map(([value, label]) => <button type="button" key={value} aria-pressed={status === value} onClick={() => { setStatus(value); setPage(1); }}>{label}</button>)}</div>
        <div className="users-scroll"><table><thead><tr>{["用户信息", "绑定邮箱", "角色", "账号状态", "业务用量", "账号活跃", "操作"].map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{data?.items.map(row => {
            const self = row.id === user?.id;
            const protectedAdmin = self || (row.role === "admin" && row.status === "active" && data.summary.totalAdmins === 1);
            return <tr key={row.id}><td><b>{row.displayName || row.username}</b><small>@{row.username}</small>{self && <em>当前账号</em>}</td>
              <td>{row.email || "未绑定"}{row.email && <small>{row.emailVerified ? "已验证" : "未验证"}</small>}</td>
              <td><em>{row.role === "admin" ? "管理员" : "普通用户"}</em></td>
              <td><em className={!row.deletedAt && row.status === "active" ? "users-active" : ""}>{row.deletedAt ? "已删除" : row.status === "active" ? "正常" : "已禁用"}</em>{row.deletedAt && <small>{date(row.deletedAt)}</small>}</td>
              <td>商品卡 {row.stats.productCardCount} · 批次 {row.stats.suiteBatchCount}</td>
              <td>{row.activeSessionCount} 个在线会话<small>最近登录 {date(row.lastLoginAt)}</small><small>最近活跃 {date(row.lastSeenAt)}</small><small>注册于 {date(row.createdAt)}</small></td>
              <td>{!row.deletedAt && <div className="users-actions">
                {([row.status === "active" ? "禁用" : "启用", "重置密码", "强制下线", "删除"] as const).map(type =>
                  <button type="button" key={type} disabled={((type === "删除" || type === "禁用") && protectedAdmin) || (type === "强制下线" && self)} onClick={() => setAction({ type, user: row })}>{type}</button>)}
                {protectedAdmin && <InfoTip content={self ? "当前账号不能禁用、删除或强制下线。" : "系统需要保留一名可用管理员。"} />}
              </div>}</td></tr>;
          })}</tbody></table></div>
        {error ? <p role="alert">{error} <button type="button" onClick={refresh}>重试</button></p> : !data || !data.total ? <p role="status">{data ? "未找到匹配的账号" : "正在加载…"}</p> : null}
        {data && <footer><span>共 {data.total} 个账号 · 第 {page} / {Math.max(1, Math.ceil(data.total / data.pageSize))} 页</span>
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button><button type="button" disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>下一页</button></footer>}
      </section>
    </main>
    {action && <AdminUserDialog action={action} close={() => setAction(null)} refresh={refresh} />}
  </AppShell>;
}
