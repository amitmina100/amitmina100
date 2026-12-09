"""Turn a task's raw rows into a training file and a held-back test file.

Usage: python3 02_prepare.py --task banking77
"""
import argparse
import json
import random
from collections import defaultdict

from tasks import get_task

SEED = 7


def balanced(task, rows: list[dict], per_label: int | None, rng: random.Random) -> list[dict]:
    if per_label is None:
        return list(rows)
    by_label = defaultdict(list)
    for r in rows:
        by_label[task.label_of(r)].append(r)
    picked = []
    for label in task.labels():
        pool = by_label[label]
        picked += rng.sample(pool, min(per_label, len(pool)))
    rng.shuffle(picked)
    return picked


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", required=True)
    task = get_task(ap.parse_args().task)
    rng = random.Random(SEED)

    train = balanced(task, task.raw("train"), task.train_per_label, rng)
    test = balanced(task, task.raw("test"), task.test_per_label, rng)

    groups = {task.group_of(r) for r in train} - {None}
    assert not any(task.group_of(r) in groups for r in test), \
        "a test group also appears in training"

    with (task.data_dir / "train.jsonl").open("w") as f:
        for r in train:
            msgs = task.messages(r) + [{"role": "assistant", "content": task.label_of(r)}]
            f.write(json.dumps({"messages": msgs}) + "\n")

    with (task.data_dir / "test.jsonl").open("w") as f:
        for r in test:
            f.write(json.dumps({"messages": task.messages(r), "label": task.label_of(r)}) + "\n")

    chars = sum(len(m["content"]) for r in train for m in task.messages(r))
    print(f"train: {len(train)} examples, ~{chars / 4 / 1e6:.2f}M tokens per pass")
    print(f"test:  {len(test)} examples, {len(task.labels())} labels")


if __name__ == "__main__":
    main()
