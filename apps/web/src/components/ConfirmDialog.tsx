import { Show, createSignal } from "solid-js";
import { AlertTriangle, LoaderCircle } from "lucide-solid";
import { closeConfirm, confirmRequest } from "../stores/dialogs";
import { Modal } from "./Modal";

export function ConfirmDialog() {
  const [busy, setBusy] = createSignal(false);

  const handleConfirm = async () => {
    const request = confirmRequest();
    if (!request || busy()) return;
    setBusy(true);
    try {
      await request.onConfirm();
      closeConfirm();
    } catch (error) {
      console.error("Confirmed action failed", error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={Boolean(confirmRequest())} onClose={() => !busy() && closeConfirm()} width="max-w-md" bodyClass="p-5">
      <Show when={confirmRequest()}>
        {(request) => (
          <div>
            <div class="flex items-start gap-3">
              <Show when={request().danger}>
                <div class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-red/20 bg-red/10 text-red">
                  <AlertTriangle size={17} />
                </div>
              </Show>
              <div class="min-w-0">
                <h2 class="text-[15px] font-semibold tracking-tight text-ink">{request().title}</h2>
                <Show when={request().message}>
                  <p class="mt-1.5 text-[13px] leading-relaxed text-ink-dim">{request().message}</p>
                </Show>
              </div>
            </div>
            <div class="mt-6 flex justify-end gap-2">
              <button
                type="button"
                class="h-8 rounded-lg border border-line bg-app-800 px-3 text-[12.5px] font-medium text-ink-dim transition hover:border-line-strong hover:text-ink"
                onClick={closeConfirm}
                disabled={busy()}
              >
                {request().cancelLabel ?? "Cancel"}
              </button>
              <button
                type="button"
                class={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition disabled:opacity-50 ${
                  request().danger
                    ? "bg-red/90 text-app-950 hover:bg-red"
                    : "bg-accent text-app-950 hover:bg-white"
                }`}
                onClick={handleConfirm}
                disabled={busy()}
              >
                <Show when={busy()}>
                  <LoaderCircle size={13} class="animate-spin" />
                </Show>
                {request().confirmLabel ?? "Confirm"}
              </button>
            </div>
          </div>
        )}
      </Show>
    </Modal>
  );
}
