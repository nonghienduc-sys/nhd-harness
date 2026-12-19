import { normalizePaymentText, stripGatewayNames, paymentActionMatch, paymentBlockedMessage, type PaymentMatch } from "./payment-policy.js";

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
  const action = paymentActionMatch(label, "control");
  if (action) return action;
  const matched = stripGatewayNames(normalizePaymentText(label)).match(PAYMENT_CONTROL)?.[1] ?? label.normalize("NFC").match(/số\s*thẻ/iu)?.[0];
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

/** What the page inspector reports for one control. */
export type ControlMeta = { tag?: string; role?: string; type?: string; name?: string; text?: string; href?: string; contentEditable?: boolean };
const PRESS_TAG = /^(?:button|a|summary)$/i;
const PRESS_ROLE = /^(?:button|link|menuitem|menuitemradio|menuitemcheckbox|tab|option|switch|checkbox|radio)$/i;
const PRESS_TYPE = /^(?:submit|button|image|reset|checkbox|radio)$/i;
const FIELD_TAG = /^(?:input|textarea|select)$/i;
const FIELD_ROLE = /^(?:textbox|searchbox|combobox|spinbutton)$/i;
const PLAIN_ROLE = /^(?:|generic|none|presentation)$/i;
const PLAIN_TAG = /^(?:|div|span|li|td|label)$/i;
const NAME_MAX = 120, TEXT_MAX = 60;
const CARD_FIELD = /(?:^| )(card number|credit card|debit card|cvv|cvc|cvv2|card security code|expiry date|expiration date|bank account|routing number|iban|so the|so tai khoan|the tin dung|the ghi no)(?: |$)/u;

/** press: a button or link. field: where text is typed. content: text, images and groups of a page or a design. */
export function controlKind(meta: ControlMeta): "press" | "field" | "content" {
  const tag = meta.tag ?? "", role = meta.role ?? "", type = meta.type ?? "";
  if (/^input$/i.test(tag) && PRESS_TYPE.test(type)) return "press";
  if (meta.contentEditable === true || FIELD_TAG.test(tag) || FIELD_ROLE.test(role)) return "field";
  if (PRESS_TAG.test(tag) || PRESS_ROLE.test(role) || PRESS_TYPE.test(type)) return "press";
  if (PLAIN_ROLE.test(role) && PLAIN_TAG.test(tag)) return "press";
  return "content";
}

/** The words that name a control. What a field holds and the text of a design are content, not a name. */
export function controlLabel(meta: ControlMeta): string {
  const name = (meta.name ?? "").trim(), text = (meta.text ?? "").trim();
  const kind = controlKind(meta);
  if (kind === "press") return [name.length <= NAME_MAX ? name : "", text.length <= TEXT_MAX && text !== name ? text : ""].join(" ").trim();
  if (kind === "field") return name.length <= NAME_MAX ? name : "";
  return "";
}

/** v0.39.4: payment is blocked by what a control does, not by the words on the page:
 *  a link to a gateway or a payment page, a button that pays, orders or transfers,
 *  a field for a card, an account or an amount to send. Text in a field or a design blocks nothing. */
export function paymentControlMetaMatch(meta: ControlMeta): PaymentMatch | null {
  if (meta.href) { const link = paymentActionMatch(meta.href); if (link) return link; }
  const kind = controlKind(meta), label = controlLabel(meta);
  if (!label) return null;
  if (kind === "press") return paymentControlMatch(label);
  if (kind === "field") {
    const transfer = paymentActionMatch(label, "field");
    if (transfer) return transfer;
    const card = normalizePaymentText(label).match(CARD_FIELD)?.[1];
    return card ? { rule_id: "fin.card-or-account-field", matched: card } : null;
  }
  return null;
}

export function openControlMetaDenial(meta: ControlMeta, credentialGuard: boolean): "payment" | "credentials" | null {
  if (paymentControlMetaMatch(meta)) return "payment";
  const label = controlLabel(meta);
  if (credentialGuard && (meta.type === "password" || (label !== "" && isCredentialControl(label)))) return "credentials";
  return null;
}

export function assertOpenControlMeta(meta: ControlMeta, credentialGuard: boolean): void {
  const pay = paymentControlMetaMatch(meta);
  if (pay) throw new Error(paymentBlockedMessage(pay));
  if (openControlMetaDenial(meta, credentialGuard)) throw new Error("CREDENTIAL_BLOCKED: password/OTP controls stay blocked in open mode.");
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
