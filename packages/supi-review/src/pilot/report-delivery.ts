import { reportEntry, reusedKeys } from "../feedback/complete-report.ts";

/** Retain only delivery identity and reused positions, never the tool message or findings. */
export const pilotDelivery = Symbol("pilotDelivery");

/** First complete deliveries with no reused findings also rule out later collections. */
export function readPilotDelivery(entry: unknown) {
  const report = reportEntry(entry);
  if (!report || (report.toolName === "agent_result" && report.complete !== true)) return;
  return { executionId: report.executionId, reused: reusedKeys(report) };
}

/** Read delivery facts from either compacted JSONL entries or raw session branches. */
export function branchDeliveries(entries: readonly unknown[]) {
  const deliveries = new Map<string, ReadonlySet<string>>();
  for (const entry of entries) {
    const retained = entry as { [pilotDelivery]?: ReturnType<typeof readPilotDelivery> } | null;
    const delivery = retained?.[pilotDelivery] ?? readPilotDelivery(entry);
    if (delivery && !deliveries.has(delivery.executionId))
      deliveries.set(delivery.executionId, delivery.reused);
  }
  return deliveries;
}
