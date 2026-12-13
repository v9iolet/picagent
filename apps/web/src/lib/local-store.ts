import { useState, type SetStateAction } from "react";
import { createStore, useStore } from "zustand";

// Each mounted editor or gallery owns its state. Functional updates read the
// latest value, including changes made while an async draft write was pending.
export function useLocalStore<T extends object>(initial: () => T) {
  const [store] = useState(() => {
    const state = createStore<T>(initial);
    function update<K extends keyof T>(key: K, value: SetStateAction<T[K]>) {
      const current = state.getState()[key];
      const next = typeof value === "function" ? (value as (previous: T[K]) => T[K])(current) : value;
      if (!Object.is(current, next)) state.setState(previous => ({ ...previous, [key]: next }), true);
    }
    return { state, update };
  });
  return [useStore(store.state), store.update] as const;
}
