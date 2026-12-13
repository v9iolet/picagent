import { type ReactNode } from "react";
import { useOptionalAuth } from "../context/AuthContext";
import { Icon, MissingModelNotice } from "../pages/shared";
import { BrandLogo } from "./BrandLogo";
import { AccountMenu } from "./AccountMenu";
import { Link, useLocation, type LinkProps } from "@tanstack/react-router";
import { sanitizeNextPath, navigateOnClick } from "../context/auth-navigation";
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

  const navItems: Array<{ key: AppNavSection; label: string; to: LinkProps["to"]; icon: string }> = [
    { key: "home", label: "首页", to: "/", icon: "home" },
    { key: "create", label: "创建", to: "/create/suite", icon: "grid" },
    { key: "products", label: "商品库", to: "/products", icon: "box" },
    { key: "assets", label: "图片库", to: "/assets", icon: "image" },
    ...((admin || !auth?.authEnabled) ? [{ key: "templates" as const, label: "模板库", to: "/templates" as const, icon: "files" }] : []),
    { key: "settings", label: "配置", to: "/settings", icon: "sliders" },
    ...(admin ? [{ key: "users" as const, label: "用户", to: "/admin/users" as const, icon: "users" }] : []),
  ];

  return (
    <div className={`pa-shell ${fullHeight ? "pa-shell-full" : ""} ${className}`}>
      <header className="pa-topbar">
        <div className="pa-topbar-left">
          <Link className="pa-brand" to="/" onClick={linkTo} title="PicAgent 首页">
            <BrandLogo size={26} />
            <strong>PicAgent</strong>
          </Link>
          <nav className="pa-breadcrumbs" aria-label="面包屑">
            {crumbs.map((crumb, index) => (
              <span className="pa-crumb" key={`${crumb.label}-${index}`}>
                {index > 0 && <span className="pa-crumb-sep" aria-hidden="true">/</span>}
                {crumb.to ? (
                  <Link to={crumb.to} onClick={linkTo}>{crumb.label}</Link>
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
            <Link className="pa-topbar-btn primary" onClick={linkTo} to="/login" search={{ next }}>登录</Link>
            <Link className="pa-topbar-btn" onClick={linkTo} to="/register" search={{ next }}>注册</Link>
          </div>}
          {auth?.authEnabled && auth.authenticated && <AccountMenu />}
        </div>
      </header>
      <aside className="pa-rail" aria-label="主导航">
        {navItems.map((item) => (
          <Link
            key={item.key}
            className={`pa-rail-item ${activeNav === item.key ? "is-active" : ""}`}
            to={item.to}
            aria-current={activeNav === item.key ? "page" : undefined}
            onClick={linkTo}
            title={item.label}
          >
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </Link>
        ))}
      </aside>
      <div className={`pa-content ${fullHeight ? "pa-content-full" : ""}`}>
        {auth?.authEnabled && auth.authenticated && (activeNav === "home" || activeNav === "create") &&
          <MissingModelNotice required={activeNav === "home" ? ["vision"]
            : pathname.startsWith("/create/viral-video") ? ["vision", "video"] : ["vision", "image"]} />}
        {children}
      </div>
    </div>
  );
}
