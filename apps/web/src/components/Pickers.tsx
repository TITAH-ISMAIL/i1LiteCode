import { For, Show, createMemo, createSignal } from "solid-js";
import type { AccessMode, AgentDTO, ModelDTO, ModelRef, ProjectDTO } from "@i1litecode/shared";
import { modelKey } from "@i1litecode/shared";
import {
  Bot,
  Check,
  ChevronDown,
  CodeXml,
  Folder,
  FolderPlus,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  CheckCircle2,
  TriangleAlert,
} from "lucide-solid";
import { api } from "../lib/api";
import { compactNumber, shortPath, titleCase } from "../lib/format";
import {
  catalog,
  catalogLoading,
  modelForRef,
  projects,
  setNewProjectOpen,
  setProjectSettingsId,
} from "../stores/app";
import { toast, toastError } from "../stores/toasts";

type Placement = "top" | "bottom";
type Align = "left" | "right";

interface TriggerProps {
  placement?: Placement;
  align?: Align;
}

function menuPosition(placement: Placement, align: Align, width = "w-[340px]"): string {
  return `absolute z-50 ${width} ${placement === "top" ? "bottom-full mb-2" : "top-full mt-2"} ${
    align === "right" ? "right-0" : "left-0"
  }`;
}

function PickerBackdrop(props: { onClose: () => void }) {
  return <div class="fixed inset-0 z-40" onClick={props.onClose} />;
}

function PopupSurface(props: { class?: string; children: any }) {
  return (
    <div class={`menu-surface animate-scale-in overflow-hidden ${props.class ?? ""}`}>
      {props.children}
    </div>
  );
}

/* ----------------------------- Model picker ----------------------------- */

