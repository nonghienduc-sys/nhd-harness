# -*- coding: utf-8 -*-
"""The one place that measures an exported administrative PDF against ND 30/2020.

Used by the managed release gate (through office/doc_tools.py) and by
scripts/qa_admin_pdf_geometry.py, so both always reach the same verdict.
It measures only; it never edits a document and never claims legal approval.
"""
import hashlib, os, re, unicodedata, zipfile
from collections import Counter

MM = 72 / 25.4
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
FALLBACK = "{http://schemas.openxmlformats.org/markup-compatibility/2006}Fallback"
DOC_KINDS = ("admin", "petition", "contract", "charter", "state_form")
LAYOUTS = ("two_column_table", "single_column")
GAP, CENTRE, RATIO = (2.5, 12.5), 8.0, (0.325, 0.525)
RULES = {
    "nation": "NĐ 30/2020, Phụ lục I, Phần I, mục II khoản 1 (Quốc hiệu và Tiêu ngữ)",
    "motto": "NĐ 30/2020, Phụ lục I, Phần I, mục II khoản 1 (kẻ dưới Tiêu ngữ dài bằng dòng chữ)",
    "issuer": "NĐ 30/2020, Phụ lục I, Phần I, mục II khoản 2 (kẻ dưới tên cơ quan dài 1/3 đến 1/2 dòng chữ, đặt cân đối)",
    "text": "Bản PDF phải giữ đủ chữ của bản DOCX",
    "page-not-A4": "NĐ 30/2020, Phụ lục I, Phần I, mục I khoản 1 (khổ A4)",
    "margin": "NĐ 30/2020, Phụ lục I, Phần I, mục I khoản 3 (lề trên, dưới 20-25 mm; trái 30-35 mm; phải 15-20 mm)",
    "font": "NĐ 30/2020, Phụ lục I, Phần I, mục I khoản 4 (Times New Roman)",
    "body": "NĐ 30/2020, Phụ lục I, Phần I, mục II khoản 6 điểm e (cỡ 13-14, căn đều, lùi đầu dòng 1 hoặc 1,27 cm, cách đoạn từ 6pt, cách dòng 1 đến 1,5)",
}

# "HOÀ" and "HÒA" are the same word; only the place of the tone mark differs.
_TONES = {}
for _pair, _old, _new in (("oa", "àáảãạ", "òóỏõọ"), ("oe", "èéẻẽẹ", "òóỏõọ"), ("uy", "ỳýỷỹỵ", "ùúủũụ")):
    for _a, _b in zip(_old, _new):
        _TONES[_pair[0] + _a] = _b + _pair[1]
_OLD_TONE = re.compile("(?<!q)(%s)(?![^\\W\\d_])" % "|".join(_TONES), re.I)


def nfc(text):
    return unicodedata.normalize("NFC", text)


def new_tone(text):
    """NFC with the old tone placement (hoà, thuỷ) rewritten to the new one (hòa, thủy), case kept."""
    def swap(hit):
        fresh = _TONES[hit.group(0).lower()]
        return "".join(b.upper() if a.isupper() else b for a, b in zip(hit.group(0), fresh))
    return _OLD_TONE.sub(swap, nfc(text))


def fold(text):
    return new_tone(text).lower()


def squash(text):
    return "".join(c for c in fold(text) if c.isalpha())


def tokens(text):
    return re.findall(r"[^\W_]+", fold(text))


# ---------- text lines ----------
class Line:
    __slots__ = ("text", "x0", "y0", "x1", "y1")

    def __init__(self, text, x0, y0, x1, y1):
        self.text, self.x0, self.y0, self.x1, self.y1 = text, x0, y0, x1, y1

    width = property(lambda s: s.x1 - s.x0)
    centre = property(lambda s: (s.x0 + s.x1) / 2)
    box = property(lambda s: [round(v, 2) for v in (s.x0, s.y0, s.x1, s.y1)])


def page_words(page):
    import fitz
    return page.get_text("words", flags=fitz.TEXTFLAGS_WORDS & ~fitz.TEXT_PRESERVE_LIGATURES)


