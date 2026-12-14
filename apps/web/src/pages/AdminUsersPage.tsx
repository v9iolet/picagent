import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from "@tanstack/react-table";
import type { AdminUserList, AdminUserSummary } from "@picagent/shared/admin-users";
import { adminUserQuerySchema } from "@picagent/shared/auth-schemas";
import { getJson } from "../api/http";
import { AppShell } from "../components/AppShell";
import { Choice } from "../components/Choice";
import { Badge } from "../components/shadcn/badge";
import { Button } from "../components/shadcn/button";
import { Card } from "../components/shadcn/card";
import { Input } from "../components/shadcn/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/shadcn/table";
import { InfoTip } from "../components/ui/InfoTip";
import { useAuth } from "../context/AuthContext";
import { draftScope } from "../lib/draft-scope";
import { useZodForm } from "../lib/form";
import { queryKeys } from "../lib/query";
import { AdminUserDialog, type UserAction } from "./AdminUserDialog";

const statuses = [["regular", "常规列表"], ["active", "仅正常"], ["disabled", "仅已禁用"], ["deleted", "已删除归档"]] as const;
const roles = [["all", "全部角色"], ["user", "普通用户"], ["admin", "管理员"]] as const;
const date = (value: string | null) => value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "暂无";
const empty: AdminUserSummary[] = [];
const pageSize = 20;

function userColumns(selfId: string | undefined, activeAdmins: number, act: (action: UserAction) => void): ColumnDef<AdminUserSummary>[] {
  return [
    { header: "用户信息", cell: ({ row: { original: user } }) => <>
      <strong>{user.displayName || user.username}</strong>
      <small className="block text-muted-foreground">@{user.username}</small>
      {user.id === selfId && <Badge variant="secondary">当前账号</Badge>}
    </> },
    { header: "绑定邮箱", cell: ({ row: { original: user } }) => <>
      {user.email || "未绑定"}{user.email && <small className="block text-muted-foreground">{user.emailVerified ? "已验证" : "未验证"}</small>}
    </> },
    { header: "角色", cell: ({ row }) => <Badge variant="outline">{row.original.role === "admin" ? "管理员" : "普通用户"}</Badge> },
    { header: "账号状态", cell: ({ row: { original: user } }) => <>
      <Badge variant={user.deletedAt ? "secondary" : user.status === "active" ? "success" : "warning"}>
        {user.deletedAt ? "已删除" : user.status === "active" ? "正常" : "已禁用"}
      </Badge>
      {user.deletedAt && <small className="block">{date(user.deletedAt)}</small>}
    </> },
    { header: "业务用量", cell: ({ row: { original: { stats } } }) => <>商品卡 {stats.productCardCount} · 批次 {stats.suiteBatchCount}</> },
    { header: "账号活跃", cell: ({ row: { original: user } }) => <div className="grid gap-0.5 text-xs text-muted-foreground">
      <span className="text-foreground">{user.activeSessionCount} 个在线会话</span>
      <span>最近登录 {date(user.lastLoginAt)}</span><span>最近活跃 {date(user.lastSeenAt)}</span><span>注册于 {date(user.createdAt)}</span>
    </div> },
    { header: "操作", cell: ({ row: { original: user } }) => {
      if (user.deletedAt) return null;
      const self = selfId === user.id;
      const protect = self || (user.role === "admin" && user.status === "active" && activeAdmins <= 1);
      return <div className="flex flex-wrap items-center gap-1">
        {([user.status === "active" ? "禁用" : "启用", "重置密码", "强制下线", "删除"] as const).map(type =>
          <Button size="sm" variant="outline" className={type === "删除" ? "text-destructive!" : ""} key={type}
            disabled={((type === "删除" || type === "禁用") && protect) || (type === "强制下线" && self)}
            onClick={() => act({ type, user })}>{type}</Button>)}
        {protect && <InfoTip content={self ? "当前账号不能禁用、删除或强制下线。" : "系统需要保留一名可用管理员。"} />}
      </div>;
    } },
  ];
}

