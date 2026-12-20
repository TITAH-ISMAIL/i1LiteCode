import { For, Show, createMemo, createSignal } from "solid-js";
import type { FormField, FormInfo } from "@i1litecode/shared";
import { Check, ExternalLink, LoaderCircle, MessageSquareText, X } from "lucide-solid";
import { cancelForm, replyForm } from "../stores/chat";

function keyFor(field: FormField, index: number): string {
  return String(field.key ?? field.name ?? `field_${index}`);
}

function labelFor(field: FormField, index: number): string {
  return String(field.title ?? field.label ?? field.key ?? field.name ?? `Field ${index + 1}`);
}

function optionsFor(field: FormField): Array<{ value: string; label: string; description?: string }> {
  const options = Array.isArray(field.options) ? field.options : [];
  return options.map((option) => {
    if (typeof option === "string") return { value: option, label: option };
    const value = option.value ?? option.label ?? "";
    return { value: String(value), label: String(option.label ?? option.value ?? ""), description: option.description };
  });
}

function initialValues(form: FormInfo): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  form.fields.forEach((field, index) => {
    const key = keyFor(field, index);
    if (field.default !== undefined) {
      out[key] = field.default;
    } else if (field.type === "boolean") {
      out[key] = false;
    } else if (field.type === "multiselect") {
      out[key] = [];
    } else {
      out[key] = "";
    }
  });
  return out;
}

function isFieldVisible(field: FormField, values: Record<string, unknown>): boolean {
  if (field.hidden) return false;
  const rules = field.when;
  if (!Array.isArray(rules) || rules.length === 0) return true;
  return rules.every((rule) => {
    if (!rule || typeof rule !== "object") return true;
    const condition = rule as { key?: string; op?: string; value?: unknown };
    if (!condition.key) return true;
    const actual = values[condition.key];
    if (condition.op === "neq") return actual !== condition.value;
    return actual === condition.value;
  });
}

const inputClass =
  "h-8.5 w-full rounded-lg border border-line bg-app-950/60 px-2.5 text-[12.5px] text-ink outline-none transition placeholder:text-ink-ghost focus:border-line-strong disabled:opacity-50";

