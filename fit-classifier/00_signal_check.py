"""Free check, before paying for training: can a simple model learn the labels?

Trains a word-count classifier on the prepared training file and scores it on
the test file. If it cannot beat always-guessing-the-commonest-label, a
fine-tune on the same data is unlikely to work either.

Usage: python3 00_signal_check.py --task banking77   (needs scikit-learn)
"""
import argparse
import json
from collections import Counter

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression

from tasks import get_task


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", required=True)
    task = get_task(ap.parse_args().task)

    def load(name):
        rows = [json.loads(line) for line in (task.data_dir / name).open()]
        return [r["messages"][1]["content"] for r in rows], rows

    x_train, rows = load("train.jsonl")
    y_train = [r["messages"][2]["content"] for r in rows]
    x_test, rows = load("test.jsonl")
    y_test = [r["label"] for r in rows]

    vec = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, max_features=50000)
    clf = LogisticRegression(max_iter=3000, C=20)
    clf.fit(vec.fit_transform(x_train), y_train)
    acc = clf.score(vec.transform(x_test), y_test)
    floor = Counter(y_test).most_common(1)[0][1] / len(y_test)
    print(f"always-guess-commonest floor: {floor:.3f}")
    print(f"simple word-count model:      {acc:.3f}")
    print("signal found" if acc > floor + 0.15 else "little or no signal")


if __name__ == "__main__":
    main()
