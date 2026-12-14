import { usePageTitle } from "../hooks/usePageTitle";
import { lazy } from "react";
import { HomeLandingView } from "../features/home/HomeLandingView";

const OnboardingSessionView = lazy(() => import("../features/home/OnboardingSessionView")
  .then(module => ({ default: module.OnboardingSessionView })));

export function HomePage({ sessionId }: { sessionId?: string }) {
  usePageTitle(sessionId ? "新品建档" : "首页");
  return sessionId ? <OnboardingSessionView key={sessionId} sessionId={sessionId} /> : <HomeLandingView />;
}