export default function AdminUsersPage() {
  const auth = useAuth();
  const key = queryKeys.users(draftScope(auth));
  const client = useQueryClient();
  const search = useZodForm(adminUserQuerySchema, { defaultValues: { query: "" } });
  const [filters, setFilters] = useState(() => adminUserQuerySchema.parse({ pageSize }));
  const [action, setAction] = useState<UserAction | null>(null);
  const list = useQuery({
    queryKey: [...key, filters], staleTime: 0,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ ...filters, page: String(filters.page), pageSize: String(filters.pageSize) });
      return getJson<AdminUserList>("/api/admin/users?" + params, { signal });
    },
  });
  const { data } = list;
  // The summary includes disabled administrators. Only active ones count for removal.
  const admins = useQuery({
    queryKey: [...key, "active-admins"],
    enabled: data?.items.some(user => user.id !== auth.user?.id && user.role === "admin" && user.status === "active" && !user.deletedAt) ?? false,
    queryFn: ({ signal }) => getJson<AdminUserList>("/api/admin/users?role=admin&status=active&pageSize=1", { signal }),
    select: result => result.total,
  });
  const table = useReactTable({
    data: data?.items ?? empty, columns: userColumns(auth.user?.id, admins.data ?? 0, setAction),
    getCoreRowModel: getCoreRowModel(), getRowId: user => user.id, manualPagination: true, rowCount: data?.total ?? 0,
    state: { pagination: { pageIndex: filters.page - 1, pageSize } },
    onPaginationChange: update => setFilters(current => {
      const next = typeof update === "function" ? update({ pageIndex: current.page - 1, pageSize }) : update;
      return { ...current, page: next.pageIndex + 1 };
    }),
  });
  useEffect(() => {
    if (data && !data.items.length && filters.page > 1) {
      setFilters(current => ({ ...current, page: Math.max(1, Math.ceil(data.total / pageSize)) }));
    }
  }, [data, filters.page]);

  return <AppShell activeNav="users" crumbs={[{ label: "用户管理" }]}>
    <main className="mx-auto grid max-w-[1440px] grid-cols-1 gap-5 p-7">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl">用户管理</h1><Button onClick={() => setAction({ type: "新建用户" })}>＋ 新建用户</Button>
      </header>
      <section className="grid grid-cols-3 gap-4" aria-label="全站账号概览">
        {([["正常启用用户", "totalActive"], ["已禁用用户", "totalDisabled"], ["管理员账号", "totalAdmins"]] as const).map(([label, field]) =>
          <Card key={field} className="gap-1 px-5"><span className="text-muted-foreground">{label}</span>
            <strong className="text-2xl tabular-nums">{data?.summary[field] ?? "—"}</strong>
          </Card>)}
      </section>
      <Card role="region" aria-label="用户列表" className="min-w-0 grid-cols-1">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4">
          <form className="grid grid-cols-[minmax(200px,280px)_auto_132px] gap-2" onSubmit={search.handleSubmit(({ query }) => setFilters({ ...filters, query, page: 1 }))}>
            <Input type="search" aria-label="搜索用户" placeholder="搜索用户名、昵称或邮箱" {...search.register("query")} />
            <Button>搜索</Button>
            <Choice label="筛选角色" value={filters.role} options={roles} onChange={role => setFilters({ ...filters, role, page: 1 })} />
          </form>
          <div className="flex gap-1">{statuses.map(([status, label]) =>
            <Button key={status} variant={filters.status === status ? "secondary" : "ghost"} aria-pressed={filters.status === status}
              onClick={() => setFilters({ ...filters, status, page: 1 })}>{label}</Button>)}</div>
        </div>
        <Table className="text-[13px] wrap-anywhere">
          <TableHeader className="bg-muted text-muted-foreground">
            {table.getHeaderGroups().map(group => <TableRow key={group.id}>
              {group.headers.map(header => <TableHead key={header.id} className="whitespace-nowrap">
                {flexRender(header.column.columnDef.header, header.getContext())}
              </TableHead>)}
            </TableRow>)}
          </TableHeader>
          <TableBody>{table.getRowModel().rows.map(row => <TableRow key={row.id}>
            {row.getVisibleCells().map(cell => <TableCell key={cell.id} className="max-w-72 py-4">
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </TableCell>)}
          </TableRow>)}</TableBody>
        </Table>
        {list.error || admins.error ? <p role="alert" className="px-4 text-destructive">{(list.error ?? admins.error)?.message}
          <Button variant="link" onClick={() => void client.invalidateQueries({ queryKey: key })}>重试</Button></p>
          : !data?.total && <p className="py-6 text-center text-muted-foreground" role="status">{data ? "未找到匹配的账号" : "正在加载…"}</p>}
        {data && <footer className="flex items-center gap-2 px-4">
          <span className="mr-auto">共 {data.total} 个账号 · 第 {filters.page} / {Math.max(1, table.getPageCount())} 页</span>
          <Button variant="outline" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>上一页</Button>
          <Button variant="outline" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>下一页</Button>
        </footer>}
      </Card>
    </main>
    {action && <AdminUserDialog action={action} close={() => setAction(null)} />}
  </AppShell>;
}