def page_lines(page):
    groups = {}
    for x0, y0, x1, y1, word, block, line, _ in page_words(page):
        if word.strip():
            groups.setdefault((block, line), []).append(Line(nfc(word), x0, y0, x1, y1))
    pieces = []
    for words in groups.values():
        words.sort(key=lambda w: w.x0)
        now = None
        for w in words:
            if now and w.x0 - now.x1 <= 14:
                now.text += " " + w.text
                now.x1, now.y0, now.y1 = max(now.x1, w.x1), min(now.y0, w.y0), max(now.y1, w.y1)
            else:
                now = Line(w.text, w.x0, w.y0, w.x1, w.y1)
                pieces.append(now)
    pieces.sort(key=lambda l: (round(l.y0), l.x0))
    rows = []
    for piece in pieces:  # one visual line can arrive as several PDF lines
        mate = next((r for r in rows if abs(r.y0 - piece.y0) < 3 and abs(r.y1 - piece.y1) < 3 and -2 < piece.x0 - r.x1 < 6), None)
        if mate:
            mate.text += (" " if piece.x0 - mate.x1 > 1 else "") + piece.text
            mate.x1, mate.y0, mate.y1 = piece.x1, min(mate.y0, piece.y0), max(mate.y1, piece.y1)
        else:
            rows.append(piece)
    return sorted(rows, key=lambda l: (l.y0, l.x0))


def union(lines):
    return Line(" ".join(l.text for l in lines), min(l.x0 for l in lines), min(l.y0 for l in lines), max(l.x1 for l in lines), max(l.y1 for l in lines))


# ---------- header ----------
NATION, MOTTO = squash("Cộng hòa xã hội chủ nghĩa Việt Nam"), squash("Độc lập Tự do Hạnh phúc")
_NOT_ISSUER = re.compile(r"^(số\s*:|số\s+\d|v/v|về việc|mẫu số|mẫu\s|\(|kính gửi)|ngày.*tháng|\bnăm\s+[\d.…]")
_ORG = re.compile(r"hợp tác xã|\bhtx\b|ủy ban|hội đồng|công ty|doanh nghiệp|\bsở\b|\bphòng\b|\bbộ\b|\bban\b|liên minh|liên hiệp|chi nhánh|trường|\bhội\b|\bcục\b|trung tâm|\bđảng\b|\btổ\b|văn phòng")


def is_caps(text):
    letters = [c for c in text if c.isalpha()]
    return len(letters) >= 3 and all(c.isupper() for c in letters)


def can_be_issuer(line):
    return is_caps(line.text) and not _NOT_ISSUER.search(fold(line.text).strip())


def find_phrase(lines, wanted):
    """The line, or the line wrapped over two rows, that carries the phrase."""
    for line in lines:
        if wanted in squash(line.text):
            return [line]
    for a in lines:
        head = squash(a.text)
        if len(head) < 6 or not wanted.startswith(head):
            continue
        for b in lines:
            if 0 < b.y0 - a.y0 < 30 and abs(a.centre - b.centre) < 25 and head + squash(b.text) == wanted:
                return [a, b]
    return []


def runs_of_caps(lines):
    """Consecutive upper-case lines, top to bottom, with no other line or wide gap between them."""
    found, now = [], []
    for line in lines:
        if can_be_issuer(line) and (not now or line.y0 - now[-1].y1 <= 14):
            now.append(line)
            continue
        if now:
            found.append(now)
        now = [line] if can_be_issuer(line) else []
    return found + ([now] if now else [])


def rules_on(page):
    out = []
    for item in page.get_drawings():
        r = item.get("rect")
        if r and r.height < 1.6 and r.width >= 20:
            out.append(Line("", r.x0, r.y0, r.x1, r.y1))
    return out


def rule_below(block, rules, lines):
    """Nearest horizontal rule under a block, wherever Word anchored it (cell, body or header)."""
    best = None
    for rule in rules:
        gap = rule.y0 - block.y1
        overlap = min(rule.x1, block.x1) - max(rule.x0, block.x0)
        if not 0 <= gap <= 25 or overlap < rule.width * 0.5 or rule.width > block.width * 1.6:
            continue
        if any(l.y0 > block.y0 + 2 and block.y1 - 2 < (l.y0 + l.y1) / 2 < rule.y0 and min(l.x1, rule.x1) > max(l.x0, rule.x0) for l in lines):
            continue
        if best is None or rule.y0 < best.y0:
            best = rule
    return best


