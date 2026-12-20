import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
} from "solid-js";
import type { ThreadDTO } from "@i1litecode/shared";
import { AlertCircle, ArrowDown, LoaderCircle, X } from "lucide-solid";
import { chat, dismissChatError } from "../stores/chat";
import { MessageItem, isVisibleMessage } from "./MessageItem";

interface MessageListProps {
  thread: ThreadDTO;
}

export function MessageList(props: MessageListProps) {
  let scroller: HTMLDivElement | undefined;
  const [autoScroll, setAutoScroll] = createSignal(true);
  const [showJump, setShowJump] = createSignal(false);

  const visible = createMemo(() => chat.messages.filter(isVisibleMessage));
  const working = () => props.thread.status === "working";
  const lastUserIndex = createMemo(() => {
    const list = visible();
    for (let index = list.length - 1; index >= 0; index -= 1) {
      if (list[index]?.type === "user") return index;
    }
    return -1;
  });

  const distanceFromBottom = () => {
    if (!scroller) return 0;
    return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  };

  const scrollToBottom = (behavior: ScrollBehavior = "auto") => {
    if (!scroller) return;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior });
    setShowJump(false);
  };

  const handleScroll = () => {
    const distance = distanceFromBottom();
    const atBottom = distance < 100;
    setAutoScroll(atBottom);
    setShowJump(!atBottom);
  };

  /* Auto-scroll while new content streams in, but only if the user is at the bottom. */
  const contentTick = createMemo(() => {
    const list = visible();
    let weight = list.length * 1000;
    for (const message of list) {
      if (message.type === "user") weight += (message.text ?? "").length;
      else if (message.type === "assistant") {
        for (const part of message.content ?? []) {
          if (part.type === "text" || part.type === "reasoning") weight += part.text.length;
          else if (part.type === "tool") {
            if (part.state.status === "streaming") weight += part.state.input.length + 17;
            else if (part.state.status === "running") weight += 23 + JSON.stringify(part.state.metadata ?? {}).length;
            else if (part.state.status === "completed") weight += 31 + part.state.content.reduce((sum, item) => sum + (item.text?.length ?? 0), 0);
            else weight += 37;
          }
        }
      } else if (message.type === "compaction" || message.type === "shell") {
        weight += (message.text ?? "").length;
      }
    }
    return weight;
  });

  const lastMessageIsUser = createMemo(() => {
    const list = visible();
    return list.length > 0 && list[list.length - 1]?.type === "user";
  });

  createEffect(
    on(contentTick, () => {
      if (lastMessageIsUser()) setAutoScroll(true);
      if (autoScroll()) {
        requestAnimationFrame(() => scrollToBottom("auto"));
      }
    }),
  );

  createEffect(
    on(
      () => [props.thread.id, chat.threadId, chat.loaded, chat.loading] as const,
      () => {
        setAutoScroll(true);
        setShowJump(false);
        requestAnimationFrame(() => scrollToBottom("auto"));
        window.setTimeout(() => {
          if (autoScroll()) scrollToBottom("auto");
        }, 80);
      },
    ),
  );

  createEffect(
    on(
      () => working(),
      (isWorking) => {
        if (isWorking && autoScroll()) requestAnimationFrame(() => scrollToBottom("auto"));
      },
    ),
  );

  onMount(() => {
    requestAnimationFrame(() => scrollToBottom("auto"));
    const timer = window.setInterval(() => {
      // Keep relative visibility accurate if the viewport resizes.
      if (scroller && scroller.clientHeight > 0) {
        const oldHeight = scroller.dataset.height ? Number(scroller.dataset.height) : 0;
        if (oldHeight !== scroller.clientHeight) {
          scroller.dataset.height = String(scroller.clientHeight);
          if (autoScroll()) scrollToBottom("auto");
        }
      }
    }, 400);
    onCleanup(() => window.clearInterval(timer));
  });

  const hasInlineError = createMemo(() => visible().some((message) => message.type === "assistant" && message.error?.message));
  const showGlobalError = () => Boolean(chat.error) && !hasInlineError();
  const hasRenderableEmptyAssistant = createMemo(() => {
    const list = visible();
    const last = list[list.length - 1];
    return Boolean(
      last &&
        last.type === "assistant" &&
        (last.content?.length ?? 0) === 0 &&
        !last.error &&
        working(),
    );
  });
  const loading = () => chat.loading && visible().length === 0;

  return (
    <div class="relative min-h-0 flex-1">
      <div
        ref={scroller}
        class="h-full overflow-y-auto overscroll-contain scrollbar-thin"
        onScroll={handleScroll}
        data-testid="message-scroll"
      >
        <div class="mx-auto flex min-h-full w-full max-w-[840px] flex-col px-4 pb-10 pt-6 sm:px-6">
          {/* Loading skeleton */}
          <Show when={loading()}>
            <div class="space-y-6" data-testid="messages-loading">
              <div class="flex justify-end">
                <div class="h-10 w-[42%] animate-pulse rounded-2xl bg-app-800/80" />
              </div>
              <div class="flex gap-2.5">
                <div class="h-[22px] w-[22px] shrink-0 animate-pulse rounded-md bg-app-800" />
                <div class="flex-1 space-y-2.5 pt-1">
                  <div class="h-3.5 w-[86%] animate-pulse rounded bg-app-800/80" />
                  <div class="h-3.5 w-[72%] animate-pulse rounded bg-app-800/80" />
                  <div class="h-3.5 w-[48%] animate-pulse rounded bg-app-800/80" />
                </div>
              </div>
            </div>
          </Show>

          <Show when={!loading()}>
            <Show when={visible().length === 0 && !working()}>
              <div class="flex flex-1 flex-col items-center justify-center py-20 text-center">
                <p class="text-[13.5px] font-medium text-ink-dim">No messages yet</p>
                <p class="mt-1 text-[12px] text-ink-faint">
                  Send a prompt below to start the conversation.
                </p>
              </div>
            </Show>

            <div class="space-y-6" data-testid="message-list">
              <For each={visible()}>
                {(message, index) => (
                  <div data-message-id={message.id} data-message-type={message.type}>
                    <MessageItem
                      message={message}
                      thread={props.thread}
                      working={working()}
                      isLast={index() === visible().length - 1}
                      expandFiles={index() > lastUserIndex()}
                    />
                  </div>
                )}
              </For>
            </div>

            {/* Working indicator (when no empty assistant placeholder is already shown) */}
            <Show when={working() && !hasRenderableEmptyAssistant() && visible().length > 0}>
              <div class="mt-5 flex items-center gap-2.5 pl-[32px]" data-testid="working-indicator">
                <span class="flex items-center gap-1">
                  <span class="typing-dot" />
                  <span class="typing-dot [animation-delay:150ms]" />
                  <span class="typing-dot [animation-delay:300ms]" />
                </span>
                <span class="shimmer-text text-[12px]">Working…</span>
              </div>
            </Show>

            {/* Auto-retry notice */}
            <Show when={chat.retry}>
              <div class="mt-5 flex items-start gap-2.5 rounded-xl border border-amber/20 bg-amber/[0.05] px-3.5 py-3 text-[12px] text-amber/90">
                <LoaderCircle size={14} class="mt-0.5 shrink-0 animate-spin" />
                <span class="min-w-0 break-words leading-relaxed">{chat.retry}</span>
              </div>
            </Show>

            {/* Run / request error banner */}
            <Show when={showGlobalError()}>
              <div
                class="mt-5 flex items-start gap-2.5 rounded-xl border border-red/25 bg-red/[0.06] px-3.5 py-3"
                data-testid="chat-error"
              >
                <AlertCircle size={15} class="mt-0.5 shrink-0 text-red" />
                <div class="min-w-0 flex-1">
                  <p class="text-[12.5px] font-medium text-red">Something went wrong</p>
                  <p class="mt-0.5 break-words whitespace-pre-wrap text-[12px] leading-relaxed text-ink-dim">
                    {chat.error}
                  </p>
                </div>
                <button
                  type="button"
                  class="icon-btn !h-6 !w-6 shrink-0"
                  onClick={dismissChatError}
                  aria-label="Dismiss error"
                >
                  <X size={13} />
                </button>
              </div>
            </Show>
          </Show>
        </div>
      </div>

      <Show when={showJump()}>
        <button
          type="button"
          class="absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-app-850/95 px-3 py-1.5 text-[11.5px] font-medium text-ink-dim shadow-[0_8px_24px_rgba(0,0,0,0.45)] backdrop-blur transition hover:border-line-strong hover:text-ink"
          onClick={() => {
            setAutoScroll(true);
            scrollToBottom("smooth");
          }}
        >
          <ArrowDown size={12.5} />
          Jump to latest
        </button>
      </Show>
    </div>
  );
}
