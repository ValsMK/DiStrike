import { useEffect, useRef, useState } from "react";
import { Radio, LoaderCircle } from "lucide-react";
import { advice, diagnose, summary, type Report } from "./network";
import type { Preferences } from "./types";
import { CopyText, describe } from "./ui";

export function Diagnostics({ report }: { report: Report }) {
  const text = summary(report);
  return (
    <div className="network-report">
      <p>{advice(report)}</p>
      <pre className="key">{text}</pre>
      <CopyText value={text} title="Скопировать отчёт без IP" />
    </div>
  );
}
export function NetworkCheck({ prefs }: { prefs: Preferences }) {
  const [report, set] = useState<Report>(),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    set(undefined);
    fail("");
    wait(false);
    return () => controller.current?.abort();
  }, [prefs.stun, prefs.turn, prefs.username, prefs.password, prefs.relay, prefs.autoTurn]);
  async function check() {
    const request = new AbortController();
    controller.current = request;
    fail("");
    set(undefined);
    wait(true);
    try {
      const result = await diagnose(prefs, request.signal);
      if (!request.signal.aborted) set(result);
    } catch (e) {
      if (!request.signal.aborted) fail(describe(e));
    } finally {
      if (!request.signal.aborted) wait(false);
    }
  }
  return (
    <div className="stack">
      <button type="button" className="btn secondary" disabled={busy} onClick={check}>
        {busy ? <LoaderCircle className="animate-spin" /> : <Radio />}
        {busy ? "Проверяем маршруты…" : "Проверить сеть"}
      </button>
      {error && <p className="warning">{error}</p>}
      {report && <Diagnostics report={report} />}
    </div>
  );
}
