"""Offline multilingual E5. No repository lookup, remote code or implicit model downloads."""
import hashlib
import json
from pathlib import Path
from threading import Timer

import numpy as np
import onnxruntime as ort
import tokenizers

MODEL = json.loads(Path(__file__).with_name("model.json").read_text(encoding="utf-8"))
FINGERPRINT = hashlib.sha256(json.dumps(MODEL, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
BATCH_LIMIT = 4
TEXT_BYTES = 32768


def verified(directory, filename, key):
    path = Path(directory) / filename
    with path.open("rb") as file:
        digest = hashlib.file_digest(file, "sha256").hexdigest()
    if digest != MODEL[key]:
        raise ValueError("Incompatible model artifact")
    return str(path)


def tokenize(tokenizer, kind, text):
    # Count once before truncating. The pinned single-sequence XLM-R template
    # has one start token and one end token, even for a split final word.
    ids = tokenizer.encode(MODEL[kind + "Prefix"] + text).ids
    if ids[0] != 0 or ids[-1] != 2:
        raise ValueError("Unexpected tokenizer template")
    limit = MODEL["maxTokens"]
    return ids[:limit - 1] + [2] if len(ids) > limit else ids, len(ids)


def pool(hidden, mask):
    expected = (*mask.shape, MODEL["dimensions"])
    if hidden.shape != expected or not np.isfinite(hidden).all():
        raise ValueError("Invalid hidden states")
    counts = mask.sum(axis=1, keepdims=True, dtype=np.float32)
    with np.errstate(all="raise", under="ignore"):
        values = np.where(mask[:, :, None] == 1, hidden, 0).sum(axis=1, dtype=np.float32) / counts
        normalized = values / np.linalg.norm(values, axis=1, keepdims=True)
    if not np.isfinite(normalized).all() or not np.allclose(np.linalg.norm(normalized, axis=1), 1, atol=1e-5):
        raise ValueError("Invalid embedding")
    return normalized


class Encoder:
    def __init__(self, directory):
        if (tokenizers.__version__, ort.__version__, np.__version__) != (
                MODEL["tokenizers"], MODEL["onnxruntime"], MODEL["numpy"]):
            raise ValueError("Incompatible runtime")
        self.tokenizer = tokenizers.Tokenizer.from_file(verified(directory, "tokenizer.json", "tokenizerSha256"))
        self.tokenizer.no_padding()
        self.tokenizer.no_truncation()
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        options.log_severity_level = 4
        self.session = ort.InferenceSession(verified(directory, "model.onnx", "modelSha256"),
                                            options, providers=["CPUExecutionProvider"])
        if self.session.get_outputs()[0].shape[-1] != MODEL["dimensions"]:
            raise ValueError("Incompatible model dimensions")

    def encode(self, items):
        encoded = [tokenize(self.tokenizer, item["kind"], item["text"]) for item in items]
        width = max(len(ids) for ids, _ in encoded)
        tokens = np.full((len(items), width), 1, dtype=np.int64)
        mask = np.zeros_like(tokens)
        for row, (ids, _) in enumerate(encoded):
            tokens[row, :len(ids)] = ids
            mask[row, :len(ids)] = 1
        options = ort.RunOptions()
        deadline = Timer(10, setattr, args=(options, "terminate", True))
        deadline.start()
        try:
            hidden, = self.session.run(["last_hidden_state"], {"input_ids": tokens, "attention_mask": mask}, options)
        finally:
            deadline.cancel()
        vectors = pool(hidden, mask)
        return {"fingerprint": FINGERPRINT, "items": [
            {"position": i, "inputTokens": count, "usedTokens": len(ids), "truncated": count > len(ids),
             "vector": vectors[i].tolist()} for i, (ids, count) in enumerate(encoded)
        ]}
