import { Button } from "../components/shadcn/button";
import { lazy, Suspense, useEffect } from "react";
import {
  createRootRouteWithContext, createRoute, createRouter, Outlet, redirect, useLocation, useParams,
} from "@tanstack/react-router";
import type { ApiAuthSession } from "../api/auth";
import { ToastProvider } from "../components/ui/ToastProvider";
import { AppShell } from "../components/AppShell";
import { AppConfigProvider } from "../context/AppConfigContext";
import { useAuth } from "../context/AuthContext";
import { isPreviewPath, sanitizeNextPath } from "../context/auth-navigation";
import { DraftBoundary, DraftStoresProvider } from "../context/DraftBoundary";
import { draftScope } from "../lib/draft-scope";
import {
  authSearch, boardSearch, canvasSearch, emptySearch, homeSearch, librarySearch, loginSearch,
  parseSearch, productsSearch, stringifySearch, studioSearch,
} from "./route-search";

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

const loading = <main className="pa-route-state" role="status">正在加载页面…</main>;
const root = createRootRouteWithContext<{ auth: ApiAuthSession }>()({
  component: RootLayout,
});

function RootLayout() {
  const auth = useAuth();
  const matched = root.useRouteContext().auth;
  const path = useLocation({ select: location => location.pathname });
  const current = draftScope(auth) === draftScope(matched) && auth.user?.role === matched.user?.role;
  useEffect(() => {
    if (current && auth.notice && path !== "/login") auth.clearNotice();
  }, [current, path, auth.notice, auth.clearNotice]);
  // Do not mount the previous route in a new workspace during invalidation.
  if (!current) return loading;
  return <ToastProvider><Suspense fallback={loading}><Outlet /></Suspense></ToastProvider>;
}

const authentication = createRoute({
  getParentRoute: () => root,
  id: "authentication",
  validateSearch: authSearch,
  beforeLoad: ({ context, search }) => {
    if (!context.auth.authEnabled || context.auth.authenticated) {
      throw redirect({ href: sanitizeNextPath(search.next), replace: true });
    }
  },
});
const login = createRoute({
  getParentRoute: () => authentication, path: "/login", validateSearch: loginSearch,
  component: () => {
    const { next, reason } = login.useSearch();
    return <LoginPage path="/login" reason={reason ?? null} nextPath={sanitizeNextPath(next)} />;
  },
});
// Older auth links carry the action notice across forms alongside next.
function useActionReason() {
  return useLocation({ select: location => location.search.reason === "action" ? "action" : null });
}
const register = createRoute({
  getParentRoute: () => authentication, path: "/register",
  component: () => <LoginPage path="/register" reason={useActionReason()}
    nextPath={sanitizeNextPath(register.useSearch().next)} />,
});
const forgotPassword = createRoute({
  getParentRoute: () => authentication, path: "/forgot-password",
  component: () => <LoginPage path="/forgot-password" reason={useActionReason()}
    nextPath={sanitizeNextPath(forgotPassword.useSearch().next)} />,
});

const workspace = createRoute({
  getParentRoute: () => root,
  id: "workspace",
  beforeLoad: ({ context: { auth }, location }) => {
    if (auth.authEnabled && !auth.authenticated && !isPreviewPath(location.href)) {
      throw redirect({ to: "/login", search: { next: sanitizeNextPath(location.href) }, replace: true });
    }
  },
  component: WorkspaceLayout,
});

function WorkspaceLayout() {
  const { auth } = workspace.useRouteContext();
  return <AppConfigProvider key={draftScope(auth)}>
    <DraftStoresProvider><Outlet /></DraftStoresProvider>
  </AppConfigProvider>;
}

const page = () => workspace;
const home = createRoute({
  getParentRoute: page, path: "/", validateSearch: homeSearch,
  component: () => <DraftBoundary area="home">
    <HomePage sessionId={home.useSearch().session} />
  </DraftBoundary>,
});

// Keep the studio mounted when an unsaved draft receives its first suite ID.
const suite = createRoute({
  getParentRoute: page, path: "/create/suite", validateSearch: studioSearch,
  component: Suite,
});
const suiteRecord = createRoute({ getParentRoute: () => suite, path: "$suiteId" });
function Suite() {
  const search = suite.useSearch();
  const { suiteId } = useParams({ strict: false });
  return <DraftBoundary area="suite-studio">
    <SuiteStudioPage suiteId={suiteId ?? search.suite} initialProductCardId={search.productCardId} />
  </DraftBoundary>;
}

const video = createRoute({
  getParentRoute: page, path: "/create/viral-video", validateSearch: studioSearch,
  component: Video,
});
const videoRecord = createRoute({ getParentRoute: () => video, path: "$suiteId" });
function Video() {
  const search = video.useSearch();
  const { suiteId } = useParams({ strict: false });
  return <DraftBoundary area="viral-video">
    <ViralVideoStudioPage suiteId={suiteId ?? search.suite} productCardId={search.productCardId} />
  </DraftBoundary>;
}

