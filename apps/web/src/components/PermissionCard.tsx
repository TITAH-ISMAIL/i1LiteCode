import { For, Show, createSignal } from "solid-js";
import type { PermissionRequest } from "@i1litecode/shared";
import { Check, LoaderCircle, ShieldAlert, X } from "lucide-solid";
import { titleCase } from "../lib/format";
import { replyPermission } from "../stores/chat";

const ACTION_LABELS: Record<string, string> = {
  bash: "Run a command",
  shell: "Run a command",
  edit: "Edit files",
  write: "Write files",
  patch: "Apply a patch",
  apply_patch: "Apply a patch",
  read: "Read files",
  webfetch: "Fetch a URL",
  websearch: "Search the web",
  task: "Run a subagent",
};

function actionLabel(action: string): string {
  return ACTION_LABELS[action.toLowerCase()] ?? titleCase(action);
}

export function PermissionCard(props: { threadId: string; permission: PermissionRequest }) {
  const [busy, setBusy] = createSignal<"once" | "always" | "reject" | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const respond = async (decision: "once" | "always" | "reject") => {
    if (busy()) return;
    setBusy(decision);
    setError(null);
    try {
      await replyPermission(props.threadId, props.permission, decision);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send response");
    } finally {
      setBusy(null);
    }
  };

  const metadataEntries = () => {
    const metadata = props.permission.metadata;
    if (!metadata || typeof metadata !== "object") return [];
    return Object.entries(metadata as Record<string, unknown>)
      .filter(([, value]) => typeof value === "string" || typeof value === "number" || typeof value === "boolean")
      .slice(0, 6)
      .map(([key, value]) => ({ key, value: String(value) }));
  };

  return (
    <div
      class="animate-slide-up overflow-hidden rounded-2xl border border-amber/25 bg-gradient-to-b from-amber/[0.07] to-app-875 shadow-[0_12px_40px_rgba(0,0,0,0.3)]"
      data-testid="permission-card"
    >
      <div class="flex items-start gap-2.5 px-3.5 pb-2.5 pt-3">
        <span class="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-amber/25 bg-amber/10 text-amber">
          <ShieldAlert size={15} />
        </span>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="text-[13px] font-semibold text-ink">Permission required</h3>
            <span class="rounded-md border border-amber/20 bg-amber/10 px-1.5 py-px text-[10px] font-medium text-amber">
              {actionLabel(props.permission.action)}
            </span>
          </div>
          <Show when={props.permission.message}>
            <p class="mt-1 text-[12px] leading-relaxed text-ink-dim">{props.permission.message}</p>
          </Show>
          <Show when={props.permission.resources.length > 0}>
            <div class="mt-2 flex flex-wrap gap-1.5">
              <For each={props.permission.resources.slice(0, 8)}>
                {(resource) => (
                  <code class="max-w-full break-all rounded-md border border-line bg-app-950/70 px-2 py-1 font-mono text-[11px] leading-snug text-ink-dim">
                    {resource}
                  </code>
                )}
              </For>
              <Show when={props.permission.resources.length > 8}>
                <span class="self-center text-[11px] text-ink-faint">
                  +{props.permission.resources.length - 8} more
                </span>
              </Show>
            </div>
          </Show>
          <Show when={metadataEntries().length > 0}>
            <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px]">
              <For each={metadataEntries()}>
                {(entry) => (
                  <>
                    <dt class="text-ink-ghost">{titleCase(entry.key)}</dt>
                    <dd class="break-all text-ink-faint">{entry.value}</dd>
                  </>
                )}
              </For>
            </dl>
          </Show>
        </div>
      </div>

      <Show when={error()}>
        <div class="mx-3.5 mb-2.5 rounded-lg border border-red/20 bg-red/[0.07] px-2.5 py-2 text-[12px] text-red">
          {error()}
        </div>
      </Show>

      <div class="flex flex-wrap items-center justify-end gap-2 border-t border-line-soft/70 bg-app-950/30 px-3.5 py-2.5">
        <button
          type="button"
          class="inline-flex h-7.5 items-center gap-1.5 rounded-lg border border-line bg-app-800 px-2.5 text-[12px] font-medium text-ink-dim transition hover:border-red/40 hover:bg-red/10 hover:text-red disabled:opacity-50"
          disabled={Boolean(busy())}
          onClick={() => void respond("reject")}
        >
          <Show when={busy() === "reject"} fallback={<X size={13} />}>
            <LoaderCircle size={13} class="animate-spin" />
          </Show>
          Deny
        </button>
        <button
          type="button"
          class="inline-flex h-7.5 items-center gap-1.5 rounded-lg border border-line bg-app-800 px-2.5 text-[12px] font-medium text-ink-dim transition hover:border-line-strong hover:text-ink disabled:opacity-50"
          disabled={Boolean(busy())}
          onClick={() => void respond("always")}
        >
          <Show when={busy() === "always"} fallback={<Check size={13} />}>
            <LoaderCircle size={13} class="animate-spin" />
          </Show>
          Always allow
        </button>
        <button
          type="button"
          class="inline-flex h-7.5 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-[12px] font-medium text-app-950 transition hover:bg-white disabled:opacity-50"
          disabled={Boolean(busy())}
          onClick={() => void respond("once")}
        >
          <Show when={busy() === "once"} fallback={<Check size={13} />}>
            <LoaderCircle size={13} class="animate-spin" />
          </Show>
          Allow once
        </button>
      </div>
    </div>
  );
}
