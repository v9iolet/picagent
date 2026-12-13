import { DraftBoundary, DraftStoresProvider } from "../context/DraftBoundary";
import { AppShell } from "../components/AppShell";
import { NavigationContext, authLink, isAdminPath, isAuthPath, isPreviewPath } from "../context/auth-navigation";
import { ToastProvider } from "../components/ui/ToastProvider";
import { AppConfigProvider } from "../context/AppConfigContext";
import { AuthProvider, sanitizeNextPath, useAuth } from "../context/AuthContext";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import "./App.css";

const ViralVideoStudioPage = lazy(() => import("../pages/ViralVideoStudioPage"));
const AplusStudioPage = lazy(() => import("../pages/AplusStudioPage").then(module => ({ default: module.AplusStudioPage })));
const HomePage = lazy(() => import("../pages/HomePage").then(module => ({ default: module.HomePage })));
const ModelSettingsPage = lazy(() => import("../pages/ModelSettingsPage").then(module => ({ default: module.ModelSettingsPage })));
const SuiteStudioPage = lazy(() => import("../pages/SuiteStudioPage").then(module => ({ default: module.SuiteStudioPage })));
const BoardPage = lazy(() => import("../pages/BoardPage").then(module => ({ default: module.BoardPage })));
const CanvasListPage = lazy(() => import("../pages/CanvasListPage").then(module => ({ default: module.CanvasListPage })));
const ImageAssetsPage = lazy(() => import("../pages/ImageAssetsPage").then(module => ({ default: module.ImageAssetsPage })));
const ProductLibraryPage = lazy(() => import("../pages/ProductLibraryPage").then(module => ({ default: module.ProductLibraryPage })));
const PromptTemplatesPage = lazy(() => import("../pages/PromptTemplatesPage").then(module => ({ default: module.PromptTemplatesPage })));
const ReplicaStudioPage = lazy(() => import("../pages/ReplicaStudioPage").then(module => ({ default: module.ReplicaStudioPage })));
const ReversePage = lazy(() => import("../pages/ReversePage").then(module => ({ default: module.ReversePage })));

const AdminUsersPage = lazy(() => import("../pages/AdminUsersPage"));
const LoginPage = lazy(() => import("../pages/LoginPage").then(module => ({ default: module.LoginPage })));
const readLocation = () => ({ path: window.location.pathname, search: window.location.search, hash: window.location.hash });

export function App() {
  return <AuthProvider><ToastProvider><GuardedApp /></ToastProvider></AuthProvider>;
}

function draftAreaForPath(path: string) {
  if (path === "/") return "home";
  const tool = path.split("/")[1] === "create" ? path.split("/")[2] : "";
  if (tool === "suite" || tool === "replica") return tool + "-studio";
  return tool === "aplus" || tool === "viral-video" ? tool : "";
}

function GuardedApp() {
  const auth = useAuth();
  const [{ path, search, hash }, setLocation] = useState(readLocation);

  useEffect(() => {
    const onPopState = () => setLocation(readLocation());
    window.addEventListener("popstate", onPopState);
    window.addEventListener("hashchange", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("hashchange", onPopState);
    };
  }, []);

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    window.history[options?.replace ? "replaceState" : "pushState"]({}, "", to);
    setLocation(readLocation());
    if (!options?.replace) window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    if (path !== "/login" && auth.notice) auth.clearNotice();
  }, [path, auth.notice, auth.clearNotice]);

  const onAuthPage = isAuthPath(path);
  const nextPath = sanitizeNextPath(onAuthPage ? new URLSearchParams(search).get("next") : path + search + hash);
  const redirectGuest = !onAuthPage && !isPreviewPath(path + search);
  useEffect(() => {
    if (auth.status !== "ready" || !auth.authEnabled) return;
    if (!auth.authenticated && redirectGuest) {
      navigate(authLink("/login", nextPath), { replace: true });
    } else if (auth.authenticated && onAuthPage) {
      navigate(nextPath, { replace: true });
    }
  }, [auth.status, auth.authEnabled, auth.authenticated, onAuthPage, nextPath, navigate, redirectGuest]);

  if (auth.status === "loading") return <main className="pa-route-state" role="status">正在验证登录状态…</main>;
  if (auth.status === "error") return (
    <main className="pa-route-state">
      <span role="alert">无法验证登录状态，请检查网络连接后重试。</span>
      <button type="button" onClick={auth.retry}>重新验证</button>
    </main>
  );
  const loading = <main className="pa-route-state" role="status">正在加载页面…</main>;
  if (auth.authEnabled && auth.authenticated && onAuthPage) return loading;
  if (auth.authEnabled && !auth.authenticated && redirectGuest) return loading;
  if (auth.user?.role === "user" && isAdminPath(path.replace(/\/$/, ""), new URLSearchParams(search))) return (
    <AppShell activeNav={path.startsWith("/admin") ? "users" : "templates"} navigate={navigate} crumbs={[{ label: "访问受限" }]}>
      <section className="pa-access-denied">
        <h1>403 · 无权访问此页面（仅管理员可用）</h1>
        <button type="button" className="pa-topbar-btn" onClick={() => navigate("/")}>返回首页</button>
      </section>
    </AppShell>
  );
  const area = draftAreaForPath(path);
  return <NavigationContext.Provider value={navigate}><Suspense fallback={loading}>
    {auth.authEnabled && onAuthPage
      ? <LoginPage key={path} path={path} reason={new URLSearchParams(search).get("reason")} nextPath={nextPath} navigate={navigate} />
      : <AppConfigProvider key={auth.user?.id ?? (auth.authEnabled ? "guest" : "offline")}>
          <DraftStoresProvider>
            <DraftBoundary key={area} area={area}>
              <RoutePage path={path} search={search} navigate={navigate} />
            </DraftBoundary>
          </DraftStoresProvider>
        </AppConfigProvider>}
  </Suspense></NavigationContext.Provider>;
}

