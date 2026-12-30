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
 *  python: Python code, a command whose text may also be plain data (see pythonDataOnly).
 *  control: the name of a button or link. field: the name of a field text is typed into. */
export type PaymentContext = "action" | "command" | "control" | "field" | "python";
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

// 0.45.0 (28/12/2026): a picture sent as base64 was refused because "Pay" stood between two digits in it.
// A long base64 run is data. What it holds is still read when it decodes to text, so an encoded command gains nothing.
const encodedRun = /(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/]{60,}={0,2}(?![A-Za-z0-9+/=_-])/g;
function readableText(run: string): string {
  const bytes = Buffer.from(run, "base64");
  for (const text of [bytes.toString("utf8"), bytes.toString("utf16le")]) {
    const plain = (text.match(/[\x09\x0a\x0d\x20-\x7e\u00c0-\u1ef9]/g) ?? []).length;
    if (text.length && plain / text.length > 0.9) return text;
  }
  return "";
}
function openEncodedRuns(text: string): string {
  return text.replace(encodedRun, (run, at: number) => {
    // An address or a path made of plain words is not base64.
    if (!/[a-z]/.test(run) || !/[A-Z]/.test(run) || !/\d/.test(run) || /\S*:\/\/\S*$/.test(text.slice(Math.max(0, at - 300), at))) return run;
    return ` ${readableText(run)} `;
  });
}

// 0.45.0: Python that can only compute and touch files cannot pay, so its plain strings are data: a log entry that names this rule,
// a list of file names, a paragraph for a document. Every import must be on this list and nothing below may appear; otherwise
// the strings are matched as before. Names outside strings are always matched.
const fileModules = new Set(["json", "os", "os.path", "re", "sys", "io", "csv", "pathlib", "datetime", "time", "math", "random", "shutil", "hashlib", "base64", "collections",
  "itertools", "functools", "textwrap", "unicodedata", "glob", "zipfile", "tempfile", "string", "statistics", "decimal", "fractions", "difflib", "copy", "typing", "dataclasses",
  "sqlite3", "struct", "zlib", "gzip", "docx", "openpyxl", "pptx", "PIL", "fitz", "pypdf", "lxml", "numpy", "pandas"]);
const beyondFiles = /\b(?:tools|call_tool|call_many|system|popen|startfile|exec|eval|compile|__\w*(?:import|builtins|globals|dict|class|subclasses|loader|spec)\w*__|__builtins__|import_module|globals|locals|vars|getattr|modules|load_extension|(?:exec|spawn|posix_spawn|fork)\w*|click|press|send\w*|submit|post|urlopen|request\w*|read_(?:html|json|csv|xml|sql\w*|pickle|clipboard)|to_sql)\b/i;
const pythonString = /#[^\n]*|([A-Za-z]{0,2})("""[\s\S]*?"""|\'\'\'[\s\S]*?\'\'\'|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*')/g;
function pythonDataOnly(code: string): string {
  // Strings leave first, so a word inside one neither allows nor forbids anything. An f-string runs what stands in its braces: it stays.
  const bare = code.replace(pythonString, (whole, prefix: string | undefined, body: string | undefined) =>
    body === undefined ? " " : !/^(?:|r|b|u|br|rb|f|fr|rf)$/i.test(prefix ?? "") || (/f/i.test(prefix ?? "") && body.includes("{")) || body.includes("://") ? whole : '""');
  // A triple quote left over means the reading above went wrong.
  if (/(?:"""|\'\'\')(?!")/.test(bare.replaceAll('""', ""))) return code;
  if (networkCall.test(bare) || beyondFiles.test(bare)) return code;
  for (const line of bare.split(/[\n;]/)) {
    const from = /^\s*from\s+([\w.]+)\s+import\b/.exec(line), plain = /\bimport\s+(.+)$/.exec(line);
    if (!plain) continue;
    const names = from ? [from[1]] : plain[1].split(",").map(x => x.trim().split(/\s+/)[0]);
    if (names.some(name => !fileModules.has(name) && !fileModules.has(name.split(".")[0]))) return code;
  }
  return bare;
}

// 0.45.0 (30/12/2026): looking for a word in files was refused because of the word looked for.
// A search only reads. The switches that make rg and git grep start another program keep their arguments.
const searchHead = /^(?:.*[\\/])?(?:findstr|grep|egrep|rg|Select-String|sls)(?:\.exe)?$/i;
const startsProgram = /^(?:-O|--open-files-in-pager|--pre|--hostname-bin)/;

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
  let commandHead = true, gitOptions = false, nextDirectory = false, nextGitConfig = false, searching = false;
  // Same command, no quote left open, nothing that runs inside the words.
  const searches = (index: number) => {
    for (let i = index + 1; i < tokens.length && !/^[;&|()\r\n{}]+$/.test(tokens[i]); i++)
      if (/^["']$/.test(tokens[i]) || startsProgram.test(unquote(tokens[i])) || (!tokens[i].startsWith("'") && /[\x60]|\$\(/.test(tokens[i]))) return false;
    return true;
  };
  for (const [index, token] of tokens.entries()) {
    const value = unquote(token);
    if (/^[;&|()\r\n{}]+$/.test(token)) {
      result.push(token);
      commandHead = true; gitOptions = false; nextDirectory = false; nextGitConfig = false; searching = false;
      continue;
    }
    if (searching) { result.push(" "); continue; }
    if (commandHead) {
      result.push(documentArgument(index) ? " " : token);
      commandHead = false;
      gitOptions = /^(?:.*[\\/])?git(?:\.exe)?$/i.test(value);
      nextDirectory = /^(?:cd|Set-Location)$/i.test(value);
      searching = !/^["']/.test(token) && searchHead.test(value) && searches(index);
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
      if (/^grep$/i.test(value) && searches(index)) { searching = true; gitOptions = false; continue; }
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
  if (context === "command" || context === "python") {
    if (context === "python") text = pythonDataOnly(text);
    context = "command";
    text = openEncodedRuns(text);
    const opened = urlMatch(text);
    if (opened) return opened;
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
