import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import { money, quantity } from "@/core/format";
import type { ChatTrade, ChatWatchlistChange } from "@/core/types";
import type { ChatEntry, useChat } from "@/hooks/useChat";

const IDEAS = ["How is my portfolio doing?", "Buy 5 NVDA", "Add PYPL to my watchlist"];
/** The API rejects longer messages. */
const MAX_LENGTH = 4000;

interface ChatPanelProps {
  chat: ReturnType<typeof useChat>;
  /** False hides the panel; null leaves it to the window width. */
  open: boolean | null;
  onClose: () => void;
  /** Floating over the workspace rather than docked beside it. */
  overlay: boolean;
  inputRef: Ref<HTMLTextAreaElement>;
}

export function ChatPanel({ chat, open, onClose, overlay, inputRef }: ChatPanelProps) {
  const { entries, pending, send, retry } = chat;
  const [draft, setDraft] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const visibility = open === null ? "flex max-[1199px]:hidden" : open ? "flex" : "hidden";

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [entries, pending]);

  function submit() {
    const message = draft.trim();
    if (!message || pending) return;
    send(message);
    setDraft("");
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <aside
      id="chat-panel"
      data-testid="chat-panel"
      aria-label="Assistant"
      onKeyDown={(e) => overlay && e.key === "Escape" && onClose()}
      className={`chat min-h-0 flex-col bg-panel ${visibility}`}
    >
      <div className="flex h-8 shrink-0 items-center justify-between pr-1 pl-3">
        <h2 className="font-semibold">Assistant</h2>
        {overlay && (
          <button
            type="button"
            aria-label="Close assistant"
            onClick={onClose}
            className="size-7 text-lg leading-none text-muted hover:text-ink"
          >
            &times;
          </button>
        )}
      </div>
      <div
        ref={log}
        role="log"
        aria-label="Conversation"
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-2"
      >
        {entries.length === 0 && <Welcome onPick={setDraft} />}
        {entries.map((entry) => (
          <Entry key={entry.id} entry={entry} onRetry={retry} busy={pending} />
        ))}
        {pending && (
          <p data-testid="chat-loading" className="thinking flex items-center gap-1 text-muted">
            <span className="mr-1">Thinking</span>
            <i aria-hidden="true" />
            <i aria-hidden="true" />
            <i aria-hidden="true" />
          </p>
        )}
      </div>
      <form
        className="flex shrink-0 items-end gap-2 border-t border-line p-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          ref={inputRef}
          data-testid="chat-input"
          aria-label="Message the assistant"
          placeholder="Ask, or tell it to trade"
          rows={2}
          maxLength={MAX_LENGTH}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          className="field h-auto! flex-1 resize-none py-1.5"
        />
        <button type="submit" data-testid="chat-send" disabled={pending || !draft.trim()} className="button">
          Send
        </button>
      </form>
    </aside>
  );
}

function Welcome({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="text-muted">
      <p>
        Ask about your holdings, or have the assistant trade and edit your watchlist. It places trades right away, with
        simulated money.
      </p>
      <ul className="mt-3 flex flex-col items-start gap-1.5">
        {IDEAS.map((idea) => (
          <li key={idea}>
            <button
              type="button"
              onClick={() => onPick(idea)}
              className="rounded-[3px] border border-edge px-2 py-1 text-ink hover:bg-raised"
            >
              {idea}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface EntryProps {
  entry: ChatEntry;
  busy: boolean;
  onRetry: (entry: Extract<ChatEntry, { kind: "error" }>) => void;
}

function Entry({ entry, busy, onRetry }: EntryProps) {
  if (entry.kind === "user") {
    return (
      <p
        data-testid="chat-message-user"
        className="max-w-[88%] self-end rounded-[3px] bg-raised px-2.5 py-1.5 whitespace-pre-wrap wrap-anywhere"
      >
        {entry.text}
      </p>
    );
  }
  if (entry.kind === "error") {
    return (
      <div role="alert" data-testid="chat-error" className="border-l-2 border-down pl-2.5">
        <p>No reply. {entry.text}</p>
        <button type="button" disabled={busy} onClick={() => onRetry(entry)} className="mt-1 font-semibold underline">
          Send again
        </button>
      </div>
    );
  }
  const { message, trades, watchlist_changes: changes } = entry.reply;
  return (
    <div data-testid="chat-message-assistant" className="flex flex-col gap-2">
      <p className="leading-relaxed whitespace-pre-wrap wrap-anywhere">{withBold(message)}</p>
      {trades.length + changes.length > 0 && (
        <ul className="flex flex-col gap-1">
          {changes.map((change, i) => (
            <WatchlistAction key={`w${i}`} change={change} />
          ))}
          {trades.map((trade, i) => (
            <TradeAction key={`t${i}`} trade={trade} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Models often bold with **asterisks**; everything else stays plain text. */
function withBold(text: string): ReactNode[] {
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));
}

function TradeAction({ trade }: { trade: ChatTrade }) {
  const { side, ticker, price, status, error } = trade;
  const order = `${quantity(trade.quantity)} ${ticker}`;
  if (status === "failed") {
    // A malformed order from the model can lack a side, ticker or quantity.
    const complete = side && ticker && trade.quantity > 0;
    return (
      <Action testId="chat-action-trade" status={status} error={error}>
        {complete ? `Couldn't ${side} ${order}` : `Couldn't place ${ticker ? `the ${ticker}` : "a"} trade`}
      </Action>
    );
  }
  return (
    <Action testId="chat-action-trade" status={status} error={error}>
      {side === "buy" ? "Bought" : "Sold"} {order}
      {price !== null && ` at ${money(price)}`}
    </Action>
  );
}

function WatchlistAction({ change }: { change: ChatWatchlistChange }) {
  const { action, status, error } = change;
  const ticker = change.ticker || "a ticker";
  const failed = `Couldn't ${action || "change"} ${ticker}`;
  const applied = action === "add" ? `Added ${ticker} to the watchlist` : `Removed ${ticker} from the watchlist`;
  return (
    <Action testId="chat-action-watchlist" status={status} error={error}>
      {status === "failed" ? failed : applied}
    </Action>
  );
}

interface ActionProps {
  testId: string;
  status: string;
  error: string | null;
  children: ReactNode;
}

function Action({ testId, status, error, children }: ActionProps) {
  const failed = status === "failed";
  return (
    <li
      data-testid={testId}
      data-status={status}
      className={`flex gap-2 rounded-[3px] border bg-base px-2.5 py-1.5 ${failed ? "border-down" : "border-line"}`}
    >
      <span aria-hidden="true" className={`font-bold ${failed ? "text-down" : "text-up"}`}>
        {failed ? "\u00d7" : "\u2713"}
      </span>
      <span className="min-w-0 wrap-anywhere">
        <span className="font-semibold">{children}</span>
        {error && <span className="block text-xs text-muted">{error}</span>}
      </span>
    </li>
  );
}
