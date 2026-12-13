import { Link } from "@tanstack/react-router";
import { useOptionalAuth } from "../context/AuthContext";
import { useModelSettings } from "../context/AppConfigContext";
import type { ModelCapability } from "@picagent/shared/model-settings";
import { useEffect, useState } from "react";

export function Icon({ name }: { name: string }) {
  return <svg aria-hidden="true"><use href={`/assets/icons.svg#${name}`} /></svg>;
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
  const [state, setState] = useState<"loading" | "ready" | "error">(src ? "loading" : "error");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { setState(src ? "loading" : "error"); }, [src]);
  if (!src) return <span className={`image-state ${className ?? ""} is-error`} role="img" aria-label={`${alt}不可用`} />;
  return <span className={`image-state ${className ?? ""} ${state}`}>
    <img key={`${src}:${attempt}`} src={src} alt={alt} loading={loading} decoding="async" fetchPriority={fetchPriority} onLoad={() => setState("ready")} onError={() => setState("error")} onClick={onClick} />
    {state === "loading" && <span className="image-state-loading" aria-hidden="true"><i /></span>}
    {state === "error" && <span className="image-state-error" role={retryable ? "button" : undefined} tabIndex={retryable ? 0 : undefined} onClick={retryable ? () => { setAttempt((value) => value + 1); setState("loading"); } : undefined} onKeyDown={retryable ? (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setAttempt((value) => value + 1); setState("loading"); } } : undefined}>{retryable ? "重新加载" : "图片不可用"}</span>}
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
  return !loading && !error && missing.length > 0 ? <p role="status" className="ss-note"><ModelSettingsMessage
    message={`尚未配置默认${missing.map(capability => labels[capability]).join("与")}模型`} /></p> : null;
}