def find_issuer(lines, nation, rules, layout):
    skip = {id(l) for l in nation}
    rest = [l for l in lines if id(l) not in skip and MOTTO not in squash(l.text)]
    if layout == "two_column_table" and nation:
        top = union(nation)
        left = [l for l in rest if l.x1 <= top.x0 + 10 and l.y0 >= top.y0 - 14]
        blocks = runs_of_caps(left)
        if blocks:
            return blocks[0], "two_column_table"
    scored = []
    for block in runs_of_caps(rest):
        box = union(block)
        org, ruled = bool(_ORG.search(fold(box.text))), rule_below(box, rules, lines) is not None
        if org and (ruled or layout == "single_column"):
            scored.append((not ruled, box.y0, block))
    return (min(scored, key=lambda s: s[:2])[2], "single_column") if scored else ([], layout)


class Report:
    def __init__(self):
        self.findings = []

    def add(self, code, message, rule, line=None, page=1, error=True, **more):
        item = {"code": code, "severity": "error" if error else "warning", "message": message, "rule": RULES.get(rule, rule)}
        if line is not None:
            item.update(page=page, mm={"x": round(line.x0 / MM, 1), "y": round(line.y0 / MM, 1), "w": round(line.width / MM, 1), "h": round((line.y1 - line.y0) / MM, 1)})
            if line.text:
                item["text"] = line.text[:160]
        item.update(more)
        self.findings.append(item)

    def codes(self, severity):
        return list(dict.fromkeys(f["code"] for f in self.findings if f["severity"] == severity))


def cm(points):
    return ("%.1f cm" % (points / MM / 10)).replace(".", ",")


def check_rule(report, name, block, last, rules, lines, error):
    label = "Tiêu ngữ" if name == "motto" else "tên cơ quan"
    rule = rule_below(block, rules, lines)
    if rule is None:
        report.add(name + "-line-not-rendered", "Không thấy đường kẻ ngay dưới %s." % label, name, block, error=error,
                   expected="đường kẻ cách chữ %.1f đến %.1f pt" % GAP)
        return None
    gap, off = rule.y0 - block.y1, rule.centre - block.centre
    if name == "motto":
        diff = abs(rule.width - block.width)
        if diff > 12:  # measured to the last letter; the trailing space Word keeps is about 4 pt
            report.add("motto-line-width", "Kẻ dưới Tiêu ngữ dài %s, dòng chữ dài %s." % (cm(rule.width), cm(block.width)), name, rule,
                       error=error, measured=round(rule.width, 1), expected=round(block.width, 1))
    else:
        # A short last line under a long one is common; the rule may follow either.
        ratios = [rule.width / block.width, rule.width / last.width]
        if not any(RATIO[0] <= r <= RATIO[1] for r in ratios):
            report.add("issuer-line-width", "Kẻ dưới tên cơ quan dài %s, bằng %.0f%% dòng chữ." % (cm(rule.width), ratios[0] * 100), name, rule,
                       error=error, measured=round(ratios[0], 3), expected="1/3 đến 1/2 dòng chữ")
    if not GAP[0] <= gap <= GAP[1]:
        report.add(name + "-line-gap", "Kẻ cách chữ %.1f pt." % gap, name, rule, error=error, measured=round(gap, 1), expected="%.1f đến %.1f pt" % GAP)
    if abs(off) > CENTRE:
        report.add(name + "-line-centre", "Kẻ lệch %s %s so với chữ." % (cm(abs(off)), "sang phải" if off > 0 else "sang trái"), name, rule,
                   error=error, measured=round(off, 1), expected="lệch không quá %.0f pt" % CENTRE)
    return rule


