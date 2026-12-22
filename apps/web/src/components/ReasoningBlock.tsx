import { Show, createSignal } from "solid-js";
import { Brain, ChevronDown } from "lucide-solid";
import { formatDuration } from "../lib/format";

interface ReasoningBlockProps {
  text: string;
  time?: { created?: number; completed?: number };
  active?: boolean;
}

export function ReasoningBlock(props: ReasoningBlockProps) {
  const [open, setOpen] = createSignal(Boolean(props.active));

  const duration = () => {
    const created = props.time?.created;
    const completed = props.time?.completed;
    if (!created || !completed || completed < created) return "";
    return formatDuration(completed - created);
  };

  const label = () => {
    if (props.active) return "Thinking…";
    const d = duration();
    return d ? `Thought for ${d}` : "Thinking";
  };

  return (
    <div class="my-1.5 rounded-lg border border-line-soft/80 bg-app-900/40">
      <button
        type="button"
        class="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12.5px] text-ink-faint transition hover:text-ink-dim"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open()}
      >
        <Brain size={12.5} class={props.active ? "text-accent animate-pulse-soft" : "text-ink-faint"} />
        <span class={props.active ? "shimmer-text" : ""}>{label()}</span>
        <ChevronDown
          size={12}
          class={`ml-auto shrink-0 text-ink-ghost transition-transform duration-150 ${open() ? "rotate-180" : ""}`}
        />
      </button>
      <Show when={open() && props.text.trim()}>
        <div class="border-t border-line-soft/70 px-3 py-2.5">
          <div class="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink-faint">
            {props.text}
          </div>
        </div>
      </Show>
    </div>
  );
}