export function ModelPicker(props: {
  value: ModelRef | null;
  onChange: (model: ModelRef) => void;
  placement?: Placement;
  align?: Align;
  compact?: boolean;
  disabled?: boolean;
  titlePrefix?: string;
  hideVariantBadge?: boolean;
}) {
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");

  const selectedModel = createMemo(() => modelForRef(props.value));
  const selectedKey = createMemo(() => (props.value ? modelKey(props.value) : null));

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    const models = catalog().models;
    if (!q) return models;
    return models.filter(
      (model) =>
        model.name.toLowerCase().includes(q) ||
        model.key.toLowerCase().includes(q) ||
        model.providerName.toLowerCase().includes(q) ||
        model.providerID.toLowerCase().includes(q),
    );
  });

  const select = (model: ModelDTO, variant?: string) => {
    props.onChange({
      id: model.id,
      providerID: model.providerID,
      ...(variant ? { variant } : {}),
    });
    setOpen(false);
  };

  const isFree = (model: ModelDTO) =>
    model.key.includes(":free") || (model.inputCost === 0 && model.outputCost === 0);

  const providerGlyph = () => {
    const id = selectedModel()?.providerID ?? props.value?.providerID ?? "";
    return (Array.from(id)[0] ?? "?").toUpperCase();
  };

  const displayKey = () => {
    const model = selectedModel();
    if (model) return model.key;
    if (props.value) return `${props.value.providerID}/${props.value.id}`;
    return "Select model";
  };

  return (
    <div class="relative min-w-0">
      <button
        type="button"
        disabled={props.disabled}
        class={`relative z-50 flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-lg px-1.5 text-[13px] font-medium transition hover:bg-white/[0.05] disabled:opacity-40 ${
          open() ? "bg-white/[0.05] text-ink" : "text-[#c6c6c6] hover:text-ink"
        }`}
        onClick={() => {
          setQuery("");
          setOpen((v) => !v);
        }}
        title={`Select model${selectedModel() ? ` — ${selectedModel()!.name}` : ""}`}
        data-testid="model-picker"
      >
        <span class="flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-[3px] bg-[#f5f5f5] text-[9px] font-bold leading-none text-black">
          {providerGlyph()}
        </span>
        <span class="min-w-0 max-w-[150px] truncate sm:max-w-[230px]">{displayKey()}</span>
        <Show when={selectedModel() && !selectedModel()!.enabled}>
          <span class="shrink-0 rounded-[5px] border border-[#2b2b2b] bg-[#141414] px-1.5 py-px text-[10.5px] font-normal leading-4 text-[#c6c6c6]">
            Unavailable
          </span>
        </Show>
        <Show when={props.value?.variant && !props.hideVariantBadge}>
          <span class="shrink-0 rounded-[5px] border border-[#2b2b2b] bg-[#121212] px-1.5 py-px text-[10.5px] font-normal leading-4 text-[#f5f5f5]">
            {props.value?.variant}
          </span>
        </Show>
      </button>

      <Show when={open()}>
        <PickerBackdrop onClose={() => setOpen(false)} />
        <div class={menuPosition(props.placement ?? "top", props.align ?? "left", "w-[370px]")}>
          <PopupSurface>
            <div class="flex items-center gap-2 border-b border-line-soft px-3 py-2">
              <Search size={13} class="shrink-0 text-ink-faint" />
              <input
                ref={(el) => queueMicrotask(() => el.focus())}
                class="h-6 w-full bg-transparent text-[12.5px] text-ink outline-none placeholder:text-ink-ghost"
                placeholder="Search models…"
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setOpen(false);
                  if (event.key === "Enter" && filtered()[0]) {
                    event.preventDefault();
                    select(filtered()[0]);
                  }
                  event.stopPropagation();
                }}
              />
              <span class="shrink-0 text-[10.5px] tabular-nums text-ink-ghost">
                {filtered().length}
              </span>
            </div>

            <div class="max-h-[330px] overflow-y-auto p-1.5 scrollbar-thin">
              <Show
                when={filtered().length > 0}
                fallback={
                  <div class="px-3 py-8 text-center text-[12px] text-ink-faint">
                    {catalogLoading()
                      ? "Loading models from OpenCode…"
                      : catalog().models.length === 0
                        ? "No models available. Check the OpenCode connection in Settings."
                        : "No models match your search."}
                  </div>
                }
              >
                <For each={filtered()}>
                  {(model, index) => {
                    const showProvider =
                      index() === 0 || filtered()[index() - 1]?.providerID !== model.providerID;
                    const selected = () => selectedKey() === model.key;
                    return (
                      <>
                        <Show when={showProvider}>
                          <div class="px-2 pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-ghost first:pt-1">
                            {model.providerName}
                          </div>
                        </Show>
                        <button
                          type="button"
                          class={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                            selected() ? "bg-white/[0.07]" : "hover:bg-white/[0.045]"
                          } ${!model.enabled ? "opacity-55" : ""}`}
                          onClick={() => select(model)}
                        >
                          <div class="min-w-0 flex-1">
                            <div class="flex items-center gap-1.5">
                              <span class="truncate text-[12.5px] font-medium text-ink">{model.name}</span>
                              <Show when={isFree(model)}>
                                <span class="rounded border border-green/20 bg-green/10 px-1.5 py-px text-[9.5px] font-semibold uppercase tracking-wide text-green">
                                  free
                                </span>
                              </Show>
                              <Show when={model.reasoning}>
                                <span class="rounded border border-line bg-app-800 px-1.5 py-px text-[9.5px] text-ink-faint">
                                  reasoning
                                </span>
                              </Show>
                            </div>
                            <div class="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-ink-faint">
                              <span class="truncate font-mono">{model.id}</span>
                              <Show when={model.contextLimit}>
                                <span class="shrink-0 text-ink-ghost">· {compactNumber(model.contextLimit)} ctx</span>
                              </Show>
                            </div>
                          </div>
                          <Show when={selected()}>
                            <Check size={14} class="shrink-0 text-ink" />
                          </Show>
                        </button>
                        <Show when={selected() && model.variants.length > 0}>
                          <div class="mx-2 mb-1.5 mt-0.5 flex flex-wrap items-center gap-1 rounded-lg border border-line-soft bg-app-900/60 p-1.5">
                            <span class="mr-1 pl-1 text-[10px] uppercase tracking-wider text-ink-ghost">
                              effort
                            </span>
                            <button
                              type="button"
                              class={`h-6 rounded-md px-2 text-[11px] transition ${
                                !props.value?.variant
                                  ? "bg-white/10 text-ink"
                                  : "text-ink-faint hover:bg-white/5 hover:text-ink"
                              }`}
                              onClick={() => select(model)}
                            >
                              Default
                            </button>
                            <For each={model.variants}>
                              {(variant) => (
                                <button
                                  type="button"
                                  class={`h-6 rounded-md px-2 text-[11px] transition ${
                                    props.value?.variant === variant
                                      ? "bg-white/10 text-ink"
                                      : "text-ink-faint hover:bg-white/5 hover:text-ink"
                                  }`}
                                  onClick={() => select(model, variant)}
                                >
                                  {variant}
                                </button>
                              )}
                            </For>
                          </div>
                        </Show>
                      </>
                    );
                  }}
                </For>
              </Show>
            </div>
          </PopupSurface>
        </div>
      </Show>
    </div>
  );
}

/* ---------------------------- Variant picker ---------------------------- */

const VARIANT_HINTS: Record<string, string> = {
  none: "Disable extra reasoning effort.",
  minimal: "Fastest responses with minimal reasoning.",
  low: "A little reasoning for quick tasks.",
  medium: "Balanced speed and reasoning.",
  high: "Deeper reasoning for harder problems.",
  xhigh: "Extended reasoning effort.",
  max: "Maximum reasoning effort.",
  thinking: "Enable the model's thinking mode.",
};

export function VariantPicker(props: {
  value: ModelRef | null;
  onChange: (model: ModelRef) => void;
  placement?: Placement;
  align?: Align;
  disabled?: boolean;
}) {
  const [open, setOpen] = createSignal(false);
  const model = createMemo(() => modelForRef(props.value));
  const variants = createMemo(() => model()?.variants ?? []);
  const current = () => props.value?.variant ?? "";

  const choose = (variant?: string) => {
    const selected = model();
    if (!selected) return;
    props.onChange({
      id: selected.id,
      providerID: selected.providerID,
      ...(variant ? { variant } : {}),
    });
    setOpen(false);
  };

  return (
    <Show when={model() && variants().length > 0}>
      <div class="relative">
        <button
          type="button"
          disabled={props.disabled}
          class={`relative z-50 flex h-[20px] items-center gap-1 rounded-[5px] border px-1.5 text-[11px] font-normal leading-none transition disabled:opacity-40 ${
            current()
              ? "border-[#2d2d2d] bg-[#121212] text-[#f5f5f5] hover:border-[#3b3b3b] hover:bg-[#161616]"
              : "border-transparent text-[#a5a5a5] hover:bg-white/[0.05] hover:text-ink"
          } ${open() ? "border-[#3b3b3b] bg-[#161616] !text-ink" : ""}`}
          onClick={() => setOpen((value) => !value)}
          title={
            current()
              ? `Reasoning variant: ${current()} — ${model()?.name ?? ""}`
              : `Reasoning variant: default — ${model()?.name ?? ""}`
          }
          data-testid="variant-picker"
          aria-haspopup="listbox"
          aria-expanded={open()}
        >
          <Show when={!current()}>
            <SlidersHorizontal size={10.5} class="shrink-0" />
          </Show>
          <span class="max-w-[90px] truncate">{current() || "Default"}</span>
        </button>

        <Show when={open()}>
          <PickerBackdrop onClose={() => setOpen(false)} />
          <div class={menuPosition(props.placement ?? "top", props.align ?? "right", "w-[280px]")}>
            <PopupSurface>
              <div class="border-b border-line-soft px-3 py-2">
                <div class="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
                  Reasoning variant
                </div>
                <div class="mt-0.5 truncate text-[11px] text-ink-faint" title={model()?.name}>
                  {model()?.name}
                </div>
              </div>
              <div class="max-h-[280px] overflow-y-auto p-1.5 scrollbar-thin" role="listbox">
                <button
                  type="button"
                  role="option"
                  aria-selected={!current()}
                  class={`flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition ${
                    !current() ? "bg-white/[0.07]" : "hover:bg-white/[0.045]"
                  }`}
                  onClick={() => choose()}
                >
                  <span class="min-w-0 flex-1">
                    <span class="block text-[12.5px] font-medium text-ink">Default</span>
                    <span class="mt-0.5 block text-[11px] leading-relaxed text-ink-faint">
                      Use the model's default reasoning effort.
                    </span>
                  </span>
                  <Show when={!current()}>
                    <Check size={14} class="mt-0.5 shrink-0 text-ink" />
                  </Show>
                </button>
                <For each={variants()}>
                  {(variant) => (
                    <button
                      type="button"
                      role="option"
                      aria-selected={current() === variant}
                      class={`flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition ${
                        current() === variant ? "bg-white/[0.07]" : "hover:bg-white/[0.045]"
                      }`}
                      onClick={() => choose(variant)}
                    >
                      <span class="min-w-0 flex-1">
                        <span class="block text-[12.5px] font-medium text-ink">{titleCase(variant)}</span>
                        <span class="mt-0.5 block text-[11px] leading-relaxed text-ink-faint">
                          {VARIANT_HINTS[variant.toLowerCase()] ?? `Use the model's “${variant}” configuration.`}
                        </span>
                      </span>
                      <Show when={current() === variant}>
                        <Check size={14} class="mt-0.5 shrink-0 text-ink" />
                      </Show>
                    </button>
                  )}
                </For>
              </div>
            </PopupSurface>
          </div>
        </Show>
      </div>
    </Show>
  );
}

