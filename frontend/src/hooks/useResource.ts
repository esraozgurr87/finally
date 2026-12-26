import { useCallback, useMemo, useRef, useState } from "react";
import { errorText } from "@/core/api";

export interface Resource<T> {
  /** Null until the first successful load. Kept when a later refresh fails. */
  data: T | null;
  error: string | null;
  refresh: () => Promise<void>;
  /** Replaces the data and discards any refresh already in flight. */
  set: (data: T) => void;
}

/** A fetched value in which the most recently started request always wins. */
export function useResource<T>(load: () => Promise<T>): Resource<T> {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++latest.current;
    try {
      const data = await load();
      if (id === latest.current) setState({ data, error: null });
    } catch (error) {
      if (id === latest.current) setState((s) => ({ ...s, error: errorText(error) }));
    }
  }, [load]);

  const set = useCallback((data: T) => {
    latest.current++;
    setState({ data, error: null });
  }, []);

  return useMemo(() => ({ ...state, refresh, set }), [state, refresh, set]);
}