const replica = createRoute({
  getParentRoute: page, path: "/create/replica", validateSearch: studioSearch,
  component: () => {
    const { suite, productCardId } = replica.useSearch();
    return <DraftBoundary area="replica-studio">
      <ReplicaStudioPage suiteId={suite} initialProductCardId={productCardId} />
    </DraftBoundary>;
  },
});
const aplus = createRoute({
  getParentRoute: page, path: "/create/aplus", validateSearch: studioSearch,
  component: () => {
    const { suite, productCardId } = aplus.useSearch();
    return <DraftBoundary area="aplus">
      <AplusStudioPage suiteId={suite} initialProductCardId={productCardId} />
    </DraftBoundary>;
  },
});
const canvas = createRoute({
  getParentRoute: page, path: "/create/canvas", validateSearch: canvasSearch,
  component: () => <CanvasListPage />,
});
const board = createRoute({
  getParentRoute: page, path: "/create/canvas/$suiteId", validateSearch: boardSearch,
  component: () => {
    const { suiteId } = board.useParams();
    return <BoardPage key={suiteId} suiteId={suiteId} />;
  },
});
const reverse = createRoute({
  getParentRoute: page, path: "/reverse/$planId", validateSearch: emptySearch,
  component: () => <ReversePage planId={reverse.useParams().planId} />,
});
const products = createRoute({
  getParentRoute: page, path: "/products", validateSearch: productsSearch,
  component: () => <ProductLibraryPage initialSelectedId={products.useSearch().selected} />,
});
const assets = createRoute({
  getParentRoute: page, path: "/assets", validateSearch: emptySearch,
  component: () => <ImageAssetsPage />,
});
const settings = createRoute({
  getParentRoute: page, path: "/settings", validateSearch: emptySearch,
  component: () => <ModelSettingsPage preferences={false} />,
});
const preferences = createRoute({
  getParentRoute: page, path: "/settings/preferences", validateSearch: emptySearch,
  component: () => <ModelSettingsPage preferences />,
});

const admin = createRoute({
  getParentRoute: page, id: "admin",
  component: AdminLayout,
});
function AdminLayout() {
  const { auth } = admin.useRouteContext();
  const path = useLocation({ select: location => location.pathname });
  if (!auth.authEnabled || auth.user?.role === "admin") return <Outlet />;
  return <AppShell activeNav={path.startsWith("/admin") ? "users" : "templates"} crumbs={[{ label: "访问受限" }]}>
    <section className="mx-auto mt-24 grid max-w-lg justify-items-center gap-4 rounded-xl bg-card p-8 shadow-sm">
      <h1 className="text-xl">403 · 无权访问此页面（仅管理员可用）</h1>
      <Button type="button" onClick={() => void router.navigate({ to: "/" })}>返回首页</Button>
    </section>
  </AppShell>;
}
const templates = createRoute({
  getParentRoute: () => admin, path: "/templates", validateSearch: emptySearch,
  component: () => <PromptTemplatesPage />,
});
const users = createRoute({
  getParentRoute: () => admin, path: "/admin/users", validateSearch: emptySearch,
  component: () => <AdminUsersPage />,
});

const replace = { replace: true, search: true, hash: true } as const;
const library = createRoute({
  getParentRoute: page, path: "/style-library", validateSearch: librarySearch,
  beforeLoad: ({ search, location }) => {
    if (search.tab !== "templates") return;
    const { tab, ...rest } = parseSearch(location.searchStr);
    throw redirect({ href: "/templates" + stringifySearch(rest) + (location.hash ? "#" + location.hash : ""), replace: true });
  },
  component: () => <ImageAssetsPage />,
});
const legacySuite = createRoute({
  getParentRoute: page, path: "/suites/$suiteId",
  beforeLoad: ({ params }) => { throw redirect({ ...replace, to: "/create/suite/$suiteId", params }); },
});
const legacyBoard = createRoute({
  getParentRoute: page, path: "/suites/$suiteId/board",
  beforeLoad: ({ params }) => { throw redirect({ ...replace, to: "/create/canvas/$suiteId", params }); },
});
function legacyCreation<const T extends string>(path: T, to: "/create/suite" | "/create/replica") {
  return createRoute({
    getParentRoute: page, path,
    beforeLoad: () => { throw redirect({ ...replace, to }); },
  });
}
const fallback = createRoute({
  getParentRoute: () => root, path: "$",
  beforeLoad: () => { throw redirect({ to: "/", replace: true }); },
});

const routeTree = root.addChildren([
  authentication.addChildren([login, register, forgotPassword]),
  workspace.addChildren([
    legacyCreation("/suites/new", "/create/suite"),
    legacyCreation("/create/listing-copy", "/create/suite"),
    legacyCreation("/create/listing-copy/$id", "/create/suite"),
    legacyCreation("/reverse", "/create/replica"),
    home, suite.addChildren([suiteRecord]), video.addChildren([videoRecord]), aplus, replica,
    canvas, board, reverse, products, assets, settings, preferences, library, legacySuite, legacyBoard,
    admin.addChildren([templates, users]),
  ]),
  fallback,
]);

export const router = createRouter({
  routeTree, caseSensitive: true,
  parseSearch, stringifySearch,
  // Malformed percent escapes would throw before route params can be matched.
  rewrite: {
    input: ({ url }) => {
      try { decodeURIComponent(url.pathname); }
      catch { return new URL("/", url.origin); }
    },
  },
  context: { auth: { authEnabled: true, authenticated: false, user: null } },
});

declare module "@tanstack/react-router" {
  interface Register { router: typeof router }
}
