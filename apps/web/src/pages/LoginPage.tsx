import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { AuthForm } from "../components/AuthForm";
import { useToast } from "../components/ui/ToastProvider";
import { navigateOnClick, isPreviewPath, type AuthPath } from "../context/auth-navigation";
import { BrandLogo } from "../components/BrandLogo";
import { useAuth } from "../context/AuthContext";
import { Card } from "../components/shadcn/card";
import { Badge } from "../components/shadcn/badge";
import { Aperture } from "lucide-react";

function StudioPanel() {
  return <aside className="relative hidden overflow-hidden bg-zinc-950 p-14 text-white lg:flex lg:flex-col lg:justify-between" aria-label="PicAgent Studio">
    <div className="flex items-center gap-3 text-xl"><BrandLogo size={40} /><strong>PicAgent</strong><span className="text-xs tracking-widest text-zinc-400">STUDIO</span></div>
    <div className="relative grid gap-7">
      <Aperture aria-hidden="true" className="absolute right-0 bottom-0 size-72! stroke-[0.25]! text-zinc-800" />
      <h2 className="relative text-5xl leading-tight">电商视觉<br />智能工作台</h2>
      <p className="relative text-base text-zinc-300">从商品资料到成套影像，在同一个工作台完成创作。</p>
      <div className="relative flex flex-wrap gap-2">
        {["商品建档", "电商套图", "爆品复刻", "A+ 详情", "精修画板"].map(item =>
          <Badge key={item} className="border border-solid border-zinc-700 bg-zinc-900 py-1">{item}</Badge>)}
      </div>
    </div>
    <footer className="text-zinc-400">PicAgent 创作工作台</footer>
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
  return <main className="grid h-dvh bg-background lg:grid-cols-[43%_1fr]">
    <StudioPanel />
    <section className="flex min-h-0 min-w-0 overflow-auto p-3 sm:p-6" aria-labelledby="login-heading">
      <Card className="m-auto w-full min-w-0 max-w-[448px] grid-cols-1 p-5 sm:p-8">
        <a className="w-fit text-muted-foreground! hover:text-foreground!" onClick={linkTo} href={isPreviewPath(nextPath) ? nextPath : "/"}>← 返回预览</a>
        <h1 className="text-2xl" id="login-heading">{title}</h1>
        {reason === "action" && <p className="rounded-md bg-secondary p-3 text-secondary-foreground">请登录或注册后继续操作，当前已填写的配置与所选图片已保留</p>}
        {mode === "login" && auth.notice && <p className="rounded-md bg-secondary p-3 text-secondary-foreground" role="status">{auth.notice}</p>}
        <AuthForm key={mode} mode={mode} onSuccess={() => {
          if (mode === "reset_password") {
            showToast("密码已重置，请使用新密码登录", { tone: "success" });
            void navigate({ to: "/login", search, replace: true });
          }
        }} />
        <nav className="flex flex-wrap justify-between gap-2 text-muted-foreground [&_a:hover]:underline" aria-label="账号服务">
          {mode !== "login" && <Link to="/login" search={search}>返回登录</Link>}
          {mode !== "reset_password" && <Link to="/forgot-password" search={search}>忘记密码？</Link>}
          {mode !== "register" && <Link to="/register" search={search}>还没有账号？立即注册</Link>}
        </nav>
      </Card>
    </section>
  </main>;
}
