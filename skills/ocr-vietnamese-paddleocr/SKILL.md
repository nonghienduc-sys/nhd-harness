---
name: ocr-vietnamese-paddleocr
description: OCR Vietnamese and multilingual scanned images/PDF pages locally with PaddleOCR, used when native text extraction fails or Tesseract is unavailable.
---

# Vietnamese OCR - PaddleOCR

## Runtime
- Isolated venv: `runtime/paddleocr-venv`
- `paddleocr==3.7.0`
- `paddlepaddle==3.2.2`
- VietOCR (reads the lines): venv `runtime/vietocr-venv`, `vietocr==0.3.13` installed with `--no-deps`, `torch==2.15.0+cpu`, `torchvision==0.29.2+cpu`, `einops==0.8.2`, worker `office/vietocr_worker.py`.
- Weights: `runtime/vietocr-models/vgg_transformer.pth` from https://vocr.vn/data/vietocr/vgg_transformer.pth (151,815,373 bytes, sha256 `380512193a8b6cbf6fad80deacdc9b6939d10d473d199892fc6408d13775ea59`), with `base.yml` and `vgg-transformer.yml` from https://vocr.vn/data/vietocr/config/. The VietOCR code is Apache-2.0; no separate licence for the weights was found.
- Helper (PaddleOCR only, so it drops Vietnamese letters): `skills/ocr-vietnamese-paddleocr/scripts/ocr_file.py`

## Compatibility
- Verified runtime pair on this Windows CPU environment: `paddleocr==3.7.0`, `paddlepaddle==3.2.2`, `numpy==2.3.5`.
- PaddlePaddle 3.3.1 hit a oneDNN/PIR runtime regression during real OCR smoke testing, so keep 3.2.2 pinned until upstream compatibility is re-verified.

## When to use
Use only after native text extraction fails or the source is image/scanned. OCR is probabilistic: never silently replace critical names, dates, amounts or legal citations without checking the page image.

## Workflow
1. Prefer built-in vision/native PDF text first.
2. For Vietnamese scans, use `lang=vi` with the current PP-OCR pipeline.
3. First use may download OCR models; cache them locally and reuse them.
4. Save machine-readable OCR output to a derived output folder.
5. For tables and complex pages, pair OCR with PyMuPDF4LLM/layout inspection.
6. Visually verify low-confidence or high-impact fields before using them in reports.

## Example
```powershell
& "runtime\paddleocr-venv\Scripts\python.exe" "skills\ocr-vietnamese-paddleocr\scripts\ocr_file.py" --input "scan.png" --output "output\ocr\scan"
```

## Core integration
- pdf_document action=ocr now uses the core OCR dispatcher.
- engine=auto uses VietOCR for Vietnamese (PaddleOCR finds the lines), PaddleOCR for other languages, and falls back to Tesseract when available.
- PaddleOCR alone cannot write U+1EA0–U+1EF9 (ạ ả ấ ệ ộ ủ …) in any version tried. Its confidence stays near 98% when it drops them.
- Warnings: `co_the_mat_dau` (letters look lost), `kiem_lai_so` (the two engines read different digits), `hai_bo_doc_lech_nhau`. Check the page image when one appears.
- VietOCR still confuses a few tones (chỉ/chi, nghỉ/nghi) and may be wrong without a warning.
- engine=vietocr, engine=paddleocr or engine=tesseract can be used to force one engine for diagnostics.
- OCR results expose engine, requestedEngine, fallbackUsed, warnings, page confidence, and line-level confidence/boxes for PaddleOCR.

