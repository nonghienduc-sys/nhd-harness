// 0.41.0: một câu mách khi script vừa chạy cho thấy có cách rẻ hơn. Mỗi câu nói một lần cho một chat: nói lại là tốn token.
import type { CodeRunResult } from "./code-run.js";
import { mediaFolderNames } from "./media-folders.js";

type Input = { code: string; lang?: string };
type Rule = { id: string; text: string | (() => string); when: (input: Input, run: CodeRunResult, chat: Chat) => boolean };
type Chat = { at: number; told: Set<string>; single: number };

const chats = new Map<string, Chat>();
const MAX_CHATS = 500, IDLE_MS = 2 * 60 * 60 * 1000;

const RULES: Rule[] = [
  // Đo 24/12/2026: thấy biểu mẫu xong, AI mất một lượt in mã nguồn của t.fill, t.upload ra đọc, một lượt vì ảnh nằm sai thư mục, và viết
  // hơn nửa script để tự kiểm những thứ t.fill đã kiểm.
  { id: "form", when: ({ code }, run) => /\.form\(/.test(code) && !/\.(fill|upload|click)\(/.test(code) && JSON.stringify([run.value, run.logs]).includes("Fields:\\n"),
    text: () => `t.fill({'Label exactly as printed':'text','Switch':true}) reads every field back and throws if one did not take its value. t.upload(path) takes only files in ${mediaFolderNames()}: copy yours there first. t.click('Button',{waitText:'text shown when done'}) clicks once and throws if that text never shows. So copy, fill, upload and click fit in one script and need no further checks. A switch can add fields: call t.form() again.` },
  // Đếm 4.018 script từ 20/12/2026: 157 script tự soi trang, tự lọc selector rồi mới bấm hay gõ, trung bình 1.288 ký tự mã một script.
  { id: "hand", when: ({ code }) => code.includes("coc_coc_inspect") && /coc_coc_(?:click|fill|edit_text|upload_file|action)\b/.test(code) && !/\.(form|fill|upload|click)\(/.test(code),
    text: "No selectors needed: withTab(url, async t => ...) or useTab(tabId) gives t.form(), t.fill({'Label':value}) which reads back, t.upload(path), t.click('Button',{waitText:'text shown after'})." },
  { id: "word", when: ({ code }) => /ExportAsFixedFormat|ComObject\s+Word\.Application|Dispatch(?:Ex)?\(["']Word\.Application/i.test(code),
    text: "Word without COM code: office_word_job({op:'export_pdf',input,output}) uses its own hidden Word, pdf_pages_view shows the pages, office_open_for_user opens the file for the user." },
  { id: "py", when: ({ code, lang }, run) => lang !== "py" && run.callCount === 1 && run.calls[0]?.name === "python_run" && code.length > 400,
    text: "Send plain Python with lang:'py'. It can call tools too: tools.fs_read(path=...)." },
  { id: "ps", when: ({ code, lang }, run) => lang !== "ps" && run.callCount === 1 && run.calls[0]?.name === "terminal_execute" && code.length > 400,
    text: "Send plain PowerShell with lang:'ps'." },
  { id: "batch", when: (_input, _run, chat) => chat.single >= 3,
    text: "Three runs in a row made one call each. Put steps that need no look in between into one script: every extra run re-sends the whole chat." },
];

function chatOf(key: string, now: number): Chat {
  const known = chats.get(key);
  const chat: Chat = known && now - known.at < IDLE_MS ? known : { at: now, told: new Set(), single: 0 };
  chat.at = now;
  chats.delete(key);
  chats.set(key, chat);
  if (chats.size > MAX_CHATS) chats.delete(chats.keys().next().value!);
  return chat;
}

/** The text the first time in a chat, then null. */
export function tipOnce(key: string, id: string, text: string, now = Date.now()): string | null {
  const { told } = chatOf(key, now);
  if (told.has(id)) return null;
  told.add(id);
  return text;
}

export function hintFor(key: string, input: Input, run: CodeRunResult, now = Date.now()): string | null {
  const chat = chatOf(key, now);
  // Một script Python dài cũng chỉ là một lệnh python_run, nên chỉ đếm script ngắn.
  // Chờ việc nền thì một lượt một lệnh là đúng cách: không tính, cũng không xóa số đã đếm.
  if (run.callCount !== 1 || run.calls[0]?.name !== "code_job_wait") chat.single = run.callCount === 1 && input.code.length < 500 ? chat.single + 1 : 0;
  const rule = run.ok ? RULES.find(r => !chat.told.has(r.id) && r.when(input, run, chat)) : undefined;
  if (!rule) return null;
  chat.told.add(rule.id);
  return typeof rule.text === "string" ? rule.text : rule.text();
}
