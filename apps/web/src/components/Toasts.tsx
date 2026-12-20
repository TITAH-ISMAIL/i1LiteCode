import { For, Show } from "solid-js";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-solid";
import { dismissToast, toasts } from "../stores/toasts";

export function Toasts() {
  return (
    <div class="pointer-events-none fixed bottom-4 right-4 z-[120] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2">
      <For each={toasts()}>
        {(toast) => (
          <div class="pointer-events-auto flex animate-slide-up items-start gap-3 rounded-xl border border-line bg-app-850/95 px-3.5 py-3 shadow-[0_16px_50px_rgba(0,0,0,0.55)] backdrop-blur-md">
            <div class="mt-0.5 shrink-0">
              <Show when={toast.kind === "error"}>
                <AlertCircle size={16} class="text-red" />
              </Show>
              <Show when={toast.kind === "success"}>
                <CheckCircle2 size={16} class="text-green" />
              </Show>
              <Show when={toast.kind === "info"}>
                <Info size={16} class="text-blue" />
              </Show>
            </div>
            <div class="min-w-0 flex-1">
              <p class="text-[12.5px] font-medium text-ink">{toast.title}</p>
              <Show when={toast.message}>
                <p class="mt-0.5 break-words text-[12px] leading-relaxed text-ink-dim">{toast.message}</p>
              </Show>
            </div>
            <button
              type="button"
              class="-mr-1 -mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:bg-white/5 hover:text-ink"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
            >
              <X size={13} />
            </button>
          </div>
        )}
      </For>
    </div>
  );
}