/* ----------------------------- Agent picker ----------------------------- */

function agentIcon(agent: AgentDTO) {
  if (agent.id === "plan") return <Sparkles size={13} />;
  return <Bot size={13.5} />;
}

export function AgentPicker(props: {
  value: string;
  onChange: (agent: string) => void;
  placement?: Placement;
  align?: Align;
  disabled?: boolean;
}) {
  const [open, setOpen] = createSignal(false);
  const agents = createMemo(() => {
    const list = catalog().agents.filter((agent) => !agent.hidden);
    const priority = ["build", "plan", "general", "explore"];
    return [...list].sort((a, b) => {
      const ai = priority.indexOf(a.id);
      const bi = priority.indexOf(b.id);
      if (ai !== -1 || bi !== -1) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      return a.name.localeCompare(b.name);
    });
  });

  return (
    <div class="relative">
      <button
        type="button"
        disabled={props.disabled}
        class={`relative z-50 flex h-7 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium transition hover:bg-white/[0.05] disabled:opacity-40 ${
          open() ? "bg-white/[0.05] text-ink" : "text-[#c6c6c6] hover:text-ink"
        }`}
        onClick={() => setOpen((v) => !v)}
        title="Select agent"
      >
        <Bot size={14} class="shrink-0 text-[#a5a5a5]" />
        <span class="max-w-[110px] truncate">{titleCase(props.value || "build")}</span>
      </button>

      <Show when={open()}>
        <PickerBackdrop onClose={() => setOpen(false)} />
        <div class={menuPosition(props.placement ?? "top", props.align ?? "left", "w-[270px]")}>
          <PopupSurface>
            <div class="px-3 pb-1.5 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
              Agents
            </div>
            <div class="max-h-[280px] overflow-y-auto p-1.5 pt-0.5 scrollbar-thin">
              <For each={agents()}>
                {(agent) => (
                  <button
                    type="button"
                    class={`flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition ${
                      props.value === agent.id ? "bg-white/[0.07]" : "hover:bg-white/[0.045]"
                    }`}
                    onClick={() => {
                      props.onChange(agent.id);
                      setOpen(false);
                    }}
                  >
                    <span class="mt-0.5 text-ink-faint">{agentIcon(agent)}</span>
                    <span class="min-w-0 flex-1">
                      <span class="flex items-center gap-1.5">
                        <span class="text-[12.5px] font-medium text-ink">{agent.name}</span>
                        <Show when={agent.mode === "primary" || agent.id === "plan"}>
                          <span class="rounded border border-line bg-app-800 px-1 py-px text-[9px] uppercase tracking-wide text-ink-faint">
                            {agent.mode === "primary" ? "primary" : "agent"}
                          </span>
                        </Show>
                      </span>
                      <Show when={agent.description}>
                        <span class="mt-0.5 line-clamp-2 block text-[11px] leading-relaxed text-ink-faint">
                          {agent.description}
                        </span>
                      </Show>
                    </span>
                    <Show when={props.value === agent.id}>
                      <Check size={14} class="mt-0.5 shrink-0 text-ink" />
                    </Show>
                  </button>
                )}
              </For>
              <Show when={agents().length === 0}>
                <div class="px-3 py-4 text-[12px] text-ink-faint">Using OpenCode's default agent.</div>
              </Show>
            </div>
          </PopupSurface>
        </div>
      </Show>
    </div>
  );
}

