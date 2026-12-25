// 0.42.1: chữ mà ứng dụng tự vẽ, đọc từ hình bằng bộ nhận chữ có sẵn của Windows (workers/desktop-ocr.cs). Ở đây là phần ghép các lượt đọc và
// tìm một nhãn trong đó. Đo 25/12/2026 trên 650 nhãn tiếng Việt, tiếng Anh, số, đủ màu nền và cỡ chữ: tìm đúng 95%, không chỉ nhầm chỗ nào.
// drawnText() phải tự đủ, không dùng gì bên ngoài: mã của nó được chép nguyên vào vm của code_run (code-run-app.ts).

/** Một chữ đọc từ hình: [chữ, x, y, rộng, cao] theo tọa độ màn hình. */
export type SeenWord = [string, number, number, number, number];
/** Những chữ đứng liền nhau, như một nhãn hay một câu. ways: những cách đọc khác của chính chỗ ấy. */
export type SeenRun = SeenWord[] & { ways?: SeenRun[] };
type Hit = { run: SeenRun; line: SeenRun; cost: number };

export function drawnText() {
  const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
  const fold = (s: unknown) => clean(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  const phrase = (run: SeenRun) => run.map((word) => word[0]).join(" ");
  const digit = /\d/, NO = 99, HARD = 3;
  /** Những chữ bộ nhận chữ hay lẫn với nhau. */
  const LIKE = ["o06q", "l1i|", "a4s5", "b86", "z2", "g9q", "uv", "eco"];

  /**
   * Chữ cần tìm và chữ đọc ra khác nhau bao nhiêu; NO là hai chữ khác nhau. Bộ nhận chữ của Windows chưa có tiếng Việt: chữ cái không dấu nó
   * đọc đúng, chữ có dấu thì ra chữ bất kỳ ("đơn" thành "dan", "Tủ bếp" thành "Tda bép"). Vậy chữ có dấu được sai, chữ không dấu và chữ số
   * phải đúng: "Ô 5" đọc thành "05" thì nhận, "04" thì không; "Xóa đơn" không phải "Xóa dòng", "Đồng ý" không phải "Đóng".
   */
  const apart = (want: string, seen: string): number => {
    const letters = clean(want).toLowerCase().replace(/rn/g, "m").split(" ").flatMap((word) => {
      const all = [...word.normalize("NFD").matchAll(/([a-zđ0-9])([\u0300-\u036f]*)/g)];
      return all.map(([, char, marks]) => ({ char: char === "đ" ? "d" : char, barred: char === "đ", marked: marks !== "", alone: all.length === 1 }));
    });
    type Letter = (typeof letters)[number];
    const read = fold(seen).replace(/[^a-z0-9|]/g, "").replace(/rn/g, "m"), exact = letters.some((x) => digit.test(x.char));
    const most = 0.15 * Math.max(1, letters.filter((x) => !x.marked).length) + 0.1 + HARD * Math.floor(letters.length / 16);
    if (!letters.length || !read || Math.abs(letters.length - read.length) * 0.25 > most) return NO;
    const swap = (x: Letter, y: string) => {
      const alike = (x.barred && /[o0]/.test(y)) || LIKE.some((group) => group.includes(x.char) && group.includes(y));
      if (x.char === y) return 0;
      if (digit.test(x.char)) return digit.test(y) || !alike ? NO : 0.2;
      // Nhãn có số thì một chữ cái chỉ được đọc thành số khi hai thứ giống nhau: "Ô 5" có thể ra "05", không thể ra "15".
      if (exact && digit.test(y) && !alike) return NO;
      return x.marked ? 0.15 : alike ? 0.2 : HARD;
    };
    const add = (y: string) => exact && digit.test(y) ? NO : HARD;
    const drop = (x: Letter) => digit.test(x.char) ? NO : x.marked && !x.alone ? 0.4 : HARD;
    // Một chữ có dấu đọc thành hai chữ: "ủ" ra "da", "ư" ra "tr", "ur".
    const split = (x: Letter, y: string, z: string) => x.marked && !x.alone && !(exact && digit.test(y + z)) && ((y !== x.char && z !== x.char) || (x.char === "u" && /[rf]/.test(z))) ? 0.3 : NO;
    let row = [0];
    for (const y of read) row.push(row.at(-1)! + add(y));
    for (const x of letters) {
      const next = [row[0] + drop(x)];
      for (let j = 1; j <= read.length; j++) next.push(Math.min(row[j - 1] + swap(x, read[j - 1]), row[j] + drop(x), next[j - 1] + add(read[j - 1]), j > 1 ? row[j - 2] + split(x, read[j - 2], read[j - 1]) : NO));
      row = next;
    }
    return row.at(-1)! > most ? NO : row.at(-1)!;
  };

  const boxOf = (run: SeenRun) => {
    const x = run[0][1], y = Math.min(...run.map((word) => word[2])), right = Math.max(...run.map((word) => word[1] + word[3])), low = Math.max(...run.map((word) => word[2] + word[4]));
    return { x, y, right, low, height: low - y };
  };
  const middle = (run: SeenRun) => { const { x, y, right, low, height } = boxOf(run); return { x: Math.round((x + right) / 2), y: Math.round((y + low) / 2), height }; };

  /**
   * Ghép các lượt đọc cùng một hình: chỗ chỉ một lượt thấy thì lấy lượt đó, chỗ nhiều lượt cùng thấy thì giữ cách đọc nhiều chữ nhất, thêm những chữ
   * nó sót mà lượt khác có, và nhớ các cách kia trong ways để lúc tìm thì khớp cách nào cũng được. Trong một con số thì chữ o là số 0, chữ l là số 1.
   */
  const together = (first: SeenRun[] = [], ...others: Array<SeenRun[] | undefined>): SeenRun[] => {
    const amount = (run: SeenRun) => phrase(run).replace(/[^\p{L}\p{N}]/gu, "").length, flat = (run: SeenRun) => fold(phrase(run)).replace(/[^a-z0-9]/g, "");
    const number = (s: string) => (s.match(/\d/g) ?? []).length > 1 && /^[\doOlI|.,:/%-]+$/.test(s) ? s.replace(/[oO]/g, "0").replace(/[lI|]/g, "1") : s;
    const tidy = (list: SeenRun[]) => list.map((run) => run.map(([text, ...place]) => [number(text), ...place]) as SeenRun);
    const over = (a: SeenRun, b: SeenRun) => { const p = boxOf(a), q = boxOf(b); return Math.min(p.right, q.right) > Math.max(p.x, q.x) && Math.min(p.low, q.low) - Math.max(p.y, q.y) > Math.min(p.height, q.height) * 0.5; };
    const fill = (a: SeenRun, b: SeenRun) => [...a, ...b.filter(([, x, , width]) => !a.some(([, ax, , wide]) => Math.min(x + width, ax + wide) - Math.max(x, ax) > Math.min(width, wide) * 0.3))].sort((p, q) => p[1] - q[1]) as SeenRun;
    let places = tidy(first).map((run) => ({ run, ways: [run] }));
    for (const run of others.flatMap((list) => tidy(list ?? []))) {
      const same = places.filter((place) => place.ways.some((way) => over(way, run))), before = same.flatMap((place) => place.run).sort((p, q) => p[1] - q[1]) as SeenRun;
      const main = amount(run) > amount(before) ? fill(run, before) : fill(before, run);
      places = [...places.filter((place) => !same.includes(place)), { run: main, ways: [main, run, ...same.flatMap((place) => place.ways)] }];
    }
    // Cách đọc chỉ là một mẩu của cách đọc dài hơn thì bỏ: "Đồng" không phải một cách đọc khác của "Đồng ý".
    return places.map(({ run, ways }) => Object.defineProperty(run, "ways", { value: ways.filter((way) => way === run || !flat(run).includes(flat(way))) }));
  };

  /**
   * Những chỗ có nhãn ấy. Để bấm thì nhãn phải là cả cụm chữ, hay một phần cách hẳn phần còn lại như các mục của một thanh menu: nút "Duyệt đơn"
   * chứ không phải câu "Chưa duyệt đơn nào". Để hỏi có chữ ấy hay không (inside) thì nằm giữa câu cũng được.
   */
  const seek = (list: SeenRun[], want: string, inside = false): Hit[] => {
    const whole = list.map((line) => (line.ways ?? [line]).map((way) => ({ run: way, line, cost: apart(want, phrase(way)) })).reduce((a, b) => b.cost < a.cost ? b : a)).filter((hit) => hit.cost < NO);
    if (whole.length) return whole;
    return list.flatMap((line) => {
      const hits: Hit[] = [];
      for (const way of line.ways ?? [line]) {
        const loose = (i: number) => inside || i === 0 || i === way.length || way[i][1] - way[i - 1][1] - way[i - 1][3] > Math.min(way[i][4], way[i - 1][4]) * 0.55;
        for (let i = 0; i < way.length; i++) if (loose(i)) for (let j = i; j < Math.min(way.length, i + 16); j++) {
          const run = way.slice(i, j + 1) as SeenRun, cost = loose(j + 1) ? apart(want, phrase(run)) : NO;
          if (cost < NO) hits.push({ run, line, cost });
        }
      }
      // Trong một câu, mỗi chỗ chỉ lấy đoạn đúng nhất.
      const taken: Array<ReturnType<typeof boxOf>> = [];
      return hits.sort((a, b) => a.cost - b.cost || a.run.length - b.run.length).filter(({ run }) => { const box = boxOf(run); if (taken.some((t) => t.x < box.right && box.x < t.right)) return false; taken.push(box); return true; });
    });
  };

  /** Xếp các cụm chữ theo hàng, như mắt đọc: từ trên xuống, từ trái sang. */
  const inRows = (list: SeenRun[]): SeenRun[][] => {
    const rows: Array<{ y: number; height: number; runs: SeenRun[] }> = [];
    for (const run of [...list].sort((a, b) => middle(a).y - middle(b).y)) {
      const at = middle(run), row = rows.at(-1);
      if (row && at.y - row.y < Math.min(at.height, row.height) * 0.6) row.runs.push(run); else rows.push({ y: at.y, height: at.height, runs: [run] });
    }
    return rows.map((row) => row.runs.sort((a, b) => a[0][1] - b[0][1]));
  };
  const rowText = (row: SeenRun[]) => row.map(phrase).join(" | ");

  /**
   * Chữ trong hình đổi gì sau một thao tác. Dòng được tô màu thì bộ nhận chữ hay đọc hơi khác lần trước: chữ ở đúng chỗ cũ và gần giống thì chỉ
   * nói một lần là cả hàng ấy vừa được vẽ lại, không kể thành một câu mất và một câu mới.
   */
  const differ = (before: SeenRun[], after: SeenRun[]): { fresh: string[]; lost: string[] } => {
    const left = before.map(phrase), news = after.filter((run) => { const i = left.indexOf(phrase(run)); if (i >= 0) left.splice(i, 1); return i < 0; });
    const gone = [...before]; for (const text of after.map(phrase)) { const i = gone.findIndex((run) => phrase(run) === text); if (i >= 0) gone.splice(i, 1); }
    const rows = inRows(after), fresh: string[] = [];
    for (const run of news) {
      const box = boxOf(run), text = fold(phrase(run)), i = gone.findIndex((old) => {
        const was = boxOf(old), a = fold(phrase(old)); if (a.replace(/\D/g, "") !== text.replace(/\D/g, "")) return false;
        if (Math.min(box.right, was.right) - Math.max(box.x, was.x) < Math.min(box.right - box.x, was.right - was.x) * 0.6 || Math.abs(box.y + box.low - was.y - was.low) > box.height) return false;
        let row = [...a, ""].map((_, k) => k); for (const y of text) { const next = [row[0] + 1]; for (let k = 1; k <= a.length; k++) next.push(Math.min(row[k - 1] + (a[k - 1] === y ? 0 : 1), row[k] + 1, next[k - 1] + 1)); row = next; }
        return row[a.length] <= Math.max(1, Math.max(a.length, text.length) * 0.4);
      });
      if (i >= 0) gone.splice(i, 1);
      fresh.push(i < 0 ? phrase(run) : rowText(rows.find((row) => row.includes(run))!) + " (redrawn)");
    }
    return { fresh: [...new Set(fresh)], lost: gone.map(phrase) };
  };

  /**
   * Chỗ có nhãn ấy trong hình, null là không có. "Sửa#2" là chỗ thứ hai tính từ trên xuống, ghi số thì chữ nằm giữa câu cũng nhận. Có nhiều chỗ mà
   * không nói chỗ nào thì không đoán.
   */
  const find = (list: SeenRun[], label: string): SeenRun | null => {
    const rows = inRows(list), all = rows.flat(), numbered = /^(.*?)\s*#(\d+)\s*$/.exec(label), want = numbered ? numbered[1] : label;
    const whole = seek(all, want), hits = numbered && !whole.length ? seek(all, want, true) : whole, least = Math.min(...hits.map((hit) => hit.cost));
    const near = hits.filter((hit) => hit.cost < least + 0.3).sort((a, b) => all.indexOf(a.line) - all.indexOf(b.line) || a.run[0][1] - b.run[0][1]);
    if (numbered || near.length < 2) return near[numbered ? Number(numbered[2]) - 1 : 0]?.run ?? null;
    const place = (hit: Hit, i: number) => { const row = rowText(rows.find((r) => r.includes(hit.line)) ?? [hit.line]); return `"${want}#${i + 1}" (${row.length > 80 ? row.slice(0, 80) + "…" : row})`; };
    throw new Error(`trong hình có ${near.length} chỗ giống "${want}": ${near.slice(0, 8).map(place).join(", ")}. Ghi rõ một chỗ.`);
  };

  return { apart, boxOf, differ, find, inRows, middle, phrase, rowText, seek, together };
}