def measure_header(doc, report, doc_kind="admin", layout="two_column_table", accept_old_spelling=True):
    page = doc[0]
    every = page_lines(page)
    lines = [l for l in every if l.y0 < page.rect.height / 4]
    rules = [r for r in rules_on(page) if r.y0 < page.rect.height / 4 + 25]
    nation, motto = find_phrase(lines, NATION), find_phrase(lines, MOTTO)
    out = {"nation": None, "motto": None, "issuer": None, "mottoRule": None, "issuerRule": None, "layout": layout}
    if not nation:
        report.add("nation-text-missing", "Không thấy Quốc hiệu trong 1/4 đầu trang 1.", "nation", page=1)
    else:
        out["nation"] = union(nation)
        if len(nation) > 1:
            report.add("nation-text-wrapped", "Quốc hiệu bị xuống dòng.", "nation", out["nation"], error=False)
    if not motto:
        report.add("motto-text-missing", "Không thấy Tiêu ngữ trong 1/4 đầu trang 1.", "nation", page=1)
    else:
        out["motto"] = union(motto)
        out["mottoRule"] = check_rule(report, "motto", out["motto"], motto[-1], rules, lines, True)
    issuer, out["layout"] = find_issuer(lines, nation or motto, rules, layout)
    must = doc_kind == "admin"
    if issuer:
        out["issuer"], strict = union(issuer), doc_kind in ("admin", "charter")
        widest = max(issuer, key=lambda l: l.width)
        block = Line(out["issuer"].text, widest.x0, out["issuer"].y0, widest.x1, out["issuer"].y1)
        out["issuerRule"] = check_rule(report, "issuer", block, issuer[-1], rules, lines, strict)
        out["issuerLines"] = issuer
        if out["layout"] != layout:
            report.add("issuer-single-column", "Tên cơ quan đặt dọc, không ở cột trái của bảng đầu trang.", "issuer", out["issuer"], error=False)
    elif doc_kind in ("admin", "charter", "state_form"):
        report.add("issuer-text-missing", "Không thấy tên cơ quan ban hành trong 1/4 đầu trang 1." + (
            " Văn bản một cột thì gọi với layout=\"single_column\"; đơn cá nhân hoặc hợp đồng thì chọn doc_kind tương ứng." if must else ""),
            "issuer", page=1, error=must)
    for line in (nation or []) + issuer:
        if new_tone(line.text) != nfc(line.text):
            report.add("old-tone-spelling", "Dấu thanh kiểu cũ: \"%s\", kiểu mới là \"%s\"." % (line.text, new_tone(line.text)), "nation", line, error=not accept_old_spelling)
    return out


def measure_body(doc, report):
    """Left margin and body size as printed, read from full-width text lines, so a PDF alone can fail on them."""
    starts, sizes, first = Counter(), Counter(), {}
    for number, page in enumerate(doc, 1):
        wide = [l for l in page_lines(page) if l.width > page.rect.width * 0.55]
        for line in wide:
            starts[round(line.x0)] += 1
            first.setdefault(("x", round(line.x0)), (number, line))
        for block in page.get_text("dict")["blocks"]:
            for row in block.get("lines", []):
                for span in row["spans"]:
                    middle = (span["bbox"][1] + span["bbox"][3]) / 2
                    line = next((l for l in wide if l.y0 < middle < l.y1), None)
                    if line and span["text"].strip():
                        size = round(span["size"] * 2) / 2
                        sizes[size] += len(span["text"])
                        first.setdefault(("s", size), (number, line))
    if sum(starts.values()) < 5:
        return {"leftMarginMm": None, "bodySizePt": None}  # forms and tables: no running text to judge
    size = sizes.most_common(1)[0][0]
    # The leftmost start that repeats. Where every paragraph is one line only the first-line
    # indent (10 to 12.7 mm) shows, so a start up to margin + indent proves nothing wrong.
    often = max(2, sum(starts.values()) * 0.1)
    left = min([x for x, n in starts.items() if n >= often] or [starts.most_common(1)[0][0]])
    if not 28.5 <= left / MM <= 49:
        number, line = first["x", left]
        report.add("pdf-left-margin", "Chữ thân bài bắt đầu cách mép giấy %.0f mm." % (left / MM), "margin", line, page=number, measured=round(left / MM, 1), expected="30 đến 35 mm")
    if size < 12.8:
        number, line = first["s", size]
        report.add("pdf-body-size", "Thân bài in ra cỡ %g." % size, "body", line, page=number, measured=size, expected="13 đến 14")
    return {"leftMarginMm": round(left / MM, 1), "bodySizePt": size}


