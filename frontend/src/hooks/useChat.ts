import { useCallback, useRef, useState } from "react";
import { api, errorText } from "@/core/api";
import type { ChatResponse } from "@/core/types";

export type ChatEntry =
  | { id: number; kind: "user"; text: string }
  | { id: number; kind: "assistant"; reply: ChatResponse }
  | { id: number; kind: "error"; text: string; retry: string };

export function useChat(onReply: () => void) {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const nextId = useRef(0);

  const ask = useCallback(
    async (message: string) => {
      busy.current = true;
      setPending(true);
      let entry: ChatEntry;
      try {
        entry = { id: nextId.current++, kind: "assistant", reply: await api.chat(message) };
      } catch (error) {
        entry = { id: nextId.current++, kind: "error", text: errorText(error), retry: message };
      }
      setEntries((list) => [...list, entry]);
      busy.current = false;
      setPending(false);
      onReply();
    },
    [onReply],
  );

  const send = useCallback(
    (message: string) => {
      if (busy.current) return;
      setEntries((list) => [...list, { id: nextId.current++, kind: "user", text: message }]);
      void ask(message);
    },
    [ask],
  );

  /** Resends a failed message without repeating it in the conversation. */
  const retry = useCallback(
    (entry: Extract<ChatEntry, { kind: "error" }>) => {
      if (busy.current) return;
      setEntries((list) => list.filter((e) => e.id !== entry.id));
      void ask(entry.retry);
    },
    [ask],
  );

  return { entries, pending, send, retry };
}
