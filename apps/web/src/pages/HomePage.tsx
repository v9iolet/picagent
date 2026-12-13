import { useNavigate } from "@tanstack/react-router";
import { lazy, useCallback, useEffect, useState } from "react";
import type { ApiProductOnboardingSession } from "../api/client";
import { HomeLandingView } from "../features/home/HomeLandingView";
import "./HomePage.css";

const OnboardingSessionView = lazy(() => import("../features/home/OnboardingSessionView")
  .then(module => ({ default: module.OnboardingSessionView })));

export function HomePage({
  sessionId,
}: {
  sessionId?: string;
}) {
  const navigate = useNavigate();
  const [freshSession, setFreshSession] = useState<ApiProductOnboardingSession | null>(null);

  useEffect(() => {
    const previous = document.title;
    document.title = sessionId ? "新品建档 · PicAgent" : "首页 · PicAgent";
    return () => {
      document.title = previous;
    };
  }, [sessionId]);

  const handleSessionCreated = useCallback(
    (created: ApiProductOnboardingSession) => {
      setFreshSession(created);
      void navigate({ to: "/", search: { session: created.id } });
    },
    [navigate],
  );

  const handleConsumeInitialSession = useCallback(() => {
    setFreshSession(null);
  }, []);

  if (sessionId) {
    return (
      <OnboardingSessionView
        key={sessionId}
        sessionId={sessionId}
        initialSession={freshSession}
        onConsumeInitialSession={handleConsumeInitialSession}
      />
    );
  }

  return <HomeLandingView onSessionCreated={handleSessionCreated} />;
}
