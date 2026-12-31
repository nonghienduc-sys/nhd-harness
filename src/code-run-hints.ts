// 0.41.0: một câu mách khi script vừa chạy cho thấy có cách rẻ hơn. Mỗi câu nói một lần cho một chat: nói lại là tốn token.
import type { CodeRunResult } from "./code-run.js";
import { fold } from "./brain-kit.js";
import { mediaFolderNames } from "./media-folders.js";
import { writesLog } from "./memory-jobs.js";
import { reportsIn } from "./memory-seen.js";

type Input = { code: string; lang?: string; /** Nhật ký chung đã nằm trong trí nhớ dài hạn. */ remembers?: boolean; /** Nơi nối mục nhật ký. */ logs?: string[] };
type Rule = { id: string; text: string | ((input: Input) => string); when: (input: Input, run: CodeRunResult, chat: Chat) => boolean };
type Chat = { at: number; told: Set<string>; single: number; /** Lời nhờ gần nhất có ý muốn nhìn thấy cửa sổ. */ look?: boolean; /** Số lượt của chat này, và nó đã nối mục nhật ký nào chưa. */ runs?: number; logged?: boolean };

const chats = new Map<string, Chat>();
const MAX_CHATS = 500, IDLE_MS = 2 * 60 * 60 * 1000;