export function FormCard(props: { threadId: string; form: FormInfo }) {
  const [values, setValues] = createSignal<Record<string, unknown>>(initialValues(props.form));
  const [busy, setBusy] = createSignal<"submit" | "cancel" | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const visibleFields = createMemo(() =>
    props.form.fields
      .map((field, index) => ({ field, index, key: keyFor(field, index) }))
      .filter(({ field }) => isFieldVisible(field, values())),
  );

  const setValue = (key: string, value: unknown) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setError(null);
  };

  const validate = (): string | null => {
    const current = values();
    for (const { field, index, key } of visibleFields()) {
      if (!field.required) continue;
      const value = current[key];
      if (field.type === "boolean") continue;
      if (field.type === "multiselect") {
        if (!Array.isArray(value) || value.length === 0) return `“${labelFor(field, index)}” is required.`;
        continue;
      }
      if (value === undefined || value === null || value === "") {
        return `“${labelFor(field, index)}” is required.`;
      }
    }
    return null;
  };

  const submit = async () => {
    if (busy()) return;
    const invalid = validate();
    if (invalid) {
      setError(invalid);
      return;
    }
    const current = values();
    const answer: Record<string, unknown> = {};
    for (const { field, key } of visibleFields()) {
      if (field.type === "external") continue;
      const value = current[key];
      if (field.type === "number" || field.type === "integer") {
        if (typeof value === "number" && Number.isFinite(value)) answer[key] = value;
        else if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) answer[key] = Number(value);
        continue;
      }
      if (field.type === "boolean") {
        answer[key] = Boolean(value);
        continue;
      }
      if (field.type === "multiselect") {
        answer[key] = Array.isArray(value) ? value.map(String) : [];
        continue;
      }
      if (typeof value === "string") {
        if (value !== "" || field.required) answer[key] = value;
        continue;
      }
      if (value !== undefined) answer[key] = value;
    }
    setBusy("submit");
    setError(null);
    try {
      await replyForm(props.threadId, props.form, answer);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit form");
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    if (busy()) return;
    setBusy("cancel");
    try {
      await cancelForm(props.threadId, props.form);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel form");
    } finally {
      setBusy(null);
    }
  };

  return (
    <form
      class="animate-slide-up overflow-hidden rounded-2xl border border-blue/25 bg-gradient-to-b from-blue/[0.06] to-app-875 shadow-[0_12px_40px_rgba(0,0,0,0.3)]"
      data-testid="form-card"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div class="flex items-start gap-2.5 border-b border-line-soft/70 px-3.5 py-3">
        <span class="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-blue/25 bg-blue/10 text-blue">
          <MessageSquareText size={15} />
        </span>
        <div class="min-w-0 flex-1">
          <h3 class="text-[13px] font-semibold text-ink">{props.form.title || "Input requested"}</h3>
          <p class="mt-0.5 text-[11.5px] text-ink-faint">
            OpenCode needs a little more information to continue.
          </p>
        </div>
      </div>

      <div class="space-y-3.5 px-3.5 py-3.5">
        <For each={visibleFields()}>
          {({ field, index, key }) => {
            const label = () => labelFor(field, index);
            const description = () => (typeof field.description === "string" ? field.description : "");
            const options = () => optionsFor(field);
            const value = () => values()[key];

            return (
              <div>
                <Show when={field.type !== "boolean"}>
                  <label class="mb-1.5 flex items-baseline gap-1.5 text-[12px] font-medium text-ink-dim" for={`form-${props.form.id}-${key}`}>
                    {label()}
                    <Show when={field.required}>
                      <span class="text-amber">*</span>
                    </Show>
                  </label>
                </Show>
                <Show when={description()}>
                  <p class="mb-1.5 whitespace-pre-wrap text-[11.5px] leading-relaxed text-ink-faint">{description()}</p>
                </Show>

                {/* string with options */}
                <Show when={field.type === "string" && options().length > 0}>
                  <select
                    id={`form-${props.form.id}-${key}`}
                    class={`${inputClass} appearance-none`}
                    value={typeof value() === "string" ? (value() as string) : ""}
                    onChange={(event) => setValue(key, event.currentTarget.value)}
                  >
                    <option value="">Select…</option>
                    <For each={options()}>
                      {(option) => <option value={option.value}>{option.label}</option>}
                    </For>
                  </select>
                </Show>

                {/* plain string */}
                <Show when={field.type === "string" && options().length === 0}>
                  <input
                    id={`form-${props.form.id}-${key}`}
                    class={inputClass}
                    type={
                      field.format === "email"
                        ? "email"
                        : field.format === "uri"
                          ? "url"
                          : field.format === "date"
                            ? "date"
                            : field.format === "date-time"
                              ? "datetime-local"
                              : "text"
                    }
                    placeholder={typeof field.placeholder === "string" ? field.placeholder : ""}
                    value={typeof value() === "string" ? (value() as string) : ""}
                    onInput={(event) => setValue(key, event.currentTarget.value)}
                  />
                </Show>

                {/* number / integer */}
                <Show when={field.type === "number" || field.type === "integer"}>
                  <input
                    id={`form-${props.form.id}-${key}`}
                    class={inputClass}
                    type="number"
                    step={field.type === "integer" ? "1" : "any"}
                    min={typeof field.minimum === "number" ? field.minimum : undefined}
                    max={typeof field.maximum === "number" ? field.maximum : undefined}
                    value={typeof value() === "number" || typeof value() === "string" ? String(value() ?? "") : ""}
                    onInput={(event) => {
                      const raw = event.currentTarget.value;
                      if (raw === "") {
                        setValue(key, "");
                        return;
                      }
                      const parsed = Number(raw);
                      setValue(key, Number.isFinite(parsed) ? parsed : raw);
                    }}
                  />
                </Show>

                {/* boolean */}
                <Show when={field.type === "boolean"}>
                  <button
                    type="button"
                    id={`form-${props.form.id}-${key}`}
                    class="flex w-full items-center justify-between gap-3 rounded-lg border border-line bg-app-950/40 px-3 py-2.5 text-left transition hover:border-line-strong"
                    role="switch"
                    aria-checked={Boolean(value())}
                    onClick={() => setValue(key, !Boolean(value()))}
                  >
                    <span class="min-w-0">
                      <span class="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                        {label()}
                        <Show when={field.required}>
                          <span class="text-amber">*</span>
                        </Show>
                      </span>
                      <Show when={description()}>
                        <span class="mt-0.5 block text-[11.5px] leading-relaxed text-ink-faint">{description()}</span>
                      </Show>
                    </span>
                    <span
                      class={`relative h-5 w-9 shrink-0 rounded-full border transition ${
                        Boolean(value()) ? "border-accent/50 bg-accent/80" : "border-line bg-app-700"
                      }`}
                    >
                      <span
                        class={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow transition-all ${
                          Boolean(value()) ? "left-[18px]" : "left-0.5"
                        }`}
                      />
                    </span>
                  </button>
                </Show>

                {/* multiselect */}
                <Show when={field.type === "multiselect"}>
                  <div class="space-y-1 rounded-lg border border-line bg-app-950/40 p-1.5">
                    <For each={options()}>
                      {(option) => {
                        const selected = () => {
                          const current = value();
                          return Array.isArray(current) && current.map(String).includes(option.value);
                        };
                        return (
                          <label class="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 transition hover:bg-white/[0.04]">
                            <input
                              type="checkbox"
                              class="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
                              checked={selected()}
                              onChange={(event) => {
                                const current = Array.isArray(value()) ? (value() as string[]).map(String) : [];
                                if (event.currentTarget.checked) {
                                  setValue(key, [...new Set([...current, option.value])]);
                                } else {
                                  setValue(key, current.filter((item) => item !== option.value));
                                }
                              }}
                            />
                            <span class="min-w-0">
                              <span class="block text-[12.5px] text-ink-dim">{option.label}</span>
                              <Show when={option.description}>
                                <span class="mt-0.5 block text-[11px] leading-relaxed text-ink-faint">
                                  {option.description}
                                </span>
                              </Show>
                            </span>
                          </label>
                        );
                      }}
                    </For>
                  </div>
                </Show>

                {/* external */}
                <Show when={field.type === "external"}>
                  <a
                    href={typeof field.url === "string" ? field.url : "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center gap-1.5 rounded-lg border border-line bg-app-800 px-2.5 py-1.5 text-[12px] font-medium text-ink-dim transition hover:border-line-strong hover:text-ink"
                  >
                    Open external form
                    <ExternalLink size={12} />
                  </a>
                </Show>

                {/* fallback for unknown types */}
                <Show when={!["string", "number", "integer", "boolean", "multiselect", "external"].includes(String(field.type ?? "string"))}>
                  <input
                    id={`form-${props.form.id}-${key}`}
                    class={inputClass}
                    type="text"
                    placeholder={typeof field.placeholder === "string" ? field.placeholder : ""}
                    value={typeof value() === "string" ? (value() as string) : ""}
                    onInput={(event) => setValue(key, event.currentTarget.value)}
                  />
                </Show>
              </div>
            );
          }}
        </For>
      </div>

      <Show when={error()}>
        <div class="mx-3.5 mb-2.5 rounded-lg border border-red/20 bg-red/[0.07] px-2.5 py-2 text-[12px] text-red">
          {error()}
        </div>
      </Show>

      <div class="flex items-center justify-end gap-2 border-t border-line-soft/70 bg-app-950/30 px-3.5 py-2.5">
        <button
          type="button"
          class="inline-flex h-7.5 items-center gap-1.5 rounded-lg border border-line bg-app-800 px-2.5 text-[12px] font-medium text-ink-dim transition hover:border-line-strong hover:text-ink disabled:opacity-50"
          disabled={Boolean(busy())}
          onClick={() => void cancel()}
        >
          <Show when={busy() === "cancel"} fallback={<X size={13} />}>
            <LoaderCircle size={13} class="animate-spin" />
          </Show>
          Cancel
        </button>
        <button
          type="submit"
          class="inline-flex h-7.5 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-[12px] font-medium text-app-950 transition hover:bg-white disabled:opacity-50"
          disabled={Boolean(busy())}
          data-testid="form-submit"
        >
          <Show when={busy() === "submit"} fallback={<Check size={13} />}>
            <LoaderCircle size={13} class="animate-spin" />
          </Show>
          Submit
        </button>
      </div>
    </form>
  );
}
