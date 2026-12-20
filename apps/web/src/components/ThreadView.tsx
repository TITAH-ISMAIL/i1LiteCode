import { For, Show, createMemo } from "solid-js";
import { TriangleAlert, ChevronRight, FileDiff } from "lucide-solid";
import { selectedThread, setRightPanel } from "../stores/app";
import { chat } from "../stores/chat";
import { Composer } from "./Composer";
import { FormCard } from "./FormCard";
import { MessageList } from "./MessageList";
import { PermissionCard } from "./PermissionCard";

function TurnChangesBar() {
  const totals = createMemo(() => ({
    files: chat.diffs.length,
    additions: chat.diffs.reduce((sum, diff) => sum + (diff.additions || 0), 0),
    deletions: chat.diffs.reduce((sum, diff) => sum + (diff.deletions || 0), 0),
  }));

  const names = createMemo(() => chat.diffs.map((diff) => diff.file));
  const previewNames = createMemo(() => {
    const list = names();
    if (list.length <= 2) return list.join(", ");
    return `${list.slice(0, 2).join(", ")} +${list.length - 2} more`;
  });

  return (
    <div
      class="flex items-center gap-2.5 rounded-xl border border-[#1e1e1e] bg-[#080808] px-2.5 py-2"
      data-testid="turn-changes-bar"
    >
      <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#242424] bg-[#0d0d0d] text-[#a5a5a5]">
        <FileDiff size={14} />
      </span>
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 leading-none">
          <span class="text-[12px] font-medium text-[#ededed]">
            {totals().files} file{totals().files === 1 ? "" : "s"} changed
          </span>
          <span class="font-mono text-[10.5px] tabular-nums text-[#4ade80]">+{totals().additions}</span>
          <span class="font-mono text-[10.5px] tabular-nums text-[#f87171]">−{totals().deletions}</span>
        </div>
        <div
          class="mt-1 min-w-0 truncate font-mono text-[10.5px] text-[#8f8f8f]"
          title={names().join("\n")}
        >
          {previewNames()}
        </div>
      </div>
      <button
        type="button"
        class="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-[#2a2a2a] bg-[#111] px-2.5 text-[11.5px] font-medium text-[#ededed] transition hover:border-[#3a3a3a] hover:bg-[#181818]"
        onClick={() => setRightPanel("changes")}
      >
        Review changes
        <ChevronRight size={12.5} class="text-[#8f8f8f]" />
      </button>
    </div>
  );
}

export function ThreadView() {
  const thread = () => {
    const current = selectedThread();
    if (!current) throw new Error("ThreadView mounted without a thread");
    return current;
  };

  const showTurnChanges = () =>
    chat.threadId === thread().id && thread().status !== "working" && chat.diffs.length > 0;

  return (
    <div class="flex min-h-0 flex-1 flex-col" data-testid="thread-view">
      <Show when={thread().status === "missing"}>
        <div class="flex items-center justify-center gap-2 border-b border-red/20 bg-red/[0.06] px-4 py-2 text-[12px] text-red">
          <TriangleAlert size={13.5} />
          The OpenCode session for this thread no longer exists. You can archive or delete it from the sidebar.
        </div>
      </Show>

      <MessageList thread={thread()} />

      {/* Composer + interactive cards */}
      <div class="shrink-0 bg-gradient-to-t from-black via-black to-black/80 px-4 pb-3 pt-2 sm:px-6">
        <div class="mx-auto w-full max-w-[840px] space-y-2.5">
          <Show when={showTurnChanges()}>
            <TurnChangesBar />
          </Show>

          <Show when={chat.threadId === thread().id}>
            <For each={chat.forms}>
              {(form) => <FormCard threadId={thread().id} form={form} />}
            </For>
            <For each={chat.permissions}>
              {(permission) => <PermissionCard threadId={thread().id} permission={permission} />}
            </For>
          </Show>

          <Composer thread={thread()} variant="thread" autoFocus />
        </div>
      </div>
    </div>
  );
}
