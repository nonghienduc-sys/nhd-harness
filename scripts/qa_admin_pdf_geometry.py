# -*- coding: utf-8 -*-
"""NHD: geometry QA of an administrative PDF exported from DOCX.
Use --mode plan before correcting the lines in Word, then --mode verify on the final PDF.
The measuring code is office/admin_geometry.py, the same one the managed release gate runs,
so this script and the gate cannot disagree. It claims no legal approval and does not
replace looking at every page.
"""
import argparse, hashlib, json, pathlib, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "office"))
import admin_geometry

# Names this script has always printed.
NAMES = {
    "line-not-rendered": "native-line-missing",
    "line-gap": "line-vertical-gap-out-of-range",
    "line-centre": "line-horizontal-centre-out-of-range",
}
LENGTHS = {"issuer-line-width": "issuer-line-length-not-1-3-to-1-2", "motto-line-width": "motto-line-length-not-text-width"}


def old_name(code):
    who, _, rest = code.partition("-")
    return LENGTHS.get(code) or (who + "-" + NAMES[rest] if who in ("issuer", "motto") and rest in NAMES else code)


AUDIT = """const [url, path, docKind, layout, spelling] = process.argv.slice(1);
const { auditAdminDocxFile } = await import(url);
const { issues } = await auditAdminDocxFile(path, { docKind, layout, acceptOldSpelling: spelling === "1" });
process.stdout.write(JSON.stringify(issues));"""


def audit_docx(docx, doc_kind, layout, accept_old_spelling):
    """The DOCX half of the release gate, run from the same compiled code."""
    gate = (ROOT / "dist" / "admin-docx-quality-gate.js").as_uri()
    done = subprocess.run(["node", "--input-type=module", "-e", AUDIT, "--", gate, str(pathlib.Path(docx).resolve()), doc_kind, layout, "1" if accept_old_spelling else "0"],
                          capture_output=True, text=True, encoding="utf-8")
    if done.returncode:
        raise RuntimeError("DOCX audit failed: " + done.stderr[-800:])
    return json.loads(done.stdout)


def measure(pdf, docx=None, doc_kind="admin", layout="two_column_table", accept_old_spelling=True):
    got = admin_geometry.measure(pdf, docx, doc_kind, layout, accept_old_spelling,
                                 audit_docx(docx, doc_kind, layout, accept_old_spelling) if docx else ())
    m = got["measurements"]
    issuer, motto = m["issuerBox"], m["mottoBox"]
    line = lambda r: r and {"x": r[0], "y": r[1], "width": round(r[2] - r[0], 2)}
    targets = {}
    if issuer:
        width = max(b[2] - b[0] for b in m["issuerLineBoxes"])
        targets["issuer"] = {"x": round((issuer[0] + issuer[2] - width * 0.45) / 2, 2), "y": round(issuer[3] + 6, 2), "width": round(width * 0.45, 2)}
    if motto:
        targets["motto"] = {"x": motto[0], "y": round(motto[3] + 7.5, 2), "width": round(motto[2] - motto[0], 2)}
    return {
        "scope": "docx+pdf" if docx else "pdf-only", "docPages": got["docPages"], "docKind": doc_kind, "layout": got["layout"],
        "issuerText": m["issuerText"], "issuerTextBox": issuer, "issuerBottom": issuer and issuer[3],
        "mottoText": m["mottoText"], "mottoBox": motto, "targets": targets,
        "actual": {"issuer": line(m["issuerRule"]), "motto": line(m["mottoRule"])},
        "leftMarginMm": m["leftMarginMm"], "bodySizePt": m["bodySizePt"],
        "errors": [old_name(c) for c in got["errors"]], "warnings": [old_name(c) for c in got["warnings"]], "findings": got["findings"],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pdf", required=True)
    ap.add_argument("--docx", help="also run the DOCX audit and text comparison, for exactly the verdict of the release gate")
    ap.add_argument("--mode", choices=("plan", "verify"), default="verify")
    ap.add_argument("--doc-kind", choices=admin_geometry.DOC_KINDS, default="admin")
    ap.add_argument("--layout", choices=admin_geometry.LAYOUTS, default="two_column_table")
    ap.add_argument("--json")
    args = ap.parse_args()
    receipt = measure(args.pdf, args.docx, args.doc_kind, args.layout)
    receipt["pdfSha256"] = hashlib.sha256(pathlib.Path(args.pdf).read_bytes()).hexdigest()
    receipt["status"] = "PASS" if not receipt["errors"] else "FAIL"
    result = json.dumps(receipt, ensure_ascii=True, indent=2)
    if args.json:
        pathlib.Path(args.json).write_text(result + "\n", encoding="utf-8")
    print(result)
    return 2 if args.mode == "verify" and receipt["errors"] else 0


if __name__ == "__main__":
    sys.exit(main())
