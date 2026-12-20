import { createSignal } from "solid-js";

export interface Toast {
  id: number;
  kind: "info" | "success" | "error";
  title: string;
  message?: string;
}

const [toasts, setToasts] = createSignal<Toast[]>([]);
let nextId = 1;

export function dismissToast(id: number): void {
  setToasts((current) => current.filter((toast) => toast.id !== id));
}

export function toast(kind: Toast["kind"], title: string, message?: string): number {
  const id = nextId++;
  setToasts((current) => [...current.slice(-3), { id, kind, title, message }]);
  window.setTimeout(() => dismissToast(id), kind === "error" ? 7000 : 3800);
  return id;
}

export function toastError(error: unknown, title = "Something went wrong"): void {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "Unexpected error";
  toast("error", title, message);
}

export { toasts };
