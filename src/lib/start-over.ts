import { callApi } from "@/lib/api";
import { forgetDevice, readOwner } from "@/lib/device";

/**
 * Erases the account's data, then this browser's copy, and reloads. Without an account there
 * is only the browser's. Says what stopped it, and then nothing has changed.
 */
export async function startOver(keepKey: boolean): Promise<"signed-out" | "unreachable" | void> {
  if (readOwner()) {
    const response = await callApi("/api/start-over", { method: "POST", body: { keepKey } }).catch(() => null);
    if (response?.status === 401) return "signed-out";
    if (!response?.ok) return "unreachable";
  }
  forgetDevice();
  window.history.replaceState(null, "", "/");
  window.location.reload();
}
