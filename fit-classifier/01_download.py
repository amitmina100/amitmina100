"""Download the public resume / job-description fit dataset from Hugging Face.

Uses the dataset viewer's row API (100 rows per call) and writes
data/train_raw.jsonl and data/test_raw.jsonl.
"""
import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

DATASET = "cnamuangtoun/resume-job-description-fit"
API = "https://datasets-server.huggingface.co/rows"
OUT = Path(__file__).parent / "data"


def fetch(split: str, offset: int, length: int = 100) -> dict:
    qs = urllib.parse.urlencode(
        {"dataset": DATASET, "config": "default", "split": split,
         "offset": offset, "length": length}
    )
    for attempt in range(6):
        try:
            with urllib.request.urlopen(f"{API}?{qs}", timeout=60) as r:
                return json.load(r)
        except Exception as e:  # rate limits and transient errors
            wait = 2 ** attempt
            print(f"  retry {split}@{offset} in {wait}s ({e})")
            time.sleep(wait)
    raise RuntimeError(f"could not fetch {split}@{offset}")


def download(split: str) -> None:
    OUT.mkdir(exist_ok=True)
    path = OUT / f"{split}_raw.jsonl"
    first = fetch(split, 0)
    total = first["num_rows_total"]
    with path.open("w") as f:
        offset = 0
        page = first
        while True:
            for item in page["rows"]:
                if item.get("truncated_cells"):
                    raise RuntimeError("row was truncated by the API")
                f.write(json.dumps(item["row"]) + "\n")
            offset += len(page["rows"])
            if offset >= total or not page["rows"]:
                break
            page = fetch(split, offset)
    print(f"{split}: {offset} rows -> {path}")


if __name__ == "__main__":
    for s in ("train", "test"):
        download(s)
