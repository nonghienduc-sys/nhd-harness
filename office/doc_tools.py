# -*- coding: utf-8 -*-
"""Code mode document tools: edit .docx without Word, view and combine PDF pages.

One JSON request on stdin, one JSON reply on stdout. Word itself never runs here:
page counts come from a PDF exported by office/word_job.ps1.
"""
import base64, copy, csv, io, json, os, re, sys, time, unicodedata

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
MC = "http://schemas.openxmlformats.org/markup-compatibility/2006"
Q = lambda name: "{%s}%s" % (W, name)
FALLBACK = "{%s}Fallback" % MC
XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"
MM = 72 / 25.4
TWIPS_MM = 1440 / 25.4


class ToolError(Exception):
    def __init__(self, code, message, **extra):
        super().__init__(message)
        self.code, self.extra = code, extra


# ---------- PDF ----------
def open_pdf(path):
    import fitz
    try:
        doc = fitz.open(path)
    except Exception as error:
        raise ToolError("PDF_OPEN_FAILED", "Không mở được PDF: %s" % error)
    if doc.needs_pass:
        raise ToolError("PDF_PASSWORD", "PDF có mật khẩu.")
    if doc.page_count < 1:
        raise ToolError("PDF_OPEN_FAILED", "PDF không có trang nào.")
    return doc


def pick_pages(total, p):
    warnings = []
    pages, start, end = p.get("pages"), p.get("start_page"), p.get("end_page")
    if pages not in (None, []):
        if start is not None or end is not None:
            warnings.append("Có cả pages và start_page/end_page: dùng pages.")
        chosen = list(range(1, total + 1)) if pages == "all" else [int(n) for n in pages]
    elif start is not None or end is not None:
        first, last = int(start or 1), int(end if end is not None else (start or total))
        if start is not None and end is None:
            last = total
        if last < first:
            raise ToolError("PDF_PAGE_RANGE", "end_page (%d) nhỏ hơn start_page (%d)." % (last, first), page_count=total)
        chosen = list(range(first, last + 1))
    else:
        chosen = list(range(1, total + 1))
    bad = [n for n in chosen if n < 1 or n > total]
    if bad:
        raise ToolError("PDF_PAGE_RANGE", "Tệp có %d trang, không có trang %s." % (total, ", ".join(map(str, bad[:10]))), page_count=total)
    return list(dict.fromkeys(chosen)), warnings


def crop_rect(page, crop):
    import fitz
    r = page.rect
    if not crop:
        return r
    x, y, w, h = (float(crop.get(k, d)) for k, d in (("x", 0), ("y", 0), ("w", 0), ("h", 0)))
    unit = crop.get("unit") or ("ratio" if max(x, y, w, h) <= 1 else "mm")
    sx, sy = (r.width, r.height) if unit == "ratio" else (MM, MM)
    w, h = w * sx or r.width, h * sy or r.height
    clip = fitz.Rect(r.x0 + x * sx, r.y0 + y * sy, r.x0 + x * sx + w, r.y0 + y * sy + h) & r
    if clip.is_empty or clip.width < 2 or clip.height < 2:
        raise ToolError("PDF_CROP_RANGE", "Vùng crop nằm ngoài trang %.0f x %.0f mm." % (r.width / MM, r.height / MM))
    return clip


def render_page(page, dpi, max_width, fmt, crop):
    import fitz
    clip = crop_rect(page, crop)
    scale = dpi / 72
    if max_width and clip.width * scale > max_width:
        scale = max_width / clip.width
    pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), clip=clip, alpha=False)
    data = pix.tobytes("jpeg", jpg_quality=82) if fmt == "jpeg" else pix.tobytes("png")
    return pix, data, scale * 72


def pdf_pages_view(p):
    doc = open_pdf(p["path"])
    chosen, warnings = pick_pages(doc.page_count, p)
    batch, rest = chosen[:int(p.get("batch", 8))], chosen[int(p.get("batch", 8)):]
    asked_dpi, fmt = float(p.get("dpi") or 110), p.get("format") or "png"
    budget = int(p.get("max_bytes", 4_000_000)) * 3 // 4  # base64 adds a third
    max_width, dpi = int(p.get("max_width") or 1100), asked_dpi
    while True:
        images, size = [], 0
        for number in batch:
            page = doc[number - 1]
            pix, data, real = render_page(page, dpi, max_width, fmt, p.get("crop"))
            size += len(data)
            if size > budget:
                break
            images.append({"page_no": number, "width_mm": round(page.rect.width / MM, 1), "height_mm": round(page.rect.height / MM, 1),
                           "width": pix.width, "height": pix.height, "dpi": round(real), "mimeType": "image/" + fmt, "data": base64.b64encode(data).decode("ascii")})
        if size <= budget:
            break
        # A scan is photo data: JPEG at the same dpi stays far more readable than a small PNG.
        if fmt == "png":
            fmt = "jpeg"
            warnings.append("Ảnh PNG vượt 4 MB nên chuyển sang JPEG.")
        elif dpi > 45:
            dpi, max_width = dpi * 0.8, int(max_width * 0.8)
        else:
            rest, batch = batch[len(images):] + rest, batch[:len(images)]
            break
    if dpi != asked_dpi:
        warnings.append("Đã giảm dpi từ %d xuống %d để ảnh không quá 4 MB." % (asked_dpi, dpi))
    out = {"path": p["path"], "page_count": doc.page_count, "images": images}
    if rest:
        out["next_pages"] = rest
        warnings.append("Còn %d trang: gọi tiếp với pages = next_pages." % len(rest))
    if warnings:
        out["warnings"] = warnings
    return out