/* ----------------------------- Access picker ---------------------------- */

export function AccessPicker(props: {
  value: AccessMode;
  onChange: (mode: AccessMode) => void;
  placement?: Placement;
  align?: Align;
  disabled?: boolean;
}) {
  const [open, setOpen] = createSignal(false);

  const options: Array<{ value: AccessMode; title: string; description: string; icon: any }> = [
    {
      value: "full",
      title: "Full access",
      description: "Run tools and edit files without extra prompts (OpenCode rules still apply).",
      icon: <ShieldCheck size={15} class="text-green" />,
    },
    {
      value: "ask",
      title: "Ask first",
      description: "Prefer explicit approval before risky actions.",
      icon: <ShieldAlert size={15} class="text-amber" />,
    },
  ];

  return (
    <div class="relative">
      <button
        type="button"
        disabled={props.disabled}
        class={`relative z-50 flex h-6 items-center gap-1.5 rounded-lg px-1.5 text-[12.5px] font-medium transition hover:text-ink disabled:opacity-40 ${
          props.value === "ask" ? "text-amber/90" : "text-[#a5a5a5]"
        } ${open() ? "text-ink" : ""}`}
        onClick={() => setOpen((v) => !v)}
        title="Access mode"
      >
        <Show
          when={props.value === "ask"}
          fallback={<ShieldCheck size={13.5} class="shrink-0" />}
        >
          <ShieldAlert size={13.5} class="shrink-0" />
        </Show>
        <span>{props.value === "ask" ? "Ask first" : "Full access"}</span>
      </button>

      <Show when={open()}>
        <PickerBackdrop onClose={() => setOpen(false)} />
        <div class={menuPosition(props.placement ?? "top", props.align ?? "right", "w-[290px]")}>
          <PopupSurface>
            <div class="px-3 pb-1.5 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
              Access mode
            </div>
            <div class="p-1.5 pt-0.5">
              <For each={options}>
                {(option) => (
                  <button
                    type="button"
                    class={`flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition ${
                      props.value === option.value ? "bg-white/[0.07]" : "hover:bg-white/[0.045]"
                    }`}
                    onClick={() => {
                      props.onChange(option.value);
                      setOpen(false);
                    }}
                  >
                    <span class="mt-0.5">{option.icon}</span>
                    <span class="min-w-0 flex-1">
                      <span class="block text-[12.5px] font-medium text-ink">{option.title}</span>
                      <span class="mt-0.5 block text-[11px] leading-relaxed text-ink-faint">
                        {option.description}
                      </span>
                    </span>
                    <Show when={props.value === option.value}>
                      <Check size={14} class="mt-0.5 shrink-0 text-ink" />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </PopupSurface>
        </div>
      </Show>
    </div>
  );
}

/* ----------------------------- Project picker --------------------------- */

export function ProjectPicker(props: {
  value: ProjectDTO | null;
  onSelect: (project: ProjectDTO | null) => void;
  placement?: Placement;
  align?: Align;
  compact?: boolean;
  disabled?: boolean;
  includeNone?: boolean;
}) {
  const [open, setOpen] = createSignal(false);

  const openEditor = async (project: ProjectDTO) => {
    try {
      const result = await api.openEditor(project.id);
      toast("info", `Opening ${project.name}`, `Launching ${result.editor}…`);
    } catch (error) {
      toastError(error, "Could not open editor");
    }
  };

  const manage = (project: ProjectDTO) => {
    setOpen(false);
    setProjectSettingsId(project.id);
  };

  return (
    <div class="relative min-w-0">
      <button
        type="button"
        disabled={props.disabled}
        class={`relative z-50 flex h-7 min-w-0 items-center gap-1.5 rounded-lg text-[12px] font-medium text-ink-dim transition hover:bg-white/5 hover:text-ink disabled:opacity-40 ${
          props.compact ? "px-2" : "max-w-[210px] px-2"
        } ${open() ? "bg-white/5 text-ink" : ""}`}
        onClick={() => setOpen((v) => !v)}
        title={props.value ? `${props.value.name} — ${props.value.path}` : "Select project"}
        data-testid="project-picker"
      >
        <span
          class="h-2 w-2 shrink-0 rounded-[2px]"
          style={{ "background-color": props.value?.color ?? "#52525b" }}
        />
        <Show when={!props.compact}>
          <span class="truncate">{props.value?.name ?? "No project"}</span>
        </Show>
        <ChevronDown size={12} class="shrink-0 text-ink-faint" />
      </button>

      <Show when={open()}>
        <PickerBackdrop onClose={() => setOpen(false)} />
        <div class={menuPosition(props.placement ?? "top", props.align ?? "left", "w-[320px]")}>
          <PopupSurface>
            <div class="flex items-center justify-between gap-2 border-b border-line-soft px-3 py-2">
              <span class="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
                Projects
              </span>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-ink-dim transition hover:bg-white/5 hover:text-ink"
                onClick={() => {
                  setOpen(false);
                  setNewProjectOpen(true);
                }}
              >
                <Plus size={12} />
                Add project
              </button>
            </div>
            <div class="max-h-[320px] overflow-y-auto p-1.5 scrollbar-thin">
              <Show when={props.includeNone !== false}>
                <button
                  type="button"
                  class={`flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition ${
                    props.value === null ? "bg-white/[0.07]" : "hover:bg-white/[0.045]"
                  }`}
                  onClick={() => {
                    props.onSelect(null);
                    setOpen(false);
                  }}
                >
                  <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line bg-app-800 text-ink-faint">
                    <Folder size={13} />
                  </span>
                  <span class="min-w-0 flex-1">
                    <span class="block text-[12.5px] font-medium text-ink">No project</span>
                    <span class="block truncate text-[10.5px] text-ink-faint">
                      Run in a scratch directory
                    </span>
                  </span>
                  <Show when={props.value === null}>
                    <Check size={14} class="shrink-0 text-ink" />
                  </Show>
                </button>
              </Show>

              <For each={projects()}>
                {(project) => (
                  <div
                    class={`group flex items-center gap-1 rounded-lg pr-1 transition ${
                      props.value?.id === project.id ? "bg-white/[0.07]" : "hover:bg-white/[0.045]"
                    }`}
                  >
                    <button
                      type="button"
                      class="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-2 text-left"
                      onClick={() => {
                        props.onSelect(project);
                        setOpen(false);
                      }}
                    >
                      <span
                        class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/5"
                        style={{
                          "background-color": `${project.color ?? "#60a5fa"}1f`,
                          color: project.color ?? "#60a5fa",
                        }}
                      >
                        <Folder size={13} />
                      </span>
                      <span class="min-w-0 flex-1">
                        <span class="flex items-center gap-1.5">
                          <span class="truncate text-[12.5px] font-medium text-ink">{project.name}</span>
                          <Show when={project.threadCount > 0}>
                            <span class="shrink-0 rounded-full bg-white/[0.06] px-1.5 py-px text-[9.5px] tabular-nums text-ink-faint">
                              {project.threadCount}
                            </span>
                          </Show>
                        </span>
                        <span class="block truncate text-[10.5px] text-ink-faint">
                          {shortPath(project.path)}
                        </span>
                      </span>
                    </button>
                    <div class="flex shrink-0 items-center opacity-0 transition group-hover:opacity-100">
                      <button
                        type="button"
                        class="icon-btn !h-6 !w-6"
                        title="Open in editor"
                        onClick={(event) => {
                          event.stopPropagation();
                          void openEditor(project);
                        }}
                      >
                        <CodeXml size={12.5} />
                      </button>
                      <button
                        type="button"
                        class="icon-btn !h-6 !w-6"
                        title="Project settings & scripts"
                        onClick={(event) => {
                          event.stopPropagation();
                          manage(project);
                        }}
                      >
                        <Settings2 size={12.5} />
                      </button>
                    </div>
                    <Show when={props.value?.id === project.id}>
                      <Check size={14} class="mr-1.5 shrink-0 text-ink" />
                    </Show>
                  </div>
                )}
              </For>

              <Show when={projects().length === 0}>
                <div class="px-2 py-5 text-center text-[12px] leading-relaxed text-ink-faint">
                  No projects yet.
                  <br />
                  Add a folder to give threads file access and context.
                </div>
              </Show>
            </div>
            <div class="flex items-center gap-1.5 border-t border-line-soft px-3 py-2 text-[10.5px] text-ink-ghost">
              <FolderPlus size={12} />
              Threads without a project run in a scratch folder.
            </div>
          </PopupSurface>
        </div>
      </Show>
    </div>
  );
}

/* ----------------------- utility badges used elsewhere ------------------ */

export function ErrorInline(props: { children: any }) {
  return (
    <span class="inline-flex items-center gap-1 text-red">
      <TriangleAlert size={12} />
      {props.children}
    </span>
  );
}

export function SuccessInline(props: { children: any }) {
  return (
    <span class="inline-flex items-center gap-1 text-green">
      <CheckCircle2 size={12} />
      {props.children}
    </span>
  );
}
