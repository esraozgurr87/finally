import type { ReactNode } from "react";
import type { Resource } from "@/hooks/useResource";

interface PanelProps {
  title: string;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function Panel({ title, aside, className = "", children }: PanelProps) {
  return (
    <section aria-label={title} className={`flex min-h-0 min-w-0 flex-col bg-panel ${className}`}>
      <header className="flex h-8 shrink-0 items-center justify-between gap-3 px-3">
        <h2 className="shrink-0 font-semibold">{title}</h2>
        <div className="min-w-0 truncate text-xs text-muted">{aside}</div>
      </header>
      {children}
    </section>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-1 items-center justify-center p-4 text-center text-muted">
      <div className="max-w-[44ch]">{children}</div>
    </div>
  );
}

interface LoadedProps<T> {
  resource: Resource<T>;
  /** What is being loaded, as in "Loading your positions". */
  name: string;
  children: (data: T) => ReactNode;
}

/** Shows loading and first-load errors. A failed refresh keeps the old data on screen. */
export function Loaded<T>({ resource, name, children }: LoadedProps<T>) {
  const { data, error, refresh } = resource;
  if (data !== null) return children(data);
  if (!error) {
    return (
      <Notice>
        <p role="status">Loading {name}</p>
      </Notice>
    );
  }
  return (
    <Notice>
      <p role="alert">
        Couldn&apos;t load {name}. {error} <Retry onClick={() => void refresh()} />
      </p>
    </Notice>
  );
}

export function Retry({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="font-semibold text-ink underline">
      Try again
    </button>
  );
}