def pdf_contact_sheet(p):
    from PIL import Image, ImageDraw
    doc = open_pdf(p["path"])
    chosen, warnings = pick_pages(doc.page_count, p)
    if len(chosen) > 60:
        warnings.append("Chỉ ghép 60 trang đầu.")
        rest, chosen = chosen[60:], chosen[:60]
    else:
        rest = []
    cols, dpi, gap, label = max(1, min(int(p.get("cols") or 4), 12)), float(p.get("dpi") or 60), 8, 14
    cols = min(cols, len(chosen))
    tiles = []
    for number in chosen:
        pix, _, _ = render_page(doc[number - 1], dpi, 0, "png", None)
        tiles.append((number, Image.frombytes("RGB", (pix.width, pix.height), pix.samples)))
    cw, ch = max(t.width for _, t in tiles), max(t.height for _, t in tiles)
    rows = -(-len(tiles) // cols)
    sheet = Image.new("RGB", (cols * (cw + gap) + gap, rows * (ch + gap + label) + gap), (110, 110, 110))
    draw = ImageDraw.Draw(sheet)
    for i, (number, tile) in enumerate(tiles):
        x, y = gap + (i % cols) * (cw + gap), gap + (i // cols) * (ch + gap + label)
        draw.text((x + 2, y), str(number), fill=(255, 255, 255))
        sheet.paste(tile, (x, y + label))
    quality = 85
    while True:
        buf = io.BytesIO()
        sheet.save(buf, "JPEG", quality=quality)
        if buf.tell() <= 3_000_000:
            break
        sheet = sheet.resize((int(sheet.width * 0.8), int(sheet.height * 0.8)))
    out = {"path": p["path"], "page_count": doc.page_count, "pages": chosen, "cols": cols, "rows": rows,
           "images": [{"width": sheet.width, "height": sheet.height, "mimeType": "image/jpeg", "data": base64.b64encode(buf.getvalue()).decode("ascii")}]}
    if rest:
        out["next_pages"] = rest
    if warnings:
        out["warnings"] = warnings
    return out


def pdf_info(p):
    return {"pages": [open_pdf(path).page_count for path in p["paths"]]}


def pdf_merge(p):
    import fitz
    out = fitz.open()
    for path in p["paths"]:
        out.insert_pdf(open_pdf(path))
    out.save(p["out"], garbage=3, deflate=True)
    return {"out": p["out"], "page_count": out.page_count}


def print_scan(p):
    """Pages the printer driver would skip because nothing is on them."""
    doc, blank = open_pdf(p["path"]), []
    for page in doc:
        if min(page.get_pixmap(dpi=72, colorspace="gray", alpha=False).samples) > 245:
            blank.append(page.number + 1)
    return {"page_count": doc.page_count, "blank_pages": blank}


def print_split(p):
    """One PDF per print pass; a page may appear more than once and in any order."""
    import fitz
    for part in p["parts"]:
        os.makedirs(os.path.dirname(part["out"]), exist_ok=True)
        source, out = open_pdf(p["path"]), fitz.open()
        for number in part["pages"]:
            out.insert_pdf(source, from_page=number - 1, to_page=number - 1)
        out.save(part["out"], garbage=3, deflate=True)
    return {"parts": len(p["parts"])}


# ---------- DOCX ----------
def open_docx(path):
    try:
        import docx
    except ImportError:
        raise ToolError("PYTHON_MISSING_LIB", "Python đang dùng thiếu python-docx (%s)." % sys.executable)
    try:
        return docx.Document(path)
    except Exception as error:
        raise ToolError("DOCX_OPEN_FAILED", "Không đọc được .docx: %s. Tệp .doc thì chuyển bằng office_word_job run_macro_steps save_docx." % error)


class Blob:
    """Footnotes and similar parts that python-docx keeps as raw bytes."""
    def __init__(self, part):
        from lxml import etree
        self.part, self.root = part, etree.fromstring(part.blob)

    def save(self):
        from lxml import etree
        self.part._blob = etree.tostring(self.root, xml_declaration=True, encoding="UTF-8", standalone=True)


def text_roots(doc):
    """(root element, blob or None) for the body, headers, footers, footnotes and endnotes."""
    seen = []
    for part in doc.part.package.iter_parts():
        name = str(part.partname)
        if name.endswith(".xml") and re.search(r"/word/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$", name):
            element = getattr(part, "element", None)
            if element is not None:
                seen.append((element, None))
            else:
                blob = Blob(part)
                seen.append((blob.root, blob))
    return seen


def owner_paragraph(node):
    node = node.getparent()
    while node is not None and node.tag != Q("p"):
        node = node.getparent()
    return node


def in_fallback(node):
    return any(a.tag == FALLBACK for a in node.iterancestors())


def pieces(paragraph):
    """Text-bearing nodes of this paragraph only, not of a text box anchored in it."""
    found = []
    for node in paragraph.iter(Q("t"), Q("tab"), Q("br"), Q("cr"), Q("noBreakHyphen")):
        if node.tag == Q("tab") and node.getparent().tag != Q("r"):
            continue  # tab stop definition
        if owner_paragraph(node) is paragraph:
            found.append(node)
    return found


def piece_text(node):
    if node.tag == Q("t"):
        return unicodedata.normalize("NFC", node.text or "")
    return {Q("tab"): "\t", Q("noBreakHyphen"): "-"}.get(node.tag, "\n")


def para_text(paragraph):
    return "".join(piece_text(n) for n in pieces(paragraph))


def set_text(node, value):
    node.text = value
    node.set(XML_SPACE, "preserve")


def put_text(run_children_anchor, value):
    """Write value in a w:t; tabs and line breaks become their own elements."""
    node, parent = run_children_anchor, run_children_anchor.getparent()
    parts = re.split(r"([\t\n])", value)
    set_text(node, parts[0])
    at = node
    for part in parts[1:]:
        if part == "":
            continue
        if part in "\t\n":
            new = parent.makeelement(Q("tab" if part == "\t" else "br"), {})
        else:
            new = parent.makeelement(Q("t"), {})
            set_text(new, part)
        at.addnext(new)
        at = new


def replace_in_paragraph(paragraph, regex, pick):
    nodes = pieces(paragraph)
    texts = [piece_text(n) for n in nodes]
    flat = "".join(texts)
    hits = list(regex.finditer(flat.replace("\u00a0", " ")))
    if not hits:
        return []
    starts, pos = [], 0
    for t in texts:
        starts.append(pos)
        pos += len(t)
    done = []
    for hit in reversed(hits):
        a, b = hit.span()
        index, value = pick(hit)
        first = True
        touched = [i for i, t in enumerate(texts) if starts[i] < b and starts[i] + len(t) > a]
        for i in touched:
            node, s = nodes[i], starts[i]
            lo, hi = max(a, s) - s, min(b, s + len(texts[i])) - s
            if node.tag != Q("t"):  # a tab or break inside the phrase
                new = node.makeelement(Q("t"), {})
                set_text(new, "")
                node.getparent().replace(node, new)
                node = nodes[i] = new
            # Hits run right to left, so the text left of this hit is still the original.
            current = node.text or ""
            if texts[i] != current and unicodedata.normalize("NFC", current) == texts[i]:
                current = texts[i]
            tail = current[hi:] if len(current) >= hi else ""
            put_text(node, current[:lo] + (value if first else "") + tail)
            first = False
        done.append(index)
    return done


def compile_pairs(pairs, match_case, whole_word):
    order = sorted(range(len(pairs)), key=lambda i: -len(pairs[i]["find"]))
    body = "|".join("(?P<p%d>%s)" % (i, re.escape(unicodedata.normalize("NFC", pairs[i]["find"]).replace("\u00a0", " "))) for i in order)
    if whole_word:
        body = r"(?<!\w)(?:%s)(?!\w)" % body
    return re.compile(body, 0 if match_case else re.IGNORECASE)


def replace_all(doc, pairs, match_case=True, whole_word=False):
    for pair in pairs:
        if not pair.get("find"):
            raise ToolError("REPLACE_EMPTY_FIND", "find không được rỗng.")
    regex = compile_pairs(pairs, match_case, whole_word)
    counts = [0] * len(pairs)

    def pick(hit):
        index = int(hit.lastgroup[1:])
        return index, unicodedata.normalize("NFC", str(pairs[index].get("replace", "")))

    for root, blob in text_roots(doc):
        changed = False
        for paragraph in list(root.iter(Q("p"))):
            done = replace_in_paragraph(paragraph, regex, pick)
            changed = changed or bool(done)
            # Word stores a text box twice (Choice and Fallback): change both, count one.
            if not in_fallback(paragraph):
                for index in done:
                    counts[index] += 1
        if changed and blob:
            blob.save()
    return counts


def shape_count(doc):
    total = 0
    for root, _ in text_roots(doc):
        total += sum(1 for tag in ("drawing", "pict") for node in root.iter(Q(tag)) if not in_fallback(node))
    return total


def docx_info(p):
    return {"files": [{"shapes": shape_count(open_docx(path))} for path in p["paths"]]}


def docx_replace(p):
    doc = open_docx(p["path"])
    shapes = shape_count(doc)
    counts = replace_all(doc, p["pairs"], p.get("match_case", True), p.get("whole_word", False))
    report = [{"find": pair["find"], "count": n} for pair, n in zip(p["pairs"], counts)]
    missing = [item["find"] for item in report if not item["count"]]
    if missing:
        raise ToolError("REPLACE_NOT_FOUND", "Không thấy: %s. Chưa ghi tệp nào." % "; ".join('"%s"' % m for m in missing), not_found=missing, replaced=report)
    doc.save(p["out"])
    return {"out": p["out"], "replaced": report, "total": sum(counts), "shapes_before": shapes, "shapes_after": shape_count(open_docx(p["out"]))}


def fold(text):
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", text)).strip().casefold()


NOTE = re.compile(r"^\(.*\)$|^\(?\s*(ký|đã ký|chữ ký)", re.I)


def fresh_paragraph(model, text):
    new = copy.deepcopy(model)
    for child in list(new):
        if child.tag != Q("pPr"):
            new.remove(child)
    run = new.makeelement(Q("r"), {})
    old = next((r for r in model.iter(Q("r")) if owner_paragraph(r) is model and r.find(Q("t")) is not None), None)
    if old is not None and old.find(Q("rPr")) is not None:
        run.append(copy.deepcopy(old.find(Q("rPr"))))
    node = run.makeelement(Q("t"), {})
    set_text(node, text)
    run.append(node)
    new.append(run)
    return new


def write_line(paragraph, model, text):
    """Put text in an existing line, keeping its own run format when it has one."""
    nodes = [n for n in pieces(paragraph)]
    texts = [n for n in nodes if n.tag == Q("t")]
    if texts:
        # Leading breaks in the same paragraph are the room left for the signature: keep them.
        first = next((n for n in texts if (n.text or "").strip()), texts[-1])
        set_text(first, text)
        for node in nodes[nodes.index(first) + 1:]:
            node.getparent().remove(node)
        return paragraph
    new = fresh_paragraph(model, text)
    if paragraph.find(Q("pPr")) is not None:
        if new.find(Q("pPr")) is not None:
            new.remove(new.find(Q("pPr")))
        new.insert(0, copy.deepcopy(paragraph.find(Q("pPr"))))
    paragraph.getparent().replace(paragraph, new)
    return new


def docx_fill_signature(p):
    doc = open_docx(p["path"])
    body = doc.element.body
    report, missing, used = [], [], []
    for slot in p["slots"]:
        want = fold(slot["label"])
        paragraphs = [x for x in body.iter(Q("p")) if not in_fallback(x)]
        hits = [x for x in paragraphs if want in fold(para_text(x)) and len(fold(para_text(x))) <= len(want) + 40 and not any(x is u for u in used)]
        exact = [x for x in hits if fold(para_text(x)).strip(" .:") == want.strip(" .:")]
        hits = exact or hits
        if not hits:
            missing.append(slot["label"])
            continue
        label = hits[-1]  # the signature block is at the end; the same title may open the document
        used.append(label)
        cell = label.getparent()
        below = [x for x in label.itersiblings() if x.tag == Q("p")] if cell.tag == Q("tc") else []
        if cell.tag != Q("tc"):
            for x in label.itersiblings():
                if x.tag != Q("p") or len(below) >= 10:
                    break
                below.append(x)
                if para_text(x).strip() and not NOTE.match(para_text(x).strip()):
                    break
        elif not any(para_text(x).strip() and not NOTE.match(para_text(x).strip()) for x in below) and len(below) < 3:
            # Title in one row, name in a lower row of the same column.
            row = cell.getparent()
            column = [c for c in row if c.tag == Q("tc")].index(cell)
            for lower in row.itersiblings(Q("tr")):
                cells = [c for c in lower if c.tag == Q("tc")]
                if column < len(cells):
                    below = below + [x for x in cells[column] if x.tag == Q("p")]
        named = [x for x in below if para_text(x).strip() and not NOTE.match(para_text(x).strip())]
        blanks = [x for x in below if not para_text(x).strip()]
        before = ""
        if named:
            target = named[-1]
            before = para_text(target).strip()
            write_line(target, label, slot["name"])
        elif len(blanks) >= 3 or (blanks and blanks[-1].getparent() is not label.getparent()):
            write_line(blanks[-1], label, slot["name"])
        else:
            at = below[-1] if below else label
            for _ in range(4 - len(blanks)):  # room for the signature
                empty = fresh_paragraph(label, "")
                at.addnext(empty)
                at = empty
            at.addnext(fresh_paragraph(label, slot["name"]))
        item = {"label": slot["label"], "name": slot["name"]}
        if before:
            item["was"] = before
        report.append(item)
    if missing:
        raise ToolError("SIGNATURE_NOT_FOUND", "Không thấy khối ký: %s. Chưa ghi tệp nào." % "; ".join(missing), not_found=missing)
    doc.save(p["out"])
    return {"out": p["out"], "filled": report}


PPR_ORDER = ["pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr", "widowControl", "numPr", "suppressLineNumbers", "pBdr", "shd", "tabs",
             "suppressAutoHyphens", "kinsoku", "wordWrap", "overflowPunct", "topLinePunct", "autoSpaceDE", "autoSpaceDN", "bidi", "adjustRightInd",
             "snapToGrid", "spacing", "ind", "contextualSpacing", "mirrorIndents", "suppressOverlap", "jc", "textDirection", "textAlignment",
             "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr", "pPrChange"]


def ppr_child(paragraph, name):
    """Get or create a pPr child in schema order; Word rejects files with a wrong order."""
    ppr = paragraph.find(Q("pPr"))
    if ppr is None:
        ppr = paragraph.makeelement(Q("pPr"), {})
        paragraph.insert(0, ppr)
    node = ppr.find(Q(name))
    if node is None:
        node = ppr.makeelement(Q(name), {})
        rank = PPR_ORDER.index(name)
        at = 0
        for i, child in enumerate(ppr):
            tag = child.tag.split("}")[1]
            if tag in PPR_ORDER and PPR_ORDER.index(tag) < rank:
                at = i + 1
        ppr.insert(at, node)
    return node


def turn_on(paragraph, *names):
    for name in names:
        node = ppr_child(paragraph, name)
        node.attrib.pop(Q("val"), None)


def block_text(block):
    return "\n".join(para_text(x) for x in block.iter(Q("p")) if not in_fallback(x))


def docx_keep_together(p):
    doc = open_docx(p["path"])
    blocks = [b for b in doc.element.body if b.tag in (Q("p"), Q("tbl"))]
    texts = [fold(block_text(b)) for b in blocks]
    if p.get("from_text"):
        a = next((i for i, t in enumerate(texts) if fold(p["from_text"]) in t), None)
        if a is None:
            raise ToolError("TEXT_NOT_FOUND", "Không thấy from_text.", not_found=[p["from_text"]])
        b = a if not p.get("to_text") else next((i for i in range(a, len(blocks)) if fold(p["to_text"]) in texts[i]), None)
        if b is None:
            raise ToolError("TEXT_NOT_FOUND", "Không thấy to_text sau from_text.", not_found=[p["to_text"]])
    else:
        a = next((i for i in range(len(blocks) - 1, -1, -1) if re.search(r"(^|\n| )nơi nhận\s*:?", texts[i])), None)
        if a is None:
            titles = r"giám đốc|chủ tịch|tổ trưởng|trưởng ban|người lập|người làm đơn|đại diện|bên [ab]\b|thư ký|chủ tọa"
            a = next((i for i in range(len(blocks) - 1, -1, -1) if blocks[i].tag == Q("tbl") and re.search(titles, texts[i])), None)
        if a is None:
            raise ToolError("SIGNATURE_NOT_FOUND", "Không thấy khối ký (Nơi nhận hoặc bảng ký). Dùng from_text và to_text.")
        b = a
        if blocks[a].tag == Q("p"):
            for i in range(a + 1, min(len(blocks), a + 20)):
                if blocks[i].find(".//" + Q("br") + "[@" + Q("type") + "='page']") is not None or re.match(r"phụ lục|mẫu số", texts[i]):
                    break
                if texts[i]:
                    b = i
    for i in range(a, b + 1):
        block, last = blocks[i], i == b
        if block.tag == Q("p"):
            turn_on(block, "keepLines", *([] if last else ["keepNext"]))
            continue
        rows = block.findall(Q("tr"))
        for n, row in enumerate(rows):
            trpr = row.find(Q("trPr"))
            if trpr is None:
                trpr = row.makeelement(Q("trPr"), {})
                at = sum(1 for c in row if c.tag in (Q("tblPrEx"),))
                row.insert(at, trpr)
            if trpr.find(Q("cantSplit")) is None:
                trpr.insert(0, trpr.makeelement(Q("cantSplit"), {}))
            for x in row.iter(Q("p")):
                turn_on(x, "keepLines", *([] if last and n == len(rows) - 1 else ["keepNext"]))
    # Bring at least two body lines along. keepNext alone (no keepLines) lets Word split a long
    # paragraph and carry its last two lines; a one-line paragraph needs the one above it too.
    lines, i, tied = 0, a - 1, 0
    while i >= 0 and lines < 2 and blocks[i].tag == Q("p") and tied < 6:
        if blocks[i].find(Q("pPr") + "/" + Q("sectPr")) is not None:
            break
        turn_on(blocks[i], "keepNext", "widowControl")
        if texts[i]:
            lines += 2 if len(texts[i]) > 170 else 1
        tied += 1
        i -= 1
    doc.save(p["out"])
    return {"out": p["out"], "from": block_text(blocks[a]).strip()[:80], "to": block_text(blocks[b]).strip()[-80:], "blocks": b - a + 1, "body_lines_kept": lines}


# ---------- fit ----------
def style_table(doc):
    root = doc.styles.element
    styles = {s.get(Q("styleId")): s for s in root.iter(Q("style"))}
    default = next((s.get(Q("styleId")) for s in root.iter(Q("style")) if s.get(Q("type")) == "paragraph" and s.get(Q("default")) in ("1", "true")), None)
    base = root.find("%s/%s/%s/%s" % (Q("docDefaults"), Q("rPrDefault"), Q("rPr"), Q("sz")))
    return styles, default, int(base.get(Q("val"))) if base is not None else 20


def style_lookup(styles, style_id, path):
    seen = set()
    while style_id in styles and style_id not in seen:
        seen.add(style_id)
        node = styles[style_id].find(path)
        if node is not None:
            return node
        based = styles[style_id].find(Q("basedOn"))
        style_id = based.get(Q("val")) if based is not None else None
    return None


def run_size(run, paragraph, table):
    styles, default, base = table
    own = run.find(Q("rPr") + "/" + Q("sz"))
    if own is not None:
        return int(float(own.get(Q("val"))))
    rstyle = run.find(Q("rPr") + "/" + Q("rStyle"))
    for style_id in ([rstyle.get(Q("val"))] if rstyle is not None else []) + [para_style(paragraph, default)]:
        node = style_lookup(styles, style_id, Q("rPr") + "/" + Q("sz"))
        if node is not None:
            return int(float(node.get(Q("val"))))
    return base


def para_style(paragraph, default):
    node = paragraph.find(Q("pPr") + "/" + Q("pStyle"))
    return node.get(Q("val")) if node is not None else default


def body_runs(doc, table):
    """(paragraph, run, half-point size) for visible text of the main document."""
    for paragraph in doc.element.body.iter(Q("p")):
        for run in paragraph.iter(Q("r")):
            if owner_paragraph(run) is paragraph and any((t.text or "").strip() for t in run.findall(Q("t"))):
                yield paragraph, run, run_size(run, paragraph, table)


def body_size(doc, table):
    weight = {}
    for paragraph, run, size in body_runs(doc, table):
        weight[size] = weight.get(size, 0) + sum(len(t.text or "") for t in run.findall(Q("t")))
    return max(weight, key=weight.get) if weight else table[2]


def spacing_values(paragraph, table):
    styles, default, _ = table
    found = {}
    own = paragraph.find(Q("pPr") + "/" + Q("spacing"))
    style = style_lookup(styles, para_style(paragraph, default), Q("pPr") + "/" + Q("spacing"))
    for node in (style, own):
        if node is not None:
            for key in ("before", "after", "line", "lineRule"):
                if node.get(Q(key)) is not None:
                    found[key] = node.get(Q(key))
    return found


def tighten(doc, table, gap, line):
    """gap: share of paragraph spacing kept (never below 6 pt where there was 6 pt); line: cap in 240ths."""
    for paragraph in doc.element.body.iter(Q("p")):
        have = spacing_values(paragraph, table)
        want = {}
        for key in ("before", "after"):
            value = int(float(have.get(key, 0)))
            floor = 120 if key == "after" or int(float(have.get("after", 0))) < 120 else 0
            if value > floor:
                want[key] = max(floor, int(value * gap))
        if have.get("lineRule", "auto") == "auto" and int(float(have.get("line", 240))) > line:
            want["line"] = line
            want["lineRule"] = "auto"
        if want:
            node = ppr_child(paragraph, "spacing")
            for key, value in want.items():
                node.set(Q(key), str(value))


def set_margins(doc, share):
    """Move each margin toward the smallest value Decree 30 allows; never widen."""
    least = {"top": 20, "bottom": 20, "left": 30, "right": 15}
    changed = []
    for node in doc.element.body.iter(Q("pgMar")):
        for key, mm in least.items():
            now = int(float(node.get(Q(key), "0")))
            low = round(mm * TWIPS_MM)
            if now > low:
                node.set(Q(key), str(round(now - (now - low) * share)))
                changed.append(key)
    return changed


def set_font(doc, table, old, new):
    for _, run, size in list(body_runs(doc, table)):
        if size == old:
            rpr = run.find(Q("rPr"))
            if rpr is None:
                rpr = run.makeelement(Q("rPr"), {})
                run.insert(0, rpr)
            for name in ("sz", "szCs"):
                node = rpr.find(Q(name))
                if node is None:
                    node = rpr.makeelement(Q(name), {})
                    follow = [c for c in rpr if c.tag.split("}")[1] in ("szCs", "highlight", "u", "effect", "bdr", "shd", "fitText", "vertAlign", "rtl", "cs", "em", "lang", "eastAsianLayout", "specVanish", "oMath", "rPrChange")]
                    if follow:
                        follow[0].addprevious(node)
                    else:
                        rpr.append(node)
                node.set(Q("val"), str(new))


def docx_fit_candidates(p):
    """Writes the document at each tightening level, mildest first; Word measures them in one go."""
    steps, low = p.get("steps") or ["spacing", "margins", "font"], round(float(p.get("min_font_pt") or 13) * 2)
    probe = open_docx(p["path"])
    table = style_table(probe)
    size = body_size(probe, table)
    plan = [("none", "giữ nguyên", [])]
    done = []
    for step in steps:
        if step == "spacing":
            for label, gap, line in (("giãn dòng ≤ 1,15; khoảng đoạn 70%", .7, 276), ("giãn dòng ≤ 1,08; khoảng đoạn 50%", .5, 259), ("giãn dòng đơn; khoảng đoạn tối thiểu 6 pt", .3, 240)):
                plan.append((step, label, done + [("s", gap, line)]))
            done = plan[-1][2]
        elif step == "margins":
            for label, share in (("lề thu một nửa", .5), ("lề nhỏ nhất theo NĐ 30 (20, 20, 30, 15 mm)", 1)):
                plan.append((step, label, done + [("m", share)]))
            done = plan[-1][2]
        elif step == "font":
            for half in range(size - 1, low - 1, -1):
                plan.append((step, "cỡ chữ thân bài %s pt" % ("%g" % (half / 2)), done + [("f", half)]))
            if plan[-1][0] == "font":
                done = plan[-1][2]
    out = []
    for i, (step, label, ops) in enumerate(plan):
        doc = open_docx(p["path"])
        table = style_table(doc)
        for op in ops:
            if op[0] == "s": tighten(doc, table, op[1], op[2])
            elif op[0] == "m": set_margins(doc, op[1])
            else: set_font(doc, table, size, op[1])
        target = os.path.join(p["work_dir"], "fit_%02d.docx" % i)
        doc.save(target)
        font = next((op[1] for op in reversed(ops) if op[0] == "f"), size)
        out.append({"path": target, "step": step, "label": label, "font_pt": font / 2, "shapes": shape_count(doc)})
    return {"candidates": out, "body_font_pt": size / 2}


# ---------- mail merge ----------
FIELD = re.compile(r"\{\{\s*([^{}]+?)\s*\}\}|«\s*([^«»]+?)\s*»")


def safe_name(text):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "-", unicodedata.normalize("NFC", text)).strip(" .")
    if re.match(r"^(con|prn|aux|nul|com\d|lpt\d)(\.|$)", name, re.I):
        name = "_" + name
    return name[:150].rstrip(" .")


def free_path(path):
    stem, ext = os.path.splitext(path)
    n, out = 2, path
    while os.path.exists(out):
        out = "%s_v%d%s" % (stem, n, ext)
        n += 1
    return out


def docx_mail_merge(p):
    rows = p.get("rows")
    if not rows:
        with open(p["csv"], encoding="utf-8-sig", newline="") as handle:
            sample = handle.read(4096)
            handle.seek(0)
            delimiter = max(",;\t", key=sample.split("\n")[0].count)
            rows = [dict(r) for r in csv.DictReader(handle, delimiter=delimiter)]
    if not rows:
        raise ToolError("MERGE_NO_ROWS", "Danh sách rỗng.")
    probe = open_docx(p["template"])
    fields = set()
    for root, _ in text_roots(probe):
        for paragraph in root.iter(Q("p")):
            for hit in FIELD.finditer(para_text(paragraph)):
                fields.add(unicodedata.normalize("NFC", hit.group(1) or hit.group(2)))
    if not fields:
        raise ToolError("MERGE_NO_FIELDS", "Mẫu không có trường {{ten}} hoặc «ten» nào.")
    norm = [{unicodedata.normalize("NFC", str(k)).strip(): "" if v is None else str(v) for k, v in r.items() if k is not None} for r in rows]
    for i, row in enumerate(norm):
        lack = sorted(f for f in fields if f not in row)
        if lack:
            raise ToolError("MERGE_MISSING_FIELD", "Dòng %d thiếu: %s. Chưa ghi tệp nào." % (i + 1, ", ".join(lack)), missing=lack, fields=sorted(fields))
    pattern = p.get("name_pattern") or os.path.splitext(os.path.basename(p["template"]))[0] + " {{stt}}"

    def file_name(row, i):
        data = dict({"stt": "%02d" % (i + 1)}, **row)
        def one(hit):
            key = next(g for g in hit.groups() if g)
            if key not in data:
                raise ToolError("MERGE_MISSING_FIELD", "name_pattern dùng trường không có: %s." % key, missing=[key])
            return data[key]
        name = re.sub(r"\{\{\s*([^{}]+?)\s*\}\}|«\s*([^«»]+?)\s*»|\{\s*([^{}]+?)\s*\}", one, unicodedata.normalize("NFC", pattern))
        name = safe_name(re.sub(r"\.docx$", "", name, flags=re.I))
        if not name:
            raise ToolError("MERGE_BAD_NAME", "Dòng %d cho tên tệp rỗng." % (i + 1))
        return name + ".docx"

    names = [file_name(row, i) for i, row in enumerate(norm)]
    os.makedirs(p["out_dir"], exist_ok=True)
    files = []
    for row, name in zip(norm, names):
        doc = open_docx(p["template"])
        for root, blob in text_roots(doc):
            changed = False
            for paragraph in list(root.iter(Q("p"))):
                changed = bool(replace_in_paragraph(paragraph, FIELD, lambda hit: (0, row[unicodedata.normalize("NFC", hit.group(1) or hit.group(2))]))) or changed
            if changed and blob:
                blob.save()
        target = free_path(os.path.join(p["out_dir"], name))
        doc.save(target)
        files.append(target)
    return {"files": files, "count": len(files), "fields": sorted(fields)}


# ---------- administrative release gate ----------
def admin_release_measure(p):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import admin_geometry
    try:
        return admin_geometry.measure(p["pdf"], p.get("docx"), p.get("doc_kind", "admin"), p.get("layout", "two_column_table"),
                                      p.get("accept_old_spelling", True), p.get("structural") or (), p.get("outdir"))
    except ValueError as error:
        raise ToolError("ADMIN_MEASURE_INPUT", str(error))



# ---------- Sửa kiểu đối chiếu (0.36.0) ----------
LY_DO_BO = re.compile(r"trùng|lặp|trái|mâu thuẫn|không (?:còn )?(?:áp dụng|phù hợp|cần|đúng)|sai|thừa|hết hiệu lực|bỏ vì|vì|do ", re.I)
HEADING_P = re.compile(r"^\s*(Điều\s+\d+[a-zđ]?\s*[.:]|Chương\s+[IVXLCDM\d]+\b|CHƯƠNG\s+[IVXLCDM\d]+\b|Mục\s+\d+\b|MỤC\s+\d+\b|PHỤ LỤC\b|Phụ lục\s+[IVXLCDM\d]+\b)", re.U)
CHO_DIEN = re.compile(r"\[\[(.*?)\]\]|…{2,}|\.{4,}")


def body_paragraphs(doc):
    out = []
    for p in doc.element.body.iter(Q("p")):
        if in_fallback(p):
            continue
        if any(a.tag == Q("txbxContent") for a in p.iterancestors()):
            continue
        out.append(p)
    return out


def para_runs(paragraph):
    return [r for r in paragraph.iter(Q("r")) if owner_paragraph(r) is paragraph and not in_fallback(r)]


def run_text(run):
    return "".join(piece_text(n) for n in run.iter(Q("t"), Q("tab"), Q("br"), Q("cr"), Q("noBreakHyphen")) if n.getparent() is run)


def trim_run(run, lo, hi):
    """Giữ ký tự [lo, hi) của một run, giữ rPr."""
    pos = 0
    for node in [n for n in list(run) if n.tag in (Q("t"), Q("tab"), Q("br"), Q("cr"), Q("noBreakHyphen"))]:
        text = piece_text(node)
        a, b = pos, pos + len(text)
        pos = b
        keep_lo, keep_hi = max(a, lo), min(b, hi)
        if keep_hi <= keep_lo:
            run.remove(node)
        elif node.tag == Q("t") and (keep_lo > a or keep_hi < b):
            set_text(node, text[keep_lo - a:keep_hi - a])


def split_at(paragraph, offset):
    """Tách run chứa vị trí offset để offset rơi đúng ranh giới run."""
    pos = 0
    for run in para_runs(paragraph):
        t = run_text(run)
        if pos < offset < pos + len(t):
            if any(ch.tag not in (Q("rPr"), Q("t"), Q("tab"), Q("br"), Q("cr"), Q("noBreakHyphen")) for ch in run):
                raise ToolError("DOI_CHIEU_RUN", "Chỗ cần sửa cắt ngang một hình hoặc trường (field): chọn cụm chữ khác.")
            twin = copy.deepcopy(run)
            trim_run(run, 0, offset - pos)
            trim_run(twin, offset - pos, len(t))
            run.addnext(twin)
            return
        pos += len(t)


def runs_between(paragraph, a, b):
    split_at(paragraph, a)
    split_at(paragraph, b)
    out, pos = [], 0
    for run in para_runs(paragraph):
        t = run_text(run)
        if pos >= a and pos + len(t) <= b and t:
            out.append(run)
        pos += len(t)
    return out


def set_rpr(run, *pairs):
    rpr = run.find(Q("rPr"))
    if rpr is None:
        rpr = run.makeelement(Q("rPr"), {})
        run.insert(0, rpr)
    for name, val in pairs:
        old = rpr.find(Q(name))
        if old is not None:
            rpr.remove(old)
        el = rpr.makeelement(Q(name), {Q("val"): val} if val is not None else {})
        rpr.append(el)
    return run


def new_runs(model_run, text, mark):
    """Run mới theo định dạng model_run; mark=True thì tô vàng, chỗ cần điền tô xanh lá."""
    out = []
    pos = 0
    parts = []
    for m in CHO_DIEN.finditer(text):
        if m.start() > pos:
            parts.append((text[pos:m.start()], False))
        parts.append((m.group(1) if m.group(1) is not None else m.group(0), True))
        pos = m.end()
    if pos < len(text):
        parts.append((text[pos:], False))
    for chunk, fill in parts:
        if not chunk:
            continue
        run = model_run.makeelement(Q("r"), {})
        rpr = model_run.find(Q("rPr")) if model_run is not None else None
        if rpr is not None:
            rp = copy.deepcopy(rpr)
            for name in ("strike", "dstrike", "color", "highlight", "shd"):
                for el in rp.findall(Q(name)):
                    rp.remove(el)
            run.append(rp)
        t = run.makeelement(Q("t"), {})
        run.append(t)
        put_text(t, chunk)
        if mark:
            set_rpr(run, ("highlight", "green" if fill else "yellow"))
        out.append(run)
    return out


def fresh_para_after(anchor, model, runs):
    p = anchor.makeelement(Q("p"), {})
    ppr = model.find(Q("pPr"))
    if ppr is not None:
        p.append(copy.deepcopy(ppr))
    for r in runs:
        p.append(r)
    anchor.addnext(p)
    return p


def vi_tri(paras, index):
    for k in range(index, -1, -1):
        t = para_text(paras[k]).strip()
        if HEADING_P.match(t):
            return t[:80]
    return "Đoạn %d" % (index + 1)


def plan_doi_chieu(paras, items):
    texts = [para_text(p) for p in paras]
    folded = [fold(t) for t in texts]
    plan, chan = [], []
    for n, it in enumerate(items, 1):
        name = "S%d" % n
        ly_do = (it.get("ly_do") or "").strip()
        thay = unicodedata.normalize("NFC", it.get("thay") or "")
        xoa = not thay.strip()
        if len(ly_do) < 8:
            chan.append({"sua": name, "ly_do": "Thiếu ly_do hoặc ly_do quá chung (mỗi chỗ sửa phải có lý do riêng)."})
        if it.get("tu_doan"):
            want = fold(it["tu_doan"])
            starts = [k for k, t in enumerate(folded) if t.startswith(want)]
            if not starts:
                chan.append({"sua": name, "ly_do": "Không thấy đoạn bắt đầu bằng \"%s\"." % it["tu_doan"]})
                continue
            i = starts[int(it.get("lan", 1)) - 1] if len(starts) >= int(it.get("lan", 1)) else starts[0]
            j = i
            if it.get("den_doan"):
                end = fold(it["den_doan"])
                ends = [k for k in range(i, len(folded)) if folded[k].startswith(end)]
                if not ends:
                    chan.append({"sua": name, "ly_do": "Không thấy đoạn kết thúc \"%s\" sau \"%s\"." % (it["den_doan"], it["tu_doan"])})
                    continue
                j = ends[0]
            so_doan = j - i + 1
            ca_dieu = bool(re.match(r"^\s*Điều\s+\d+", texts[i])) and (j + 1 >= len(texts) or HEADING_P.match(texts[j + 1]) or fold(texts[j + 1]).startswith("nơi nhận"))
            if ca_dieu or so_doan > 3:
                if len(ly_do) < 20:
                    chan.append({"sua": name, "ly_do": "Gạch %s mà lý do không riêng (cần ly_do cụ thể, từ 20 ký tự)." % ("cả một Điều" if ca_dieu else "%d đoạn liền" % so_doan)})
            if xoa and not it.get("chuyen_toi") and not LY_DO_BO.search(ly_do):
                chan.append({"sua": name, "ly_do": "Xóa mà không có chuyen_toi (ý dời đi đâu) và ly_do không nói vì sao bỏ (trùng, trái luật, không áp dụng...)."})
            plan.append({"sua": name, "kieu": "doan", "i": i, "j": j, "goc": "\n".join(texts[i:j + 1]), "thay": thay, "it": it, "vi_tri": vi_tri(paras, i), "ca_dieu": bool(ca_dieu)})
            continue
        tim = unicodedata.normalize("NFC", it.get("tim") or "")
        if not tim.strip():
            chan.append({"sua": name, "ly_do": "Cần tim (cụm chữ trong một đoạn) hoặc tu_doan/den_doan."})
            continue
        hits = []
        for k, t in enumerate(texts):
            at = t.replace("\u00a0", " ").find(tim.replace("\u00a0", " "))
            while at >= 0:
                hits.append((k, at))
                at = t.replace("\u00a0", " ").find(tim.replace("\u00a0", " "), at + 1)
        if not hits:
            chan.append({"sua": name, "ly_do": "Không thấy \"%s\" (cụm phải nằm trọn trong một đoạn)." % tim[:80]})
            continue
        lan = it.get("lan")
        if len(hits) > 1 and not lan:
            chan.append({"sua": name, "ly_do": "\"%s\" có %d chỗ: thêm lan (1..%d)." % (tim[:60], len(hits), len(hits))})
            continue
        k, at = hits[int(lan or 1) - 1] if int(lan or 1) <= len(hits) else hits[0]
        ca_doan = tim.strip() == texts[k].strip()
        if xoa and not it.get("chuyen_toi") and not LY_DO_BO.search(ly_do):
            chan.append({"sua": name, "ly_do": "Xóa mà không có chuyen_toi và ly_do không nói vì sao bỏ."})
        if ca_doan and HEADING_P.match(texts[k]) and xoa:
            chan.append({"sua": name, "ly_do": "Xóa tiêu đề Điều mà không xóa nội dung: dùng tu_doan/den_doan cho cả Điều."})
        plan.append({"sua": name, "kieu": "cum", "i": k, "j": k, "a": at, "b": at + len(tim), "goc": tim, "thay": thay, "it": it, "vi_tri": vi_tri(paras, k)})
    # Không cho hai chỗ sửa chồng nhau.
    for x in plan:
        for y in plan:
            if x is y or x["sua"] > y["sua"]:
                continue
            if x["i"] <= y["j"] and y["i"] <= x["j"] and (x["kieu"] == "doan" or y["kieu"] == "doan" or (x["a"] < y["b"] and y["a"] < x["b"])):
                chan.append({"sua": "%s,%s" % (x["sua"], y["sua"]), "ly_do": "Hai chỗ sửa chồng lên nhau."})
    return plan, chan


def note_of(step):
    it = step["it"]
    parts = ["[%s] Lý do: %s" % (step["sua"], it.get("ly_do", "").strip())]
    if it.get("can_cu"):
        parts.append("Căn cứ: %s" % it["can_cu"])
    if it.get("chuyen_toi"):
        parts.append("Chuyển tới: %s" % it["chuyen_toi"])
    return ". ".join(parts)


def apply_doi_chieu(doc, plan, mark):
    from docx.text.run import Run
    from docx.text.paragraph import Paragraph
    paras = body_paragraphs(doc)
    notes = []
    # Sửa từ cuối lên đầu để vị trí phía trước không đổi.
    for step in sorted(plan, key=lambda s: (s["i"], s.get("a", 0)), reverse=True):
        thay = step["thay"]
        if step["kieu"] == "cum":
            para = paras[step["i"]]
            old = runs_between(para, step["a"], step["b"])
            model = old[0] if old else None
            add = new_runs(model, thay if mark else CHO_DIEN.sub(lambda m: m.group(1) if m.group(1) is not None else m.group(0), thay), mark)
            if mark:
                for r in old:
                    set_rpr(r, ("strike", None), ("color", "FF0000"))
                anchor = old[-1]
                for r in add:
                    anchor.addnext(r)
                    anchor = r
                first, last = old[0], (add[-1] if add else old[-1])
                notes.append((first, last, step, para))
            else:
                anchor = old[0].getprevious() if old else None
                parent = old[0].getparent()
                idx = list(parent).index(old[0])
                for r in old:
                    parent.remove(r)
                for n, r in enumerate(add):
                    parent.insert(idx + n, r)
        else:
            block = paras[step["i"]:step["j"] + 1]
            model_run = next((r for r in para_runs(block[0]) if run_text(r)), None)
            if mark:
                for p in block:
                    for r in para_runs(p):
                        set_rpr(r, ("strike", None), ("color", "FF0000"))
                last_p = block[-1]
                if thay.strip():
                    last_p = fresh_para_after(block[-1], block[0], new_runs(model_run, thay, True))
                first = next((r for r in para_runs(block[0]) if run_text(r)), None)
                last = next((r for r in reversed(para_runs(last_p)) if run_text(r)), None)
                if first is not None and last is not None:
                    notes.append((first, last, step, block[0]))
            else:
                if thay.strip():
                    fresh_para_after(block[-1], block[0], new_runs(model_run, CHO_DIEN.sub(lambda m: m.group(1) if m.group(1) is not None else m.group(0), thay), False))
                for p in block:
                    p.getparent().remove(p)
    comments = 0
    for first, last, step, para in notes:
        text = note_of(step)
        if hasattr(doc, "add_comment"):
            doc.add_comment([Run(first, Paragraph(para, doc._body)), Run(last, Paragraph(para, doc._body))], text=text, author="Claude (harness NHD)", initials="AI")
            comments += 1
        else:  # python-docx cũ: ghi dấu [Sn] ngay sau chỗ sửa, lý do nằm ở bảng tổng hợp.
            tag = new_runs(last, " [%s]" % step["sua"], False)[0]
            set_rpr(tag, ("vertAlign", "superscript"), ("color", "0070C0"))
            last.addnext(tag)
    return comments


def bang_tong_hop(path, plan, title):
    import docx as _docx
    from docx.shared import Pt
    d = _docx.Document()
    st = d.styles["Normal"]
    st.font.name = "Times New Roman"
    st.font.size = Pt(12)
    d.add_paragraph().add_run("BẢNG TỔNG HỢP SỬA ĐỔI").bold = True
    d.add_paragraph(title)
    d.add_paragraph("Chú giải bản đối chiếu: chữ gạch ngang đỏ là chữ gốc bỏ đi; chữ tô vàng là chữ mới; chữ tô xanh lá là chỗ cần người dùng điền.")
    t = d.add_table(rows=1, cols=7)
    t.style = "Table Grid"
    for c, h in zip(t.rows[0].cells, ["Số", "Vị trí", "Chữ gốc", "Chữ mới", "Lý do", "Căn cứ", "Chuyển tới"]):
        c.text = h
    for step in sorted(plan, key=lambda s: (s["i"], s.get("a", 0))):
        it = step["it"]
        row = t.add_row().cells
        goc = step["goc"]
        moi = CHO_DIEN.sub(lambda m: "[cần điền: %s]" % m.group(1) if m.group(1) is not None else m.group(0), step["thay"]) or "(bỏ)"
        for c, v in zip(row, [step["sua"], step["vi_tri"], goc if len(goc) < 600 else goc[:600] + "…", moi, it.get("ly_do", ""), it.get("can_cu", ""), it.get("chuyen_toi", "")]):
            c.text = v
    d.save(path)


def docx_doi_chieu(p):
    items = p.get("sua_list") or []
    if not items:
        raise ToolError("DOI_CHIEU_TRONG", "sua_list rỗng.")
    doc = open_docx(p["path"])
    shapes = shape_count(doc)
    plan, chan = plan_doi_chieu(body_paragraphs(doc), items)
    if chan:
        raise ToolError("DOI_CHIEU_CHAN", "Không ghi tệp nào: %d chỗ sửa bị chặn. Sửa sua_list theo từng dòng trong chan rồi gọi lại." % len(chan), chan=chan)
    comments = apply_doi_chieu(doc, plan, True)
    doc.save(p["out"])
    clean = open_docx(p["path"])
    apply_doi_chieu(clean, plan_doi_chieu(body_paragraphs(clean), items)[0], False)
    clean.save(p["out_sach"])
    bang_tong_hop(p["out_bang"], plan, p.get("tieu_de") or os.path.basename(p["path"]))
    return {"out": p["out"], "out_sach": p["out_sach"], "out_bang": p["out_bang"], "so_cho_sua": len(plan), "chu_thich": comments,
            "shapes_before": shapes, "shapes_after": shape_count(open_docx(p["out_sach"])),
            "tong_hop": [{"sua": s["sua"], "vi_tri": s["vi_tri"], "goc": s["goc"][:200], "thay": s["thay"][:200] or "(bỏ)"} for s in sorted(plan, key=lambda s: (s["i"], s.get("a", 0)))]}

ACTIONS = {f.__name__: f for f in (pdf_pages_view, pdf_contact_sheet, pdf_info, pdf_merge, print_scan, print_split, docx_info, docx_replace, docx_fill_signature, docx_keep_together, docx_fit_candidates, docx_mail_merge, admin_release_measure, docx_doi_chieu)}


def main():
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    started = time.perf_counter()
    try:
        reply = {"ok": True, **ACTIONS[payload["action"]](payload)}
    except ToolError as error:
        reply = {"ok": False, "error_code": error.code, "error_message": str(error), **error.extra}
    except ImportError as error:
        reply = {"ok": False, "error_code": "PYTHON_MISSING_LIB", "error_message": "%s (%s)" % (error, sys.executable)}
    except PermissionError as error:
        reply = {"ok": False, "error_code": "FILE_LOCKED", "error_message": "Tệp đang bị chương trình khác giữ: %s" % error.filename}
    except Exception as error:
        reply = {"ok": False, "error_code": "DOC_TOOL_FAILED", "error_message": "%s: %s" % (type(error).__name__, error)}
    reply["elapsed_ms"] = round((time.perf_counter() - started) * 1000)
    sys.stdout.buffer.write(json.dumps(reply, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()
