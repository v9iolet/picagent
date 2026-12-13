import { aplusPlanSchema } from "@picagent/shared/creation-schemas";
import { type DraftScope } from "../../lib/draft-scope";
import { createDraftPersistence, createWorkbenchStore } from "../../lib/workbench-store";
import { newAplusDraft, type AplusDraft } from "./aplus-studio";

interface AplusWorkspace {
  routeKey: string;
  suiteId: string | null;
  draft: AplusDraft;
}

function decode(raw: unknown): AplusWorkspace | null {
  const saved = raw as Partial<AplusWorkspace> | null;
  if (typeof saved?.routeKey !== "string" || !Array.isArray(saved.draft?.images) ||
      !aplusPlanSchema.safeParse(saved.draft.config).success) return null;
  return saved as AplusWorkspace;
}

export function createAplusWorkspace(scope: DraftScope) {
  const persistence = createDraftPersistence(scope, "aplus", "workspace-v1", decode);
  const empty = (): AplusWorkspace => ({ routeKey: "new", suiteId: null, draft: newAplusDraft() });
  const store = createWorkbenchStore(scope, "aplus", () => persistence.read() ?? empty());

  function save(value: AplusWorkspace) {
    store.setState(value, true);
    persistence.write(value);
  }
  function clear() {
    store.setState(empty(), true);
    persistence.remove();
  }
  function trackDraft() {
    const initial = store.getState();
    const stored = JSON.stringify(persistence.read());
    return () => store.getState() === initial && JSON.stringify(persistence.read()) === stored;
  }
  return { store, save, clear, trackDraft };
}
