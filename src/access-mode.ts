import { normalizePaymentText, paymentActionMatch, paymentBlockedMessage, type PaymentMatch } from "./payment-policy.js";

export type AccessModeSettings = {
  mode: "guarded" | "open";
  credentialGuard: boolean;
};

export const DEFAULT: Readonly<AccessModeSettings> = Object.freeze({
  mode: "guarded",
  credentialGuard: true,
});

export function resolveAccessMode(settings?: unknown): AccessModeSettings {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)
      || !("mode" in settings) || settings.mode !== "open") {
    return { ...DEFAULT };
  }
  return { mode: "open", credentialGuard: !("credentialGuard" in settings) || settings.credentialGuard !== false };
}

type Config = { accessMode?: AccessModeSettings };

export function isOpenAccess(config: Config): boolean {
  return resolveAccessMode(config.accessMode).mode === "open";
}

export function credentialGuardActive(config: Config): boolean {
  return resolveAccessMode(config.accessMode).credentialGuard;
}

const PAYMENT_CONTROL = /(?:^| )(card number|credit card|debit card|cvv|cvc|bank account|routing number|payment|pay|checkout|billing|transfer|wire|withdraw|withdrawal|purchase|buy now|place order|order now|so tai khoan|the tin dung|the ghi no)(?: |$)/u;
const CREDENTIAL_CONTROL = /(?:^| )(?:password|passwd|passcode|otp|one time code|verification code|two factor|2 ?fa|seed phrase|private key|mat khau|ma xac thuc|ma xac nhan)(?: |$)/u;

/** Payment, transfer, purchase and card/bank controls. Denied in every mode. */
export function paymentControlMatch(label: string): PaymentMatch | null {
  const action = paymentActionMatch(label);
  if (action) return action;
  const matched = normalizePaymentText(label).match(PAYMENT_CONTROL)?.[1] ?? label.normalize("NFC").match(/số\s*thẻ/iu)?.[0];
  return matched ? { rule_id: "fin.card-or-account-field", matched } : null;
}
export function isPaymentControl(label: string): boolean {
  return paymentControlMatch(label) !== null;
}

/** The error text for a control that openControlDenial refused as "payment". */
export function paymentControlMessage(label: string): string {
  return paymentBlockedMessage(paymentControlMatch(label) ?? { rule_id: "fin.control", matched: "" });
}

export function isCredentialControl(label: string): boolean {
  return CREDENTIAL_CONTROL.test(normalizePaymentText(label));
}

/** The only two control denials that remain in open mode. */
export function openControlDenial(label: string, passwordField: boolean, credentialGuard: boolean): "payment" | "credentials" | null {
  if (isPaymentControl(label)) return "payment";
  if (credentialGuard && (passwordField || isCredentialControl(label))) return "credentials";
  return null;
}

export function assertOpenControl(label: string, passwordField: boolean, credentialGuard: boolean): void {
  const denial = openControlDenial(label, passwordField, credentialGuard);
  if (denial === "payment") throw new Error(paymentControlMessage(label));
  if (denial) throw new Error("CREDENTIAL_BLOCKED: password/OTP controls stay blocked in open mode.");
}

export const OPEN_PROOF_VERSION = "desktop-open-v1";
export type DesktopOpenProof = {
  version: string; windowId: string; selectorId: string; action: string;
  credentialGuard: boolean; useId: string; issuedAt: string; signature: string;
};

/** Canonical signed text shared by the backend signer and the companion verifier. */
export function openProofText(proof: Omit<DesktopOpenProof, "signature">): string {
  return [proof.version, proof.windowId, proof.selectorId, proof.action, proof.credentialGuard ? "1" : "0", proof.useId, proof.issuedAt].join("\n");
}
