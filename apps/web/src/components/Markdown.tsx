import { createMemo } from "solid-js";
import { renderMarkdown } from "../lib/markdown";

interface MarkdownProps {
  text: string;
  class?: string;
}

export function Markdown(props: MarkdownProps) {
  const html = createMemo(() => renderMarkdown(props.text));

  const handleClick = (event: MouseEvent & { currentTarget: HTMLDivElement }) => {
    const target = event.target as HTMLElement | null;
    const button = target?.closest<HTMLButtonElement>("[data-code-copy]");
    if (!button || !event.currentTarget.contains(button)) return;
    const block = button.closest(".code-block");
    const code = block?.querySelector("pre code");
    const content = code?.textContent ?? "";
    if (!content && !code) return;
    const markCopied = () => {
      const previous = button.textContent;
      button.textContent = "Copied";
      button.classList.add("copied");
      window.setTimeout(() => {
        if (!button.isConnected) return;
        button.textContent = previous ?? "Copy";
        button.classList.remove("copied");
      }, 1400);
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(content).then(markCopied).catch(() => undefined);
    }
  };

  return <div class={`md ${props.class ?? ""}`} innerHTML={html()} onClick={handleClick} />;
}
