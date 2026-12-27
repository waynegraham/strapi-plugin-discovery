"""Synthetic fixtures against the pinned tokenizer. No remote artifacts or inference."""
import json
import os
import unittest

import numpy as np
from tokenizers import Tokenizer

from encoder import FINGERPRINT, pool, tokenize, verified
from server import load_request


class Fixtures(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tokenizer = Tokenizer.from_file(verified(os.environ["DISCOVERY_MODEL_DIR"], "tokenizer.json",
                                                      "tokenizerSha256"))

    def test_mismatched_artifact(self):
        with self.assertRaisesRegex(ValueError, "Incompatible model artifact"):
            verified(os.environ["DISCOVERY_MODEL_DIR"], "tokenizer.json", "modelSha256")

    def test_prefixes_and_scripts(self):
        examples = [
            ("query", "أَوْقَــاف ١٢٣", [0, 41, 1294, 12, 1333, 278, 431, 1060, 1933, 278, 9410, 9140, 47741, 78861, 58684, 2]),
            ("query", "Ottoman Qurʾān", [0, 41, 1294, 12, 180, 139891, 31986, 246691, 1292, 19, 2]),
            ("query", "Ottoman مصحف", [0, 41, 1294, 12, 180, 139891, 82180, 73953, 2]),
            ("passage", "مصحف مذهّب", [0, 46692, 12, 82180, 73953, 112036, 176, 1168, 1325, 2]),
            ("passage", "Gilded manuscript", [0, 46692, 12, 28378, 48141, 29053, 32032, 2]),
        ]
        for kind, text, expected in examples:
            self.assertEqual(tokenize(self.tokenizer, kind, text), (expected, len(expected)))
        self.assertNotEqual(tokenize(self.tokenizer, "query", "علي"), tokenize(self.tokenizer, "query", "على"))

    def test_special_tokens_and_truncation(self):
        for word, token in [("كتاب", 30475), ("book", 12877)]:
            for count in (507, 508, 509, 600):
                ids, original = tokenize(self.tokenizer, "passage", " ".join([word] * count))
                self.assertEqual(original, count + 4)
                self.assertEqual(ids, [0, 46692, 12] + [token] * min(count, 508) + [2])

    def test_pooling_and_validation(self):
        mask = np.array([[1, 1, 0]])
        values = np.zeros((1, 3, 768), dtype=np.float32)
        values[0, 0, 0], values[0, 1, 1], values[0, 2, 2] = 3, 4, 99
        np.testing.assert_allclose(pool(values, mask)[0, :3], [0.6, 0.8, 0])
        for invalid in [values[:, :, :767], np.zeros_like(values), np.full_like(values, np.inf),
                        np.full_like(values, np.nan)]:
            with self.assertRaises((FloatingPointError, ValueError)):
                pool(invalid, mask)

    def test_request(self):
        example = {"kind": "query", "text": "مصحف"}
        valid = {"fingerprint": FINGERPRINT, "items": [example]}
        self.assertEqual(load_request(json.dumps(valid).encode()), [example])
        for bad in [{"fingerprint": "other"}, {"endpoint": "other"}, {"items": []}, {"items": [example] * 5},
                    {"items": [dict(example, kind="other")]}, {"items": [dict(example, text=" ")]},
                    {"items": [dict(example, text="a" * 257)]}, {"items": [dict(example, token="extra")]},
                    {"items": [{"kind": "passage", "text": "ض" * 16385}]}]:
            with self.assertRaises(ValueError):
                load_request(json.dumps({**valid, **bad}).encode())


if __name__ == "__main__":
    unittest.main()