# ---------- DOCX text against PDF text ----------
def docx_paragraphs(path):
    from lxml import etree
    with zipfile.ZipFile(path) as z:
        root = etree.fromstring(z.read("word/document.xml"), etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True))
    parts, order = {}, []
    piece = {W + "tab": " ", W + "br": " ", W + "cr": " ", W + "noBreakHyphen": "-", W + "softHyphen": ""}
    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        if el.tag == W + "p":
            parts[el] = []
            order.append(el)
            continue
        if el.tag != W + "t" and el.tag not in piece:
            continue
        owner, hidden = el.getparent(), False
        if el.tag != W + "t" and owner.tag != W + "r":
            continue  # w:tab inside w:tabs is a setting, not a character
        while owner is not None and owner.tag != W + "p":
            hidden = hidden or owner.tag == FALLBACK
            owner = owner.getparent()
        probe = owner
        while probe is not None and not hidden:
            hidden = probe.tag == FALLBACK
            probe = probe.getparent()
        if owner is not None and not hidden and owner in parts:
            parts[owner].append(el.text or "" if el.tag == W + "t" else piece[el.tag])
    return [t for t in (nfc("".join(parts[p]).replace("­", "")) for p in order) if t.strip()]


class Item:
    __slots__ = ("token", "page", "x0", "y0", "x1", "y1")

    def __init__(self, token, page, box):
        self.token, self.page = token, page
        self.x0, self.y0, self.x1, self.y1 = box


def pdf_items(doc):
    out = []
    for number, page in enumerate(doc, 1):
        for word in page_words(page):
            out += [Item(t, number, word[:4]) for t in tokens(word[4].replace("­", ""))]
    return out


def joined(token, items, spare):
    """Rebuild a word that a narrow table cell broke over rows. Only left-over PDF pieces may be used."""
    def follow(last, rest, used):
        if not rest:
            return used
        if len(used) >= 6:
            return None
        for i in by_page[last.page]:
            if i in used or not rest.startswith(i.token) or spare[i.token] <= sum(u.token == i.token for u in used):
                continue
            below = 0 < i.y0 - last.y0 < 25 and min(i.x1, used[0].x1 + 40) > max(i.x0, used[0].x0 - 40)
            beside = abs(i.y0 - last.y0) < 3 and -1 < i.x0 - last.x1 < 1.5
            if below or beside:
                done = follow(i, rest[len(i.token):], used + [i])
                if done:
                    return done
        return None
    by_page = {}
    for i in items:
        if spare[i.token] > 0 and i.token in token:
            by_page.setdefault(i.page, []).append(i)
    for group in by_page.values():
        for first in group:
            if token != first.token and token.startswith(first.token):
                done = follow(first, token[len(first.token):], [first])
                if done:
                    return done
    return None


BOXES = {"☐": 0, "□": 0, "❑": 0, "☑": 1, "☒": 1, "■": 1, "✓": 1, "✔": 1}


def compare_text(docx, doc, report, items):
    paragraphs = docx_paragraphs(docx)
    wanted = [(t, p) for p in paragraphs for t in tokens(p)]
    if len(wanted) < 50:
        report.add("docx-body-too-short", "insufficient DOCX body for proof", "text")
        return
    spare = Counter(i.token for i in items)
    missing = []
    for token, paragraph in wanted:
        if spare[token] > 0:
            spare[token] -= 1
        else:
            missing.append((token, paragraph))
    lost = []
    for token, paragraph in missing:
        pieces = joined(token, items, spare)
        if pieces:
            spare.subtract(p.token for p in pieces)
        else:
            lost.append((token, paragraph))
    if lost:
        shown = [{"token": t, "paragraph": p[:120]} for t, p in lost[:20]]
        report.add("pdf-text-mismatch", "PDF does not reproduce DOCX text; unmatched tokens=%d: %s" % (len(lost), ", ".join(t for t, _ in lost[:12])), "text", missing=shown)
    marks = Counter(BOXES[c] for p in paragraphs for c in p if c in BOXES)
    seen = Counter(BOXES[c] for page in doc for c in page.get_text() if c in BOXES)
    if any(seen[k] < n for k, n in marks.items()):
        report.add("checkbox-not-in-pdf", "Số ô đánh dấu trong PDF (%d) ít hơn trong DOCX (%d): xem lại bằng mắt." % (sum(seen.values()), sum(marks.values())), "text", error=False)


