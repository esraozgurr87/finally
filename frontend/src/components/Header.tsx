import type { ReactNode, Ref } from "react";
import { money, signedMoney, signedPercent, tone, toneClass } from "@/core/format";
import type { ConnectionStatus, Portfolio } from "@/core/types";
import { useLivePortfolio } from "@/hooks/useLivePortfolio";

const CONNECTION: Record<ConnectionStatus, { label: string; dot: string }> = {
  connected: { label: "Connected", dot: "bg-up" },
  reconnecting: { label: "Reconnecting", dot: "bg-focus" },
  disconnected: { label: "Disconnected", dot: "bg-down" },
};

interface HeaderProps {
  portfolio: Portfolio | null;
  status: ConnectionStatus;
  chatOpen: boolean;
  onToggleChat: () => void;
  toggleRef?: Ref<HTMLButtonElement>;
}

export function Header({ portfolio, status, chatOpen, onToggleChat, toggleRef }: HeaderProps) {
  const connection = CONNECTION[status];
  return (
    <header className="flex min-h-12 flex-wrap items-center gap-x-6 gap-y-1 border-b border-line bg-panel px-3 py-1">
      <h1 className="text-lg font-extrabold tracking-tight [font-stretch:120%]">FinAlly</h1>
      {portfolio ? <Totals portfolio={portfolio} /> : <Figures total="&mdash;" cash="&mdash;" pnl="&mdash;" />}
      <div className="ml-auto flex items-center gap-4">
        <span
          data-testid="connection-status"
          data-status={status}
          role="status"
          className="flex w-[104px] items-center gap-2 text-muted"
        >
          <span aria-hidden="true" className={`size-2 rounded-full ${connection.dot}`} />
          {connection.label}
        </span>
        <button
          ref={toggleRef}
          type="button"
          data-testid="chat-toggle"
          aria-expanded={chatOpen}
          aria-controls="chat-panel"
          onClick={onToggleChat}
          className="h-8 w-[112px] rounded-[3px] border border-edge font-semibold hover:bg-raised"
        >
          {chatOpen ? "Hide assistant" : "Show assistant"}
        </button>
      </div>
    </header>
  );
}

function Totals({ portfolio }: { portfolio: Portfolio }) {
  const live = useLivePortfolio(portfolio);
  return (
    <Figures
      total={money(live.total_value)}
      cash={money(live.cash_balance)}
      pnl={
        <span className={toneClass[tone(live.unrealized_pnl)]}>
          {signedMoney(live.unrealized_pnl)} ({signedPercent(live.unrealized_pnl_percent)})
        </span>
      }
    />
  );
}

function Figures({ total, cash, pnl }: { total: string; cash: string; pnl: ReactNode }) {
  return (
    <dl className="flex flex-wrap items-baseline gap-x-6">
      <Figure label="Portfolio value" width="min-w-[110px]">
        <span data-testid="total-value" className="text-xl font-bold">
          {total}
        </span>
      </Figure>
      <Figure label="Cash" width="min-w-[80px]">
        <span data-testid="cash-balance" className="text-[15px] font-semibold">
          {cash}
        </span>
      </Figure>
      <Figure label="Unrealized P&L" width="min-w-[150px]">
        <span className="text-[15px] font-semibold">{pnl}</span>
      </Figure>
    </dl>
  );
}

function Figure({ label, width, children }: { label: string; width: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={width}>{children}</dd>
    </div>
  );
}
