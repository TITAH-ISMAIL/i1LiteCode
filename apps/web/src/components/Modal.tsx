import type { JSX } from "solid-js";
import { Show, onCleanup, onMount } from "solid-js";
import { Portal } from "solid-js/web";
import { X } from "lucide-solid";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: JSX.Element;
  width?: string;
  bodyClass?: string;
}

export function Modal(props: ModalProps) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && props.open) {
      event.stopPropagation();
      props.onClose();
    }
  };

  onMount(() => document.addEventListener("keydown", onKeyDown));
  onCleanup(() => document.removeEventListener("keydown", onKeyDown));

  return (
    <Show when={props.open}>
      <Portal mount={document.body}>
        <div class="fixed inset-0 z-[90] flex items-center justify-center p-4">
          <div
            class="absolute inset-0 animate-fade-in bg-black/70 backdrop-blur-[1px]"
            onClick={props.onClose}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={props.title}
            class={`relative flex max-h-[88vh] w-full ${props.width ?? "max-w-lg"} animate-scale-in flex-col overflow-hidden rounded-[14px] border border-[#242424] bg-[#0a0a0a] shadow-[0_28px_90px_rgba(0,0,0,0.75)]`}
          >
            <Show when={props.title}>
              <div class="flex shrink-0 items-start justify-between gap-4 px-5 py-4">
                <div class="min-w-0">
                  <h2 class="text-[14px] font-medium tracking-[-0.01em] text-ink">{props.title}</h2>
                  <Show when={props.subtitle}>
                    <p class="mt-1 text-[12px] leading-relaxed text-[#8f8f8f]">{props.subtitle}</p>
                  </Show>
                </div>
                <button
                  type="button"
                  class="icon-btn -mr-1.5 -mt-1 !text-[#8f8f8f]"
                  onClick={props.onClose}
                  aria-label="Close dialog"
                >
                  <X size={16} />
                </button>
              </div>
            </Show>
            <div class={`min-h-0 flex-1 overflow-y-auto scrollbar-thin ${props.bodyClass ?? "px-5 pb-5"}`}>
              {props.children}
            </div>
          </div>
        </div>
      </Portal>
    </Show>
  );
}
