"""Reads text lines with VietOCR. PaddleOCR finds the lines; this worker only recognises them.

Code: https://github.com/pbcquoc/vietocr (Apache-2.0). Weights: https://vocr.vn/data/vietocr/
The weights are loaded with weights_only=True, so a checkpoint cannot run code.
"""
import contextlib
import json
import math
import os
import sys
import time

try:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL_DIR = os.environ.get("NHD_VIETOCR_MODELS") or os.path.join(ROOT, "runtime", "vietocr-models")
MODELS = {"vgg_transformer": "vgg-transformer.yml"}
DEFAULT_MODEL = "vgg_transformer"
# The model squeezes a line to 32 px high and at most 512 px wide (16:1). Longer lines are cut first.
MAX_ASPECT = 12.0
BATCH = 8
MODEL = {}


def emit_line(value):
    sys.stdout.write(json.dumps(value, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def split_line(image):
    """Cut a long line at its widest blank gaps. Returns [(piece, joined_to_previous_with_space)]."""
    import numpy as np
    width, height = image.size
    limit = int(height * MAX_ASPECT)
    if width <= limit:
        return [(image, False)]
    gray = np.asarray(image.convert("L"), dtype=np.int16)
    spread = gray.max(axis=0) - gray.min(axis=0)
    threshold = max(12, int((int(gray.max()) - int(gray.min())) * 0.25))
    blank = spread < threshold
    pieces, start, spaced = [], 0, False
    while width - start > limit:
        low, high = start + limit // 2, start + limit
        best, run = (0, high), None
        for x in range(low, high + 1):
            if x < high and blank[x]:
                run = x if run is None else run
            elif run is not None:
                if x - run >= best[0]:
                    best = (x - run, (x + run) // 2)
                run = None
        pieces.append((image.crop((start, 0, best[1], height)), spaced))
        spaced = best[0] >= height * 0.12
        start = best[1]
    pieces.append((image.crop((start, 0, width, height)), spaced))
    return pieces


def crop_line(image, poly):
    """Straighten one detected line. Points run top-left, top-right, bottom-right, bottom-left."""
    from PIL import Image
    tl, tr, br, bl = [(float(p[0]), float(p[1])) for p in poly]
    width = int(round(max(math.dist(tl, tr), math.dist(bl, br))))
    height = int(round(max(math.dist(tl, bl), math.dist(tr, br))))
    if width < 3 or height < 3:
        return None
    crop = image.transform((width, height), Image.Transform.QUAD, (*tl, *bl, *br, *tr), Image.Resampling.BICUBIC)
    return crop.transpose(Image.Transpose.ROTATE_90) if height >= width * 1.5 else crop


def load_model(name):
    if MODEL.get("name") == name:
        return False
    import torch
    import yaml
    from vietocr.tool.translate import build_model
    with open(os.path.join(MODEL_DIR, "base.yml"), encoding="utf-8") as handle:
        config = yaml.safe_load(handle)
    with open(os.path.join(MODEL_DIR, MODELS[name]), encoding="utf-8") as handle:
        config.update(yaml.safe_load(handle))
    config["device"] = "cpu"
    config["cnn"]["pretrained"] = False
    torch.set_num_threads(max(1, min(4, (os.cpu_count() or 2) // 2)))
    MODEL.clear()
    model, vocab = build_model(config)
    weights = os.path.join(MODEL_DIR, name + ".pth")
    model.load_state_dict(torch.load(weights, map_location="cpu", weights_only=True))
    model.eval()
    MODEL.update(name=name, model=model, vocab=vocab, config=config)
    return True


def decode(batch, limit=128):
    """Greedy decoding. Returns (text, score) per image."""
    import torch
    model, vocab = MODEL["model"], MODEL["vocab"]
    count = len(batch)
    texts, scores, done = [""] * count, [[] for _ in range(count)], [False] * count
    with torch.inference_mode():
        memory = model.transformer.forward_encoder(model.cnn(batch))
        tokens = torch.ones((1, count), dtype=torch.long)
        for _ in range(limit):
            output, memory = model.transformer.forward_decoder(tokens, memory)
            chance = torch.softmax(output[:, -1, :], dim=-1)
            best, ids = chance.max(dim=-1)
            for at, token in enumerate(ids.tolist()):
                if done[at]:
                    continue
                if token == 2:
                    done[at] = True
                    continue
                if token < 4:
                    continue
                texts[at] += vocab.i2c[token]
                scores[at].append(float(best[at]))
            if all(done):
                break
            tokens = torch.cat([tokens, ids.unsqueeze(0)], 0)
    return [(text.strip(), sum(score) / len(score) if score else 0.0) for text, score in zip(texts, scores)]


def recognise(images):
    import torch
    from vietocr.tool.translate import process_input
    size = MODEL["config"]["dataset"]
    buckets = {}
    for index, image in enumerate(images):
        tensor = process_input(image, size["image_height"], size["image_min_width"], size["image_max_width"])
        buckets.setdefault(tensor.shape[-1], []).append((index, tensor))
    output = [("", 0.0)] * len(images)
    for group in buckets.values():
        for at in range(0, len(group), BATCH):
            part = group[at:at + BATCH]
            for (index, _), found in zip(part, decode(torch.cat([tensor for _, tensor in part], 0))):
                output[index] = found
    return output


def ocr(payload):
    from PIL import Image
    name = payload.get("model") or DEFAULT_MODEL
    if name not in MODELS:
        raise RuntimeError("Unknown VietOCR model: %s" % name)
    started = time.perf_counter()
    loaded = load_model(name)
    load_ms = round((time.perf_counter() - started) * 1000.0, 3) if loaded else 0.0
    pages = []
    for item in payload.get("items") or []:
        polygons = item.get("polygons") or []
        with Image.open(item["path"]) as source:
            if source.mode in ("RGBA", "LA", "P"):
                source = source.convert("RGBA")
                image = Image.new("RGB", source.size, "white")
                image.paste(source, mask=source.getchannel("A"))
            else:
                image = source.convert("RGB")
        pieces, owners = [], []
        for index, poly in enumerate(polygons):
            crop = crop_line(image, poly)
            for piece, spaced in (split_line(crop) if crop is not None else []):
                pieces.append(piece)
                owners.append((index, spaced))
        lines = [{"text": "", "scores": [], "weights": []} for _ in polygons]
        for (index, spaced), (text, score) in zip(owners, recognise(pieces)):
            if not text:
                continue
            line = lines[index]
            line["text"] += (" " if spaced and line["text"] else "") + text
            line["scores"].append(score * len(text))
            line["weights"].append(len(text))
        pages.append({"page": int(item["page"]), "lines": [
            {"text": line["text"], "confidence": round(100.0 * sum(line["scores"]) / sum(line["weights"]), 2) if line["weights"] else 0.0}
            for line in lines]})
    return {"engine": "vietocr", "model": name, "modelLoadedThisRequest": loaded, "modelLoadMs": load_ms, "pages": pages}


def handle(payload):
    if payload.get("action") == "ocr":
        with contextlib.redirect_stdout(sys.stderr):
            return ocr(payload)
    raise RuntimeError("Unknown VietOCR worker action.")


def persistent_main():
    emit_line({"kind": "ready", "worker": "vietocr", "pid": os.getpid(), "version": "1"})
    for raw in sys.stdin:
        raw = raw.strip()
        if not raw:
            continue
        request_id = None
        try:
            message = json.loads(raw)
            request_id = str(message.get("id") or "")
            started = time.perf_counter()
            result = handle(message.get("payload") or {})
            result.setdefault("workerMs", round((time.perf_counter() - started) * 1000.0, 3))
            emit_line({"kind": "response", "id": request_id, "ok": True, "result": result})
        except Exception as error:
            emit_line({"kind": "response", "id": request_id, "ok": False, "error": str(error)})


if __name__ == "__main__":
    if "--persistent" in sys.argv:
        persistent_main()
    else:
        sys.stdout.write(json.dumps(handle(json.loads(sys.stdin.read() or "{}")), ensure_ascii=False))