function RoutePage({ path, search, navigate }: {
  path: string;
  search: string;
  navigate: (to: string, options?: { replace?: boolean }) => void;
}) {
  const legacy = path.match(/^\/suites\/([^/]+)\/?$/);
  const legacyBoard = path.match(/^\/suites\/([^/]+)\/board\/?$/);
  const legacyListing = /^\/create\/listing-copy(?:\/[^/]+)?\/?$/.test(path);
  const legacyReverseRoot = /^\/reverse\/?$/.test(path);
  const canonical = legacyBoard ? `/create/canvas/${legacyBoard[1]}`
    : legacy && legacy[1] !== "new" ? `/create/suite/${legacy[1]}`
    : legacyReverseRoot ? "/create/replica"
    : legacy || legacyListing ? "/create/suite" : path;
  useEffect(() => {
    if (path === canonical) return;
    navigate(canonical + search + window.location.hash, { replace: true });
  }, [path, canonical, search, navigate]);

  const reverseId = path.match(/^\/reverse\/([^/]+)/)?.[1];
  if (path === "/") {
    const sessionId = new URLSearchParams(search).get("session")?.trim() || undefined;
    return <HomePage sessionId={sessionId} navigate={navigate} />;
  }
  if (path === "/settings" || path === "/settings/preferences") return <ModelSettingsPage preferences={path.endsWith("/preferences")} navigate={navigate} />;
  if (/^\/create\/canvas\/?$/.test(canonical)) return <CanvasListPage navigate={navigate} />;
  const canvasId = canonical.match(/^\/create\/canvas\/([^/]+)\/?$/)?.[1];
  if (canvasId) return <BoardPage key={canvasId} suiteId={canvasId} search={search} navigate={navigate} />;
  if (path === "/products" || path === "/products/") {
    const selectedId = new URLSearchParams(search).get("selected")?.trim() || undefined;
    return <ProductLibraryPage initialSelectedId={selectedId} navigate={navigate} />;
  }
  if (/^\/admin\/users\/?$/.test(path)) return <AdminUsersPage navigate={navigate} />;
  if (path === "/assets") return <ImageAssetsPage navigate={navigate} />;
  if (path === "/templates") return <PromptTemplatesPage navigate={navigate} />;
  if (path === "/style-library") {
    const tab = new URLSearchParams(search).get("tab");
    return tab === "templates" ? <PromptTemplatesPage navigate={navigate} /> : <ImageAssetsPage navigate={navigate} />;
  }
  if (/^\/create\/replica\/?$/.test(canonical)) {
    const replicaParams = new URLSearchParams(search);
    const replicaSuiteId = replicaParams.get("suite")?.trim() || undefined;
    const replicaProductCardId = replicaParams.get("productCardId")?.trim() || undefined;
    return (
      <ReplicaStudioPage
        suiteId={replicaSuiteId}
        initialProductCardId={replicaProductCardId}
        navigate={navigate}
      />
    );
  }
  if (/^\/create\/aplus\/?$/.test(canonical)) {
    const params = new URLSearchParams(search);
    return (
      <AplusStudioPage
        suiteId={params.get("suite")?.trim() || undefined}
        initialProductCardId={params.get("productCardId")?.trim() || undefined}
        navigate={navigate}
      />
    );
  }
  const viralRoute = canonical.match(/^\/create\/viral-video(?:\/([^/]+))?\/?$/);
  if (viralRoute) {
    const params = new URLSearchParams(search);
    const suiteId = viralRoute[1] || params.get("suite")?.trim() || undefined;
    const productCardId = params.get("productCardId")?.trim();
    return <ViralVideoStudioPage suiteId={suiteId} productCardId={productCardId} navigate={navigate} />;
  }
  if (reverseId) return <ReversePage planId={reverseId} navigate={navigate} />;
  const pathSuiteId = canonical.match(/^\/create\/suite\/([^/]+)\/?$/)?.[1];
  const suiteParams = /^\/create\/suite\/?$/.test(canonical) ? new URLSearchParams(search) : null;
  const querySuiteId = suiteParams?.get("suite")?.trim() || undefined;
  const suiteProductCardId = suiteParams?.get("productCardId")?.trim() || undefined;
  return (
    <SuiteStudioPage
      suiteId={pathSuiteId ?? querySuiteId}
      initialProductCardId={suiteProductCardId}
      navigate={navigate}
    />
  );
}
