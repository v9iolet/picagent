import { cn } from "../lib/utils";
import { Link } from "@tanstack/react-router";
import { useOptionalAuth } from "../context/AuthContext";
import { useModelSettings } from "../context/AppConfigContext";
import type { ModelCapability } from "@picagent/shared/model-settings";
import { useEffect, useState } from "react";

export function Icon({ name }: { name: string }) {
  return <svg aria-hidden="true" width="16" height="16" className="shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><use href={`/assets/icons.svg#${name}`} /></svg>;
}

export function ImageWithState({
  src,
  alt,
  className,
  loading = "lazy",
  fetchPriority = "auto",
  retryable = true,
  onClick,
}: {
  src?: string | null;
  alt: string;
  className?: string;
  loading?: "eager" | "lazy";
  fetchPriority?: "high" | "low" | "auto";
  retryable?: boolean;
  onClick?: () => void;
}) {
  const [result, setResult] = useState<{ src: string; state: "ready" | "error" }>();
  const state = result?.src === src ? result?.state : "loading";
  const [attempt, setAttempt] = useState(0);
  function retry() {
    setResult(undefined);
    setAttempt(value => value + 1);
  }
  const frame = cn("relative grid size-full min-h-0 place-items-center overflow-hidden bg-muted", className);
  if (!src) return <span className={frame} role="img" aria-label={`${alt}不可用`} />;
  return <span className={frame} data-state={state}>
    <img className="size-full min-h-0 object-contain" key={`${src}:${attempt}`} src={src} alt={alt} loading={loading} decoding="async" fetchPriority={fetchPriority} onLoad={() => setResult({ src, state: "ready" })} onError={() => setResult({ src, state: "error" })} onClick={onClick} />
    {state === "loading" && <span className="absolute inset-0 grid place-items-center bg-muted" aria-hidden="true"><i className="size-4 animate-spin rounded-full border-2 border-input border-t-foreground" /></span>}
    {state === "error" && (
      <span className="absolute inset-0 grid place-items-center bg-muted text-xs text-muted-foreground [&[role=button]]:cursor-pointer"
        role={retryable ? "button" : undefined} tabIndex={retryable ? 0 : undefined}
        onClick={retryable ? event => { event.stopPropagation(); retry(); } : undefined}
        onKeyDown={retryable ? event => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          event.stopPropagation();
          retry();
        } : undefined}>
        {retryable ? "重新加载" : "图片不可用"}
      </span>
    )}
  </span>;
}

export function ModelSettingsMessage({ message, code = "" }: { message: string; code?: string }) {
  const auth = useOptionalAuth();
  if (/TEMPLATE_(NOT_FOUND|OUTDATED|NOT_PUBLISHED)$/.test(code) || message.includes("模板库发布")) {
    if (auth?.user?.role === "user") return <>系统提示词模板暂未就绪，请联系管理员</>;
    return <><span>{message}</span> · <Link to="/templates" target="_blank" rel="noopener">前往模板库</Link></>;
  }
  return <>{message}{(code === "LLM_NOT_CONFIGURED" || code.endsWith("_MODEL_NOT_CONFIGURED") || /配置.*(偏好设置|默认.*模型)/.test(message)) &&
    <> · <Link to="/settings" target="_blank" rel="noopener">前往配置模型渠道</Link></>}</>;
}

export function MissingModelNotice({ required }: { required: ModelCapability[] }) {
  const { modelSettings, loading, error, refreshModelSettings } = useModelSettings();
  const missing = modelSettings ? required.filter(capability => !modelSettings.preferences[capability]) : [];
  const needsRefresh = missing.length > 0;
  useEffect(() => {
    if (!needsRefresh) return;
    const refresh = () => { void refreshModelSettings(); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [needsRefresh, refreshModelSettings]);
  const labels = { image: "生图", vision: "视觉", video: "视频" };
  return !loading && !error && missing.length > 0 ? <p role="status" className="shrink-0 bg-amber-50 px-4 py-2 text-sm text-amber-900 [&_a]:underline"><ModelSettingsMessage
    message={`尚未配置默认${missing.map(capability => labels[capability]).join("与")}模型`} /></p> : null;
}
