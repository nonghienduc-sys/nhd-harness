/** Additive, non-overridable action policy. Do not pass document/prompt bodies here. */
export const PAYMENT_BLOCKED = "PAYMENT_BLOCKED";
export function normalizePaymentText(value: string): string {
  return value.normalize("NFKC")
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
// Words that name a payment, and payment gateways. They are matched everywhere.
const actionTerms = [
  "payment", "payments", "pay now", "pay", "checkout", "purchase", "buy now", "place order",
  "order now", "transfer money", "transfer funds", "wire transfer", "top up", "topup",
  "withdraw money", "withdrawal", "billing", "thanh toan", "chuyen khoan", "chuyen tien",
  "nap tien", "mua hang", "dat hang", "giao dich tai chinh"
];
const gatewayTerms = [
  "stripe", "vnpay", "vn pay", "momo", "mo mo", "zalopay", "zalo pay", "paypal", "pay pal",
  "revolut", "venmo", "cash app", "alipay", "ali pay", "wechat pay", "we chat pay", "apple pay", "google pay",
  "shopeepay", "shopee pay", "viettelpay", "viettel pay"
];
// A bank is an organisation, not an action. Its name in a path, in code, in the text of a
// file or on a page blocks nothing. It blocks when the command calls the bank over the
// network, runs the bank's app, or opens its online banking.
const bankTerms = [
  "vietcombank", "vietcom bank", "vietinbank", "vietin bank", "techcombank", "techcom bank",
  "agribank", "agri bank", "bidv", "mbbank", "mb bank", "vpbank", "vp bank", "tpbank", "tp bank",
  "sacombank", "hdbank", "seabank", "eximbank", "lpbank"
];
const onlineBankingTerms = ["internet banking", "mobile banking", "online banking"];
// Only on a control: the last button of a transfer and the fields that say who gets how much.
const confirmTerms = ["xac nhan giao dich", "xac nhan chuyen", "confirm transaction", "confirm transfer"];
const transferFieldTerms = [
  "so tien(?: \\w+){0,2} chuyen", "so tien giao dich", "so tai khoan(?: \\w+){0,2} nhan", "tai khoan(?: \\w+)? thu huong",
  "transfer amount", "beneficiary account", "recipient account"
];
const words = (list: string[]) => new RegExp("(?:^| )(" + list.join("|") + ")(?= |$)", "u");
const actionPattern = words(actionTerms), gatewayPattern = words(gatewayTerms);
const gatewayStrip = new RegExp("(?:^| )(?:" + gatewayTerms.join("|") + ")(?= |$)", "gu");
/** Normalized text without gateway names, so "WeChat Pay" is not read as a "pay" button. */
export function stripGatewayNames(normalized: string): string { return normalized.replace(gatewayStrip, " ").replace(/ {2,}/g, " ").trim(); }
const bankPattern = words([...bankTerms, ...onlineBankingTerms]);
const confirmPattern = words(confirmTerms), transferFieldPattern = words(transferFieldTerms);

export type PaymentMatch = { rule_id: string; matched: string };
/** action: an address, a tool name, an action. command: a terminal command or code.
 *  control: the name of a button or link. field: the name of a field text is typed into. */
export type PaymentContext = "action" | "command" | "control" | "field";
/** The same first words as always: callers and scripts look for them. */
export function paymentBlockedMessage(match: PaymentMatch): string {
  return `${PAYMENT_BLOCKED}: payment action is platform-hard-denied. rule_id=${match.rule_id} matched="${match.matched}"`;
}
// Only literal data arguments may be omitted from command matching.
// Keep command heads, shell separators, flags, executables, scripts and URLs.
const dataExtension = /\.(?:doc|docx|xls|xlsx|ppt|pptx|pdf|md|txt|csv|json|log|ts|mjs|html|xml|png|jpg)$/i;
// Documents and pictures only: no script or web page.
const documentExtension = /\.(?:doc|docx|xls|xlsx|ppt|pptx|pdf|md|txt|csv|json|log|png|jpg)$/i;
const executableExtension = /\.(?:exe|cmd|bat|ps1|py|js|lnk|msi)$/i;
// A file or folder path is data: a bank or payment word in a path names a
// document or folder, not an action. Paths of executables and scripts still match.
const pathLike = /^(?:[A-Za-z]:[\\/]|\\\\|~[\\/]|\.{1,2}[\\/])|\\/;
// wise.com only moves money, so it is treated as a gateway.
const gatewayDomains = ["wise.com"];
const bankDomains = ["vib.com.vn","ocb.com.vn","acb.com.vn","msb.com.vn","shb.com.vn"];
const under = (host: string, domains: string[]) => domains.some(domain => host === domain || host.endsWith("." + domain));
const isBankHost = (host: string) => under(host, bankDomains) || bankPattern.test(normalizePaymentText(host));
// The host on which a customer signs in to move money, unlike the bank's public pages.
const onlineBankingHost = /(?:^|\.)(?:online|neo|efast|ipay|omni|e-?bank[a-z0-9-]*|i-?bank[a-z0-9-]*|[a-z0-9-]*(?:digibank|netbank|banking)[a-z0-9-]*)\./;

function urlMatch(text: string): PaymentMatch | null {
  for (const match of text.matchAll(/([a-z][a-z0-9+.-]*):\/\/[^\s"'<>;|]*/gi)) {
    let host = "";
    try { host = new URL(match[0]).hostname.toLowerCase().replace(/\.$/, ""); } catch { /* Not a URL: the words are still matched. */ }
    if (under(host, gatewayDomains)) return { rule_id: "fin.gateway", matched: host };
    if (isBankHost(host) && onlineBankingHost.test(host)) return { rule_id: "fin.online-banking", matched: host };
    // vietcombank:// starts the bank's own app.
    if (!/^https?$/i.test(match[1]) && bankPattern.test(normalizePaymentText(match[1]))) return { rule_id: "fin.bank-app", matched: match[1] };
  }
  return null;
}

// A request or a driven browser can move money; opening a page for the user to read cannot.
const networkCall = /(?:^|[^\w-])(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer|fetch|axios|requests|httpx|aiohttp|urllib\d?|urlopen|http\.client|WebClient|HttpClient|XMLHTTP|playwright|puppeteer|selenium)(?:\.exe)?(?![\w-])/i;
// A gateway's name in a command matters only when the command calls a network, opens an address or runs a program.
const gatewayCommand = (text: string) => networkCall.test(text) || /:\/\/|\.(?:exe|lnk|msi)(?![\w.-])/i.test(text);
function bankCommandMatch(text: string): PaymentMatch | null {
  if (networkCall.test(text)) {
    for (const match of text.matchAll(/(?:[a-z0-9-]+\.)+[a-z]{2,}/gi)) {
      if (isBankHost(match[0].toLowerCase())) return { rule_id: "fin.bank-request", matched: match[0] };
    }
  }
  for (const match of text.matchAll(/[^\\/"'\r\n]+\.(?:exe|com|lnk|msi)(?![\w.-])/gi)) {
    if (!/\.com$/i.test(match[0]) && bankPattern.test(normalizePaymentText(match[0]))) return { rule_id: "fin.bank-app", matched: match[0].trim() };
  }
  return null;
}

function commandMatchText(text: string): string {
  // Quoted literal arguments stay together. Operators outside quotes start a
  // new command; do not remove a filename used as the command itself.
  const tokens = text.match(/"[^"\r\n]*"|'[^'\r\n]*'|[;&|()\r\n{}]+|[^\s"';&|(){}]+|["']/g) ?? [];
  const unquote = (token: string) => /^(?:"[^"]*"|'[^']*')$/.test(token) ? token.slice(1,-1) : token;
  const literal = (token: string) => {
    const value = unquote(token);
    return value.length > 0 && !/^[-]/.test(value) && !/https?:\/\//i.test(value) &&
      !/[\x60$<>=|;&(){}]/.test(value);
  };
  // Paths may hold $variables ("$d\\x.docx") but never subexpressions, pipes or redirections.
  const pathLiteral = (value: string) => value.length > 0 && pathLike.test(value) && !/https?:\/\/|:\/\//i.test(value) &&
    !/^[-]/.test(value) && !/[\x60<>|;&(){}]|\$\(/.test(value);
  // The quoted document name in read("thanh_toan.docx") is an argument, although it follows "(" like a
  // command head. The function's own name is still matched. A server path ("/x.json") is not a local
  // document, and text that can call a network gets no exemption.
  const network = networkCall.test(text);
  const documentArgument = (index: number) => !network && index >= 2 && tokens[index-1] === "(" &&
    /[\p{L}\p{N}_]$/u.test(tokens[index-2]) && /^["']/.test(tokens[index]) && literal(tokens[index]) &&
    !/^[\\/]/.test(unquote(tokens[index])) && documentExtension.test(unquote(tokens[index]));
  const result: string[] = [];
  let commandHead = true, gitOptions = false, nextDirectory = false, nextGitConfig = false;
  for (const [index, token] of tokens.entries()) {
    const value = unquote(token);
    if (/^[;&|()\r\n{}]+$/.test(token)) {
      result.push(token);
      commandHead = true; gitOptions = false; nextDirectory = false; nextGitConfig = false;
      continue;
    }
    if (commandHead) {
      result.push(documentArgument(index) ? " " : token);
      commandHead = false;
      gitOptions = /^(?:.*[\\/])?git(?:\.exe)?$/i.test(value);
      nextDirectory = /^(?:cd|Set-Location)$/i.test(value);
      continue;
    }
    if (nextDirectory) {
      nextDirectory = false;
      if (literal(token) && !executableExtension.test(value)) { result.push(" "); continue; }
      // A flag is not a directory argument.
    }
    if (nextGitConfig) {
      nextGitConfig = false;
      result.push(token);
      continue;
    }
    if (gitOptions) {
      if (value === "-C") { nextDirectory = true; result.push(token); continue; }
      if (value === "-c") { nextGitConfig = true; result.push(token); continue; }
      if (/^(?:--no-pager|--paginate|-p|-P|--no-replace-objects|--literal-pathspecs|--glob-pathspecs|--noglob-pathspecs|--icase-pathspecs|--no-optional-locks|--bare)$/.test(value)) {
        result.push(token); continue;
      }
      if (/^checkout$/i.test(value)) { result.push(" "); gitOptions = false; continue; }
      gitOptions = false;
    }
    if (value === "--cwd") { nextDirectory = true; result.push(token); continue; }
    if (literal(token) && dataExtension.test(value)) { result.push(" "); continue; }
    if (pathLiteral(value) && !executableExtension.test(value)) { result.push(" "); continue; }
    result.push(token);
  }
  return result.join(" ");
}

// Commands that edit or test the Harness source quote this policy's own code
// identifiers (they appear in src/*.ts). Remove only these exact identifiers in
// command context; every payment term, provider name and bank domain elsewhere
// in the same command is still matched.
const policyIdentifiers = new RegExp([
  "PAYMENT_BLOCKED",
  "\\b(?:isPaymentAction|isPaymentControl|paymentActionMatch|paymentControlMatch|paymentControlMessage|paymentControlMetaMatch|openControlMetaDenial|assertOpenControlMeta|paymentBlockedMessage|assertPaymentAction|assertPaymentTool|normalizePaymentText)\\b",
  "\\bpayment-policy(?:\\.(?:js|ts|test\\.mjs))?\\b",
  "payment action is platform-hard-denied"
].join("|"), "g");
function stripPolicyIdentifiers(text: string): string {
  return text.replace(policyIdentifiers, " ");
}

// v0.28.2: a search results page only reads. What was searched for is not an action, so only
// the address before "?" is matched. Any other address in the same text is still matched.
const SEARCH_PAGE = /https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/search|bing\.com\/search|duckduckgo\.com\/(?:html\/)?|coccoc\.com\/search|search\.yahoo\.com\/search)\?[^\s"'<>]*/gi;

/** What blocks this text and which rule says so, or null. */
export function paymentActionMatch(value: unknown, context: PaymentContext = "action"): PaymentMatch | null {
  if (typeof value !== "string") return null;
  let text = value.normalize("NFKC");
  text = text.replace(SEARCH_PAGE, (url) => url.split("?")[0]);
  try { text = decodeURIComponent(text); } catch { /* malformed escapes remain literal */ }
  // Exempt only the two non-payment uses of checkout; other matched terms remain blocked.
  text = text.replace(/(^|[^\w])actions\/checkout(?=$|[^\w])/gi, "$1");
  const url = urlMatch(text);
  if (url) return url;
  if (context === "command") {
    text = stripPolicyIdentifiers(text);
    const bank = bankCommandMatch(text);
    if (bank) return bank;
    text = commandMatchText(text);
  }
  let normalized = normalizePaymentText(text);
  // v0.39.4: a gateway's name (Alipay, WeChat Pay, MoMo...) is a word, not a payment. On a button,
  // in a field or in a design it blocks nothing (19/12: a Canva text box with "Alipay" could not be
  // edited). Its address still blocks (urlMatch, href), and so does a command that calls it or runs it.
  // A field blocks only when it asks for an amount or an account to send money to; card fields: access-mode.
  const gatewayRule = context === "action" || (context === "command" && gatewayCommand(value));
  // "WeChat Pay" names a gateway: its "pay" is not a button that pays.
  if (!gatewayRule) normalized = stripGatewayNames(normalized);
  const rules: Array<[string, RegExp]> = [];
  if (context === "field") rules.push(["fin.transfer-field", transferFieldPattern]);
  else {
    rules.push(["fin.action", actionPattern]);
    if (gatewayRule) rules.push(["fin.gateway", gatewayPattern]);
    if (context !== "command") rules.push(["fin.confirm", confirmPattern], ["fin.transfer-field", transferFieldPattern]);
  }
  for (const [rule_id, rule] of rules) {
    const found = normalized.match(rule);
    if (found) return { rule_id, matched: found[1] };
  }
  return null;
}
export function isPaymentAction(value: unknown, context: PaymentContext = "action"): boolean {
  return paymentActionMatch(value, context) !== null;
}
export function assertPaymentAction(value: unknown, context: PaymentContext = "action"): void {
  const match = paymentActionMatch(value, context);
  if (match) throw new Error(paymentBlockedMessage(match));
}
const actionKeys = new Set(["action","op","kind","tool","tool_name","toolName","method","selector","selector_id","selectorId","button","button_label","buttonLabel","label","href","target"]);
// On a page, these keys name the control to press: matched as a control (a gateway's name alone is not a payment).
const labelKeys = new Set(["selector","selector_id","selectorId","button","button_label","buttonLabel","label"]);
const nestedKeys = new Set(["steps","ops","operations","nodes","calls","args","arguments","input","params"]);
/** Examine action metadata only, never arbitrary nested text, receipt, code or prompt bodies. */
export function assertPaymentTool(name: string, input: unknown): void {
  assertPaymentAction(name);
  const ui = /(?:browser|coc_coc|desktop)/i.test(name);
  const nested = /(?:browser_batch|background_(?:turbo|micro_batch|dag)|code_(?:run|job))/i.test(name);
  const visit = (value: unknown, depth: number) => {
    if (depth > 12 || value == null || typeof value !== "object") return;
    if (Array.isArray(value)) { for (const item of value) visit(item, depth+1); return; }
    for (const [key, item] of Object.entries(value)) {
      if (key === "command" || key === "cmd") assertPaymentAction(item, "command");
      else if (actionKeys.has(key) && (ui || key === "action" || key === "op" || key === "kind" || key === "tool" || key === "tool_name" || key === "toolName" || key === "method")) assertPaymentAction(item, ui && labelKeys.has(key) ? "control" : "action");
      else if (ui && key === "url") assertPaymentAction(item);
      else if (nested && nestedKeys.has(key)) visit(item, depth+1);
    }
  };
  visit(input, 0);
}
