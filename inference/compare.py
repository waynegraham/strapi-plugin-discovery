"""D19 only. Run once per model, offline on synthetic projections."""
import hashlib
import json
from pathlib import Path
import resource
import sys
from time import perf_counter

import numpy as np
import onnxruntime as ort
import tokenizers

from encoder import Encoder, MODEL, FINGERPRINT


class Bge:
    def __init__(self, manifest):
        def verified(filename, key):
            path = Path("/model") / filename
            with path.open("rb") as file:
                if hashlib.file_digest(file, "sha256").hexdigest() != manifest[key]:
                    raise ValueError("Incompatible BGE artifact")
            return str(path)

        verified("model.onnx_data", "dataSha256")
        verified("Constant_7_attr__value", "constantSha256")
        self.tokenizer = tokenizers.Tokenizer.from_file(verified("tokenizer.json", "tokenizerSha256"))
        self.tokenizer.no_padding()
        self.tokenizer.no_truncation()
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(verified("model.onnx", "modelSha256"), options,
                                            providers=["CPUExecutionProvider"])
        self.limit = manifest["maxTokens"]

    def encode(self, items):
        tokens = [self.tokenizer.encode(item["text"]).ids for item in items]
        width = min(self.limit, max(map(len, tokens)))
        ids = np.full((len(items), width), 1, dtype=np.int64)
        mask = np.zeros_like(ids)
        for i, row in enumerate(tokens):
            if row[0] != 0 or row[-1] != 2:
                raise ValueError("Unexpected BGE tokenizer")
            length = min(width, len(row))
            ids[i, :length] = row[:length-1] + [2]
            mask[i, :length] = 1
        values, = self.session.run(["sentence_embedding"], {"input_ids": ids, "attention_mask": mask})
        values = values / np.linalg.norm(values, axis=1, keepdims=True)
        if values.shape != (len(items), 1024) or not np.isfinite(values).all():
            raise ValueError("Invalid BGE output")
        return {"items": [{"vector": vec.tolist(), "truncated": len(row) > width}
                          for row, vec in zip(tokens, values)]}


def main():
    data = json.load(sys.stdin)
    if sys.argv[1] == "e5":
        model = Encoder("/model")
        identity = FINGERPRINT
    elif sys.argv[1] == "bge":
        # Share the exact E5 text template, limits and runtime, replacing
        # only the model, tokenizer, prefix, pooling and output dimensions.
        config = {**MODEL, **json.loads(Path("bge.json").read_text())}
        identity = hashlib.sha256(json.dumps(config, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        model = Bge(config)
    else:
        raise ValueError("Unknown comparison model")
    texts = data["passages"]
    queries = data["queries"]
    model.encode([queries[0]])
    start = perf_counter()
    passages = [row for i in range(0, len(texts), 4) for row in model.encode(texts[i:i+4])["items"]]
    elapsed = perf_counter() - start
    vectors, times = [], []
    for item in queries:
        start = perf_counter()
        vectors.append(model.encode([item])["items"][0])
        times.append((perf_counter() - start) * 1000)
    json.dump({"fingerprint": identity, "peakKiB": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
               "passages": passages, "queries": vectors, "queryMs": times, "passageSeconds": elapsed},
              sys.stdout, allow_nan=False)


if __name__ == "__main__":
    main()