const APP_SCRIPT = /\b(?:openApp|useApp)\(/;
/** "mở Zalo lên", "mở tệp báo giá ra cho anh xem", hay cả câu nhờ chỉ là mở một thứ. */
const wantsToSee = (asked: string) => /\b(?:mo|bat) (?:\S+ ){1,8}(?:len|ra)\b|\bcho (?:toi|anh|chi|em|minh) (?:xem|thay)\b/.test(asked) || /\bmo\b/.test(asked) && asked.split(" ").length <= 8;
const RULES: Rule[] = [
  // Đo 26/12/2026: cmd /c start mở một phần mềm có cửa sổ, lệnh đứng chờ hết 120 giây rồi phần mềm bị tắt theo. Start-Process thì trả về ngay.
  { id: "start", when: ({ code }, run) => /\bcmd(?:\.exe)?\s+\/[cs]\s+"?start\b/i.test(code) && run.calls.some(({ name, ms }) => name === "terminal_execute" && ms >= 20_000),
    text: "cmd /c start holds terminal_execute until that program closes, then the time limit kills both. Open a program with openApp('D:/x/app.exe',{args}); a script that has a window with Start-Process -FilePath '...' -ArgumentList '...', then useApp('title',{ms:15000})." },
  // Từ 10 đến 25/12/2026 có 129 script chở tệp dưới dạng base64 (ảnh, mã nguồn nén), 13 lượt dựng phim gõ 402.000 ký tự. AI phải tự viết ra
  // từng ký tự: 4.000 ký tự là khoảng 3.000 token đầu ra. Các phần đi liền nhau trong một lượt AI nên lời này chỉ kịp cho lần sau;
  // câu dặn trước nằm ở mục FILES của hướng dẫn máy chủ.
  { id: "b64", when: ({ code }) => (code.match(/[A-Za-z0-9+/]{60,}/g) ?? []).join("").length >= 3000,
    text: "Base64 makes you type the whole file, about 3,000 output tokens per 4,000 characters, and one wrong character breaks it. From Claude's cloud sandbox send the file itself: save it under /mnt/project-files, device_commit_files it into any folder that get_device_info lists as connected (its deviceName must be this computer), then copy it to its place in a script. No folder connected: device_request_folder_access, only while the user is there to answer. Images, Word and Excel files can also be made on this PC: lang:'py' has Pillow, python-docx, python-pptx, openpyxl." },
  // Đo 24/12/2026: thấy biểu mẫu xong, AI mất một lượt in mã nguồn của t.fill, t.upload ra đọc, một lượt vì ảnh nằm sai thư mục, và viết
  // hơn nửa script để tự kiểm những thứ t.fill đã kiểm.
  // Đo 25/12/2026: cứ sau mỗi cú bấm AI lại wait() rồi w.form(), và dừng ở mỗi hộp thoại để hỏi lại: 4 lượt cho việc một script làm được.
  // Ngày 25 và 27/12/2026 người dùng bảo mở Zalo lên, AI báo đã mở, và cả hai lần họ phải hỏi sao không thấy đâu.
  { id: "see", when: ({ code }, _run, chat) => Boolean(chat.look) && APP_SCRIPT.test(code) && !/\.show\(/.test(code),
    text: "The user asked to have it opened, and openApp and useApp keep the window behind theirs: call w.show() before you say it is open. It puts the window in front without taking the keyboard, and returns {shown}." },
  { id: "win", when: ({ code }) => APP_SCRIPT.test(code) && (!/\.(?:fill|click|keys|type)\(/.test(code) || /\.(?:fill|click|keys|type)\([^\n]*\n\s*(?:await\s+)?(?:wait|sleep)\(/.test(code)),
    text: "w.fill reads every field back and throws if one did not take its value. w.click and w.keys wait until the window settles and return {changes, dialog?}: no wait() or w.form() after them. Answer a question in the same script: w.click('Delete',{confirm:'words the question must contain'}) also presses its Yes or OK; no match returns {dialog}. So one script can fill, click, confirm and return the proof, e.g. w.table()." },
  { id: "form", when: ({ code }, run) => !APP_SCRIPT.test(code) && /\.form\(/.test(code) && !/\.(fill|upload|click)\(/.test(code) && JSON.stringify([run.value, run.logs]).includes("Fields:\\n"),
    text: () => `t.fill({'Label exactly as printed':'text','Switch':true}) reads every field back and throws if one did not take its value. t.upload(path) takes only files in ${mediaFolderNames()}: copy yours there first. t.click('Button',{waitText:'text shown when done'}) clicks once and throws if that text never shows. So copy, fill, upload and click fit in one script and need no further checks. A switch can add fields: call t.form() again.` },
  // Đếm 4.018 script từ 20/12/2026: 157 script tự soi trang, tự lọc selector rồi mới bấm hay gõ, trung bình 1.288 ký tự mã một script.
  { id: "hand", when: ({ code }) => /tools\.coc_coc_inspect\(/.test(code) && /tools\.coc_coc_(?:click|fill|edit_text|upload_file|action)\(/.test(code) && !/\.(form|fill|upload|click)\(/.test(code),
    text: "No selectors needed: withTab(url, async t => ...) or useTab(tab_id) gives t.form(), t.fill({'Label':value}) which reads back, t.upload(path), t.click('Button',{waitText:'text shown after'})." },
  // Đo 25/12/2026: đọc một cửa sổ bằng desktop_inspect mất 1 đến 4 giây và tới 363.000 ký tự; w.form() dưới 1 giây, vài trăm ký tự.
  { id: "app", when: ({ code }) => /tools\.desktop_(?:windows|inspect|action)\(|SendKeys|pyautogui|pywinauto|UIAutomationClient/.test(code) && !APP_SCRIPT.test(code),
    text: "Windows apps: const w = await useApp('window title') or openApp('name or file'), then w.form(), w.fill({'Label':value}), w.click('Button'), w.keys('CTRL+S'). They work in the background, without screenshots and without the user's mouse or keyboard; help('openApp')." },
  // Đo trên 168 câu hỏi có đáp án trong nhật ký thật: đọc 10.000 ký tự cuối chỉ có 31% đáp án, context_recall có 96% với 1.300 ký tự.
  { id: "recall", when: ({ code, remembers }, run) => Boolean(remembers) && /NHAT_?KY|SO_LOI|_tri_thuc/i.test(code) && !/context_recall|fs_append|fs_edit|fs_apply_write/.test(code) && JSON.stringify([run.value, run.logs]).length > 5_000,
    text: "Looking for something done or said before? tools.context_recall({query:'the question'}) searches every shared log, rule page and note at once and returns only the passages that answer it, about 1,300 characters; ({source:'log name'}) lists its newest entries, ({id}) opens one." },
  { id: "word", when: ({ code }) => /ExportAsFixedFormat|ComObject\s+Word\.Application|Dispatch(?:Ex)?\(["']Word\.Application/i.test(code),
    text: "Word without COM code: office_word_job({op:'export_pdf',input,output}) uses its own hidden Word, pdf_pages_view shows the pages, office_open_for_user opens the file for the user." },
  { id: "py", when: ({ code, lang }, run) => lang !== "py" && run.callCount === 1 && run.calls[0]?.name === "python_run" && code.length > 400,
    text: "Send plain Python with lang:'py'. It can call tools too: tools.fs_read(path=...)." },
  { id: "ps", when: ({ code, lang }, run) => lang !== "ps" && run.callCount === 1 && run.calls[0]?.name === "terminal_execute" && code.length > 400,
    text: "Send plain PowerShell with lang:'ps'." },
  // Đếm 14 đến 29/12/2026: 156 việc từ năm lượt trở lên không có mục nhật ký nào, một nửa trong số ấy chỉ có năm tới chín lượt. Harness tự giữ
  // điều nó thấy (memory-seen.ts), nhưng câu kết luận thì chỉ AI biết: một dòng `// KQ:` là đủ, không tốn thêm lượt nào.
  { id: "log", when: ({ logs }, _run, chat) => !!logs?.length && (chat.runs ?? 0) >= 6 && !chat.logged,
    text: ({ logs, lang }) => `Later chats will know what this PC saw here (files saved, buttons pressed, what the last scripts returned) but not your conclusion. When the job is done, fs_append one entry to its project's log (${logs!.join(" or ")}): "### YYYY-MM-DD HH:MM – your name – short job title", then what was done, files, what is left. Small job: a comment line in a script you run anyway will do: ${lang === "py" || lang === "ps" ? "#" : "//"} KQ: what came out, where, what is left.` },
  { id: "log2", when: ({ logs }, _run, chat) => !!logs?.length && (chat.runs ?? 0) >= 24 && !chat.logged,
    text: ({ lang }) => `${24} runs and still no conclusion recorded: fs_append it to the shared log, or put it in your next script as ${lang === "py" || lang === "ps" ? "#" : "//"} KQ: what came out, where, what is left.` },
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

/** Lỗi của công cụ, không phải của script: trình duyệt không trả lời, mất cầu nối, quá giờ, đọc lại không khớp. Sai tham số hay sai đường dẫn thì không nhắc. */
const HARNESS_FAULT = /page_slow|bridge_|paste_mismatch|not_sent|Resource is busy|did not return|timed? ?out|quá giờ|PAYMENT_BLOCKED|Chưa thấy|không khớp|ECONN|EBUSY|internal error/i;

export function hintFor(key: string, input: Input, run: CodeRunResult, now = Date.now()): string | null {
  const chat = chatOf(key, now), asked = /\byeu_cau\s*:\s*(["'`])([\s\S]*?)\1/.exec(input.code);
  if (asked) chat.look = wantsToSee(fold(asked[2]));
  chat.runs = (chat.runs ?? 0) + 1;
  chat.logged ||= writesLog(input.code) || reportsIn(input.code).length > 0;
  // Một script Python dài cũng chỉ là một lệnh python_run, nên chỉ đếm script ngắn.
  // Chờ việc nền thì một lượt một lệnh là đúng cách: không tính, cũng không xóa số đã đếm.
  if (run.callCount !== 1 || run.calls[0]?.name !== "code_job_wait") chat.single = run.callCount === 1 && input.code.length < 500 ? chat.single + 1 : 0;
  // 31/12/2026: lỗi của Harness chỉ vào sổ khi AI nhớ ra. Nhắc một lần cho một chat, đúng lúc một công cụ vừa hỏng.
  const broken = run.ok ? undefined : [...run.calls].reverse().find(call => call.status === "err");
  if (broken && !chat.told.has("fault") && !/so_loi/.test(input.code) && HARNESS_FAULT.test(String(run.error ?? ""))) {
    chat.told.add("fault");
    return `If ${broken.name} itself is at fault, one line in your next script tells every AI: tools.so_loi({cong_cu,loi,cach_tam}); it answers with the workaround when this was seen before.`;
  }
  const rule = run.ok ? RULES.find(r => !chat.told.has(r.id) && r.when(input, run, chat)) : undefined;
  if (!rule) return null;
  chat.told.add(rule.id);
  return typeof rule.text === "string" ? rule.text : rule.text(input);
}
