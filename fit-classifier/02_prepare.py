"""Turn the raw rows into a training file and a held-back test file.

Training: a balanced sample from the train split, in chat format.
Test: a balanced sample from the test split, whose jobs never appear in training.
"""
import json
import random
from collections import defaultdict
from pathlib import Path

from common import LABELS, build_messages

DATA = Path(__file__).parent / "data"
TRAIN_PER_LABEL = 400
TEST_PER_LABEL = 50
SEED = 7


def load(name: str) -> list[dict]:
    with (DATA / name).open() as f:
        return [json.loads(line) for line in f]


def balanced(rows: list[dict], per_label: int, rng: random.Random) -> list[dict]:
    by_label = defaultdict(list)
    for r in rows:
        by_label[r["label"]].append(r)
    picked = []
    for label in LABELS:
        picked += rng.sample(by_label[label], per_label)
    rng.shuffle(picked)
    return picked


def main() -> None:
    rng = random.Random(SEED)
    train = balanced(load("train_raw.jsonl"), TRAIN_PER_LABEL, rng)
    test = balanced(load("test_raw.jsonl"), TEST_PER_LABEL, rng)

    train_jobs = {r["job_description_text"] for r in train}
    assert not any(r["job_description_text"] in train_jobs for r in test), \
        "a test job also appears in training"

    with (DATA / "train.jsonl").open("w") as f:
        for r in train:
            msgs = build_messages(r["job_description_text"], r["resume_text"], r["label"])
            f.write(json.dumps({"messages": msgs}) + "\n")

    with (DATA / "test.jsonl").open("w") as f:
        for r in test:
            msgs = build_messages(r["job_description_text"], r["resume_text"])
            f.write(json.dumps({"messages": msgs, "label": r["label"]}) + "\n")

    chars = sum(len(m["content"]) for r in map(json.loads, (DATA / "train.jsonl").open())
                for m in r["messages"])
    print(f"train: {len(train)} examples, ~{chars / 4 / 1e6:.2f}M tokens per pass")
    print(f"test:  {len(test)} examples")


if __name__ == "__main__":
    main()