def locate(snippet, items):
    """Where a DOCX paragraph starts in the PDF."""
    words = tokens(snippet)[:6]
    if not words:
        return None
    names = [i.token for i in items]
    for size in range(len(words), min(2, len(words) - 1), -1):
        for at in range(len(names) - size + 1):
            if names[at:at + size] == words[:size]:
                hit = [i for i in items[at:at + size] if i.page == items[at].page and abs(i.y0 - items[at].y0) < 4]
                return items[at].page, Line(snippet, min(i.x0 for i in hit), min(i.y0 for i in hit), max(i.x1 for i in hit), max(i.y1 for i in hit))
    return None


def rule_of(code):
    if "margin" in code:
        return "margin"
    if code == "page-not-A4":
        return code
    if code.startswith("normal-"):
        return "font" if "font" in code else "body"
    if code.startswith("body-"):
        return "body"
    return "issuer" if "issuer" in code else "motto" if "rule" in code or "Shape" in code else "nation"


# ---------- entry points ----------
def render_pages(doc, outdir):
    import fitz
    os.makedirs(outdir, exist_ok=True)
    pages = []
    for i, page in enumerate(doc):
        name = os.path.abspath(os.path.join(outdir, "page-%03d.png" % (i + 1)))
        page.get_pixmap(matrix=fitz.Matrix(1.35, 1.35), alpha=False).save(name)
        with open(name, "rb") as f:
            pages.append({"page": i + 1, "pngPath": name, "sha256": hashlib.sha256(f.read()).hexdigest()})
    return pages


def edge_line(page, code):
    """For a page-wide problem such as a margin: the line of page 1 nearest that edge."""
    lines = page_lines(page)
    if not lines:
        return None
    side = code.split("-")[0]
    pick = {"bottom": lambda l: -l.y1, "left": lambda l: l.x0, "right": lambda l: -l.x1}.get(side, lambda l: l.y0)
    return 1, min(lines, key=pick)


def measure(pdf, docx=None, doc_kind="admin", layout="two_column_table", accept_old_spelling=True, structural=(), outdir=None):
    """Measure one PDF. `structural` holds DOCX audit issues to be placed on a page; `outdir` renders only a clean file."""
    import fitz
    if doc_kind not in DOC_KINDS or layout not in LAYOUTS:
        raise ValueError("doc_kind phải là %s; layout phải là %s." % ("|".join(DOC_KINDS), "|".join(LAYOUTS)))
    doc = fitz.open(pdf)
    if not 1 <= len(doc) <= 200:
        raise ValueError("invalid page count: %d" % len(doc))
    report, items = Report(), pdf_items(doc)
    for issue in structural:
        spot = locate(issue.get("text") or "", items) or edge_line(doc[0], issue["code"])
        report.add(issue["code"], issue.get("message") or issue["code"], rule_of(issue["code"]), spot and spot[1], page=spot[0] if spot else 1,
                   error=issue.get("severity") != "warning", **({k: issue[k] for k in ("text", "measured", "expected") if issue.get(k) is not None}))
    head = measure_header(doc, report, doc_kind, layout, accept_old_spelling)
    body = measure_body(doc, report)
    if docx:
        compare_text(docx, doc, report, items)
    errors = report.codes("error")
    box = lambda l: l.box if l else None
    return {
        "status": "FAIL" if errors else "PASS", "errors": errors, "warnings": report.codes("warning"), "findings": report.findings,
        "docPages": len(doc), "doc_kind": doc_kind, "layout": head["layout"],
        "measurements": {"issuerText": head["issuer"].text if head["issuer"] else None, "issuerBox": box(head["issuer"]), "issuerRule": box(head["issuerRule"]),
                         "issuerLineBoxes": [l.box for l in head.get("issuerLines", [])],
                         "nationBox": box(head["nation"]), "mottoText": head["motto"].text if head["motto"] else None, "mottoBox": box(head["motto"]), "mottoRule": box(head["mottoRule"]), **body},
        "pages": render_pages(doc, outdir) if outdir and not errors else [],
    }
