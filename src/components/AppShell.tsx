import { type ReactNode } from "react";
import { useOptionalAuth } from "../context/AuthContext";
import { Icon, MissingModelNotice } from "../pages/shared";
import { BrandLogo } from "./BrandLogo";
import { AccountMenu } from "./AccountMenu";
import { authLink, currentPath, navigateOnClick } from "../context/auth-navigation";
import "./AppShell.css";

export type AppNavSection = "home" | "create" | "products" | "assets" | "templates" | "settings" | "users";

export interface AppCrumb {
  label: string;
  to?: string;
}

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
  navigate: (to: string) => void;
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
  const linkTo = navigateOnClick(navigate);

  const navItems: Array<{ key: AppNavSection; label: string; to: string; icon: string }> = [
    { key: "home", label: "首页", to: "/", icon: "home" },
    { key: "create", label: "创建", to: "/create/suite", icon: "grid" },
    { key: "products", label: "商品库", to: "/products", icon: "box" },
    { key: "assets", label: "图片库", to: "/assets", icon: "image" },
    ...((admin || !auth?.authEnabled) ? [{ key: "templates" as const, label: "模板库", to: "/templates", icon: "files" }] : []),
    { key: "settings", label: "配置", to: "/settings", icon: "sliders" },
    ...(admin ? [{ key: "users" as const, label: "用户管理", to: "/admin/users", icon: "users" }] : []),
  ];

  return (
    <div className={`pa-shell ${fullHeight ? "pa-shell-full" : ""} ${className}`}>
      <header className="pa-topbar">
        <div className="pa-topbar-left">
          <a className="pa-brand" href="/" onClick={linkTo} title="PicAgent 首页">
            <BrandLogo size={26} />
            <strong>PicAgent</strong>
          </a>
          <nav className="pa-breadcrumbs" aria-label="面包屑">
            {crumbs.map((crumb, index) => (
              <span className="pa-crumb" key={`${crumb.label}-${index}`}>
                {index > 0 && <span className="pa-crumb-sep" aria-hidden="true">/</span>}
                {crumb.to ? (
                  <a href={crumb.to} onClick={linkTo}>{crumb.label}</a>
                ) : (
                  <strong>{crumb.label}</strong>
                )}
              </span>
            ))}
          </nav>
        </div>
        <div className="pa-topbar-center">{centerSlot}</div>
        <div className="pa-topbar-right">
          {rightSlot}
          <span className={`pa-status-pill is-${guest ? "preview" : statusTone}`} role="status">
            <i aria-hidden="true" />
            <span>{guest ? "预览模式" : statusText}</span>
          </span>
          {guest && <div className="pa-topbar-account">
            <a className="pa-topbar-btn primary" onClick={linkTo} href={authLink("/login", currentPath())}>登录</a>
            <a className="pa-topbar-btn" onClick={linkTo} href={authLink("/register", currentPath())}>注册</a>
          </div>}
          {auth?.authEnabled && auth.authenticated && <AccountMenu />}
        </div>
      </header>
      <aside className="pa-rail" aria-label="主导航">
        {navItems.map((item) => (
          <a
            key={item.key}
            className={`pa-rail-item ${activeNav === item.key ? "is-active" : ""}`}
            href={item.to}
            aria-current={activeNav === item.key ? "page" : undefined}
            onClick={linkTo}
            title={item.label}
          >
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </a>
        ))}
      </aside>
      <div className={`pa-content ${fullHeight ? "pa-content-full" : ""}`}>
        {auth?.authEnabled && auth.authenticated && (activeNav === "home" || activeNav === "create") &&
          <MissingModelNotice required={activeNav === "home" ? ["vision"]
            : window.location.pathname.startsWith("/create/viral-video") ? ["vision", "video"] : ["vision", "image"]} />}
        {children}
      </div>
    </div>
  );
}
