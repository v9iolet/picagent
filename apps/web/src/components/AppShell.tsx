import { type ReactNode } from "react";
import { useOptionalAuth } from "../context/AuthContext";
import { Icon, MissingModelNotice } from "../pages/shared";
import { BrandLogo } from "./BrandLogo";
import { AccountMenu } from "./AccountMenu";
import { Link, useLocation, type RegisteredRouter } from "@tanstack/react-router";
import { sanitizeNextPath, navigateOnClick } from "../context/auth-navigation";
import { Badge } from "./shadcn/badge";
import { Button } from "./shadcn/button";
import { Separator } from "./shadcn/separator";
import { cn } from "../lib/utils";

export type AppNavSection = "home" | "create" | "products" | "assets" | "templates" | "settings" | "users";

type StaticPath = Exclude<keyof RegisteredRouter["routesByPath"], `${string}$${string}`>;
export type AppCrumb = { label: string } & (
  | { to?: undefined }
  | { to: StaticPath }
  | { to: "/create/suite/$suiteId"; params: { suiteId: string } }
);

export function AppShell({
  activeNav,
  navigate,
  crumbs,
  centerSlot,
  rightSlot,
  statusText = "实时已同步",
  statusTone = "pass",
  fullHeight = false,
  className = "",
  children,
}: {
  activeNav: AppNavSection;
  navigate?: (to: string) => void;
  crumbs: AppCrumb[];
  centerSlot?: ReactNode;
  rightSlot?: ReactNode;
  statusText?: string;
  statusTone?: "pass" | "running" | "error";
  fullHeight?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const auth = useOptionalAuth();
  const guest = auth?.authEnabled && !auth.authenticated;
  const admin = auth?.user?.role === "admin";
  // Onboarding flushes pending edits before leaving through a shell link.
  const linkTo = navigate && navigateOnClick(navigate);
  const { href, pathname } = useLocation();
  const next = sanitizeNextPath(href);

  const navItems: Array<{ key: AppNavSection; label: string; to: StaticPath; icon: string }> = [
    { key: "home", label: "首页", to: "/", icon: "home" },
    { key: "create", label: "创建", to: "/create/suite", icon: "grid" },
    { key: "products", label: "商品库", to: "/products", icon: "box" },
    { key: "assets", label: "图片库", to: "/assets", icon: "image" },
    ...((admin || !auth?.authEnabled) ? [{ key: "templates" as const, label: "模板库", to: "/templates" as const, icon: "files" }] : []),
    { key: "settings", label: "配置", to: "/settings", icon: "sliders" },
    ...(admin ? [{ key: "users" as const, label: "用户", to: "/admin/users" as const, icon: "users" }] : []),
  ];

  const tone = guest ? "preview" : statusTone;
  return (
    <div className={cn("pa-shell min-h-screen bg-background text-foreground", fullHeight ? "pa-shell-full h-screen overflow-hidden" : "h-screen overflow-y-auto", className)}>
      <header className="fixed inset-x-0 top-0 z-40 grid h-(--pa-topbar-h) grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-0 border-b border-solid border-border bg-card pr-4">
        <div className="flex min-w-0 items-center gap-4">
          <Link className="pa-brand flex h-(--pa-topbar-h) shrink-0 items-center gap-2 px-4 text-sm" to="/" onClick={linkTo} title="PicAgent 首页">
            <BrandLogo size={26} />
            <strong>PicAgent</strong>
          </Link>
          <Separator orientation="vertical" />
          <nav className="pa-breadcrumbs flex min-w-0 gap-2 text-muted-foreground" aria-label="面包屑">
            {crumbs.map(({ label, ...link }, index) => (
              <span className="flex min-w-0 items-center gap-2" key={index}>
                {index > 0 && <span className="text-input" aria-hidden="true">/</span>}
                {link.to ? <Link {...link} className="truncate hover:text-foreground!" onClick={linkTo}>{label}</Link>
                  : <strong className="truncate text-foreground">{label}</strong>}
              </span>
            ))}
          </nav>
        </div>
        <div>{centerSlot}</div>
        <div className="pa-topbar-right flex min-w-0 items-center justify-end gap-2.5">
          {rightSlot}
          <Badge variant={tone === "running" ? "warning" : tone === "error" ? "destructive" : "secondary"}
            className="h-7 min-w-0 gap-1.5 rounded-full px-3" role="status" title={guest ? undefined : statusText}>
            <i aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", {
              pass: "bg-success", preview: "bg-muted-foreground", running: "animate-pulse bg-warning", error: "bg-white",
            }[tone])} />
            <span className="truncate">{guest ? "预览模式" : statusText}</span>
          </Badge>
          {auth?.authEnabled && <Separator orientation="vertical" className="data-[orientation=vertical]:h-5" />}
          {guest && <>
            <Button asChild><Link onClick={linkTo} to="/login" search={{ next }}>登录</Link></Button>
            <Button asChild variant="outline"><Link onClick={linkTo} to="/register" search={{ next }}>注册</Link></Button>
          </>}
          {auth?.authEnabled && auth.authenticated && <AccountMenu />}
        </div>
      </header>
      <aside className="fixed bottom-0 left-0 top-(--pa-topbar-h) z-35 flex w-(--pa-rail-w) flex-col items-center gap-1 overflow-y-auto border-0 border-r border-solid border-border bg-card py-2.5" aria-label="主导航">
        {navItems.map(item => (
          <Link key={item.key} to={item.to} className={cn(
            "pa-rail-item flex min-h-12 w-11 flex-col items-center justify-center gap-1 rounded-md text-[11px] font-medium transition-colors [&_svg]:size-[18px]!",
            activeNav === item.key ? "is-active bg-primary text-primary-foreground!" : "text-muted-foreground! hover:bg-muted hover:text-foreground!",
          )} aria-current={activeNav === item.key ? "page" : undefined}
            activeOptions={{ exact: true }} onClick={linkTo} title={item.key === "users" ? "用户管理" : item.label}>
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </Link>
        ))}
      </aside>
      <div className={cn("ml-(--pa-rail-w) min-h-screen min-w-0 pt-(--pa-topbar-h)", fullHeight && "pa-content-full flex h-screen flex-col overflow-hidden")}>
        {auth?.authEnabled && auth.authenticated && (activeNav === "home" || activeNav === "create") &&
          <MissingModelNotice required={activeNav === "home" ? ["vision"]
            : pathname.startsWith("/create/viral-video") ? ["vision", "video"] : ["vision", "image"]} />}
        {children}
      </div>
    </div>
  );
}
