"""Download a task's public dataset from Hugging Face.

Usage: python3 01_download.py --task banking77

Uses the dataset viewer's row API (100 rows per call) and writes
data/<task>/train_raw.jsonl and data/<task>/test_raw.jsonl.
"""
import argparse
import json
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from tasks import get_task

API = "https://datasets-server.huggingface.co/rows"


def fetch(dataset: str, split: str, offset: int, length: int = 100) -> dict:
    qs = urllib.parse.urlencode(
        {"dataset": dataset, "config": "default", "split": split,
         "offset": offset, "length": length}
    )
    for attempt in range(7):
        try:
            with urllib.request.urlopen(f"{API}?{qs}", timeout=60) as r:
                return json.load(r)
        except Exception as e:  # rate limits and transient errors
            wait = 2 ** attempt
            print(f"  retry {split}@{offset} in {wait}s ({e})")
            time.sleep(wait)
    raise RuntimeError(f"could not fetch {split}@{offset}")


def download(task, split: str) -> None:
    task.data_dir.mkdir(parents=True, exist_ok=True)
    path = task.data_dir / f"{split}_raw.jsonl"
    first = fetch(task.dataset, split, 0)
    total = first["num_rows_total"]
    offsets = range(100, total, 100)
    with ThreadPoolExecutor(4) as pool:
        pages = [first] + list(pool.map(lambda o: fetch(task.dataset, split, o), offsets))
    n = 0
    with path.open("w") as f:
        for page in pages:
            for item in page["rows"]:
                if item.get("truncated_cells"):
                    raise RuntimeError("row was truncated by the API")
                f.write(json.dumps(item["row"]) + "\n")
                n += 1
    if n != total:
        raise RuntimeError(f"{split}: expected {total} rows, got {n}")
    print(f"{split}: {n} rows -> {path}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", required=True)
    task = get_task(ap.parse_args().task)
    for s in ("train", "test"):
        download(task, s)
