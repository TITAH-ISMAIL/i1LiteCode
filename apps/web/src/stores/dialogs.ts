import { createSignal } from "solid-js";

export interface ConfirmRequest {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

export const [confirmRequest, setConfirmRequest] = createSignal<ConfirmRequest | null>(null);

export function requestConfirm(request: ConfirmRequest): void {
  setConfirmRequest(request);
}

export function closeConfirm(): void {
  setConfirmRequest(null);
}
