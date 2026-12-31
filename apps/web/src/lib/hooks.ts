import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Job } from "../api.ts";

/** Loads data, exposes a reload function, and reports the error as text. */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[]): { data: T | null; error: string; reload: () => Promise<void>; setData: (value: T) => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const value = await loader();
      // A slower, older request must not overwrite a newer answer.
      if (ticket === latest.current) {
        setData(value);
        setError("");
      }
    } catch (cause) {
      if (ticket === latest.current) setError(cause instanceof Error ? cause.message : String(cause));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload, setData };
}

type Listener = (job: Job) => void;
const listeners = new Set<Listener>();
let source: EventSource | null = null;

/** One shared server-sent-events connection for job updates. */
function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  if (!source) {
    source = new EventSource("/api/events");
    source.addEventListener("job", (event) => {
      const job = JSON.parse((event as MessageEvent<string>).data) as Job;
      for (const each of listeners) each(job);
    });
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      source?.close();
      source = null;
    }
  };
}

/** Calls `onChange` whenever a job matching `filter` starts, progresses or ends. */
export function useJobEvents(filter: (job: Job) => boolean, onChange: (job: Job) => void): void {
  const handler = useRef({ filter, onChange });
  handler.current = { filter, onChange };
  useEffect(() => subscribe((job) => {
    if (handler.current.filter(job)) handler.current.onChange(job);
  }), []);
}

/** Runs an action, tracking "busy" and the error message. */
export function useAction(): { busy: boolean; error: string; run: (action: () => Promise<unknown>) => Promise<boolean>; clear: () => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, clear: () => setError("") };
}

export function usePoll<T>(loader: () => Promise<T>, intervalMs: number): T | null {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    let stopped = false;
    const tick = () => loader().then((value) => !stopped && setData(value)).catch(() => undefined);
    void tick();
    const timer = setInterval(tick, intervalMs);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs]);
  return data;
}

export const inboxCount = () => api.inbox().then((items) => items.length);
