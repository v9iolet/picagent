import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { AuthForm } from "../components/AuthForm";
import { useToast } from "../components/ui/ToastProvider";
import { navigateOnClick, isPreviewPath, type AuthPath } from "../context/auth-navigation";
import { BrandLogo } from "../components/BrandLogo";
import { useAuth } from "../context/AuthContext";
import "./LoginPage.css";

const workflows = ["商品建档", "电商套图", "爆品复刻", "A+ 详情", "精修画板"];

function StudioPanel() {
  return <aside className="login-studio" aria-label="PicAgent Studio">
    <div className="login-wordmark"><BrandLogo size={46} /><strong>PicAgent</strong><span>STUDIO</span></div>
    <div className="login-intro">
      <div className="login-viewfinder" aria-hidden="true">
        <div className="login-optics"><i /><i /><i /></div>
      </div>
      <h2>电商视觉<br />智能工作台</h2>
      <p>从商品资料到成套影像，在同一个工作台完成创作。</p>
      <ul>{workflows.map(item => <li key={item}>{item}</li>)}</ul>
    </div>
    <footer><span aria-hidden="true" />PicAgent 创作工作台</footer>
  </aside>;
}

export function LoginPage({ path, reason, nextPath }: {
  path: AuthPath;
  reason: string | null;
  nextPath: string;
}) {
  const auth = useAuth();
  const { showToast } = useToast();
  const mode = path === "/login" ? "login" : path === "/register" ? "register" : "reset_password";
  const title = mode === "login" ? "登录工作台" : mode === "register" ? "注册账号" : "找回密码";
  useEffect(() => {
    const previous = document.title;
    document.title = title + " · PicAgent";
    return () => { document.title = previous; };
  }, [title]);
  const navigate = useNavigate();
  const search = { next: nextPath, reason: reason ?? undefined };
  const linkTo = navigateOnClick(href => void navigate({ href }));
  return <main className="login-page">
    <StudioPanel />
    <section className="login-form-area" aria-labelledby="login-heading">
      <div className="login-card">
        <a onClick={linkTo} href={isPreviewPath(nextPath) ? nextPath : "/"}>← 返回预览</a>
        <h1 id="login-heading">{title}</h1>
        {reason === "action" && <p className="login-notice">请登录或注册后继续操作，当前已填写的配置与所选图片已保留</p>}
        {mode === "login" && auth.notice && <p className="login-notice" role="status">{auth.notice}</p>}
        <AuthForm key={mode} mode={mode} onSuccess={() => {
          if (mode === "reset_password") {
            showToast("密码已重置，请使用新密码登录", { tone: "success" });
            void navigate({ to: "/login", search, replace: true });
          }
        }} />
        <nav className="auth-links" aria-label="账号服务">
          {mode !== "login" && <Link to="/login" search={search}>返回登录</Link>}
          {mode !== "reset_password" && <Link to="/forgot-password" search={search}>忘记密码？</Link>}
          {mode !== "register" && <Link to="/register" search={search}>还没有账号？立即注册</Link>}
        </nav>
      </div>
    </section>
  </main>;
}
