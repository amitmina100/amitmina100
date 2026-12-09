"""Score a model on a task's held-back test set.

Usage:
  python3 03_evaluate.py --task banking77 --model Qwen/Qwen3.5-9B --name base
  python3 03_evaluate.py --task banking77 --model <endpoint string> --name tuned \
      --base https://api-inference.together.ai/v1
"""
import argparse
import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

from common import API_BASE, api
from tasks import get_task


def make_parser(labels: list[str]):
    """Map a model reply to a label; anything unrecognised is 'Unparsed'."""
    by_lower = {label.lower(): label for label in labels}
    longest_first = sorted(labels, key=len, reverse=True)

    def parse(text: str) -> str:
        t = (text or "").strip().strip("`'\". ").lower()
        if t in by_lower:
            return by_lower[t]
        first = t.splitlines()[0].strip() if t else ""
        if first in by_lower:
            return by_lower[first]
        for label in longest_first:
            if t.startswith(label.lower()):
                return label
        return "Unparsed"

    return parse


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--base", default=API_BASE)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--limit", type=int, default=None)
    args = ap.parse_args()

    task = get_task(args.task)
    labels = task.labels()
    parse = make_parser(labels)
    rows = [json.loads(line) for line in (task.data_dir / "test.jsonl").open()]
    if args.limit:
        rows = rows[:args.limit]

    def run(row: dict) -> dict:
        out = api("POST", "/chat/completions", {
            "model": args.model,
            "messages": row["messages"],
            "max_tokens": task.max_tokens,
            "temperature": 0,
            "reasoning": {"enabled": False},
        }, base=args.base)
        reply = out["choices"][0]["message"].get("content") or ""
        return {"label": row["label"], "reply": reply, "pred": parse(reply)}

    with ThreadPoolExecutor(args.workers) as pool:
        results = list(pool.map(run, rows))

    task.results_dir.mkdir(parents=True, exist_ok=True)
    with (task.results_dir / f"{args.name}.jsonl").open("w") as f:
        for r in results:
            f.write(json.dumps(r) + "\n")

    n = len(results)
    correct = sum(r["pred"] == r["label"] for r in results)
    totals = Counter(r["label"] for r in results)
    hits = Counter(r["label"] for r in results if r["pred"] == r["label"])
    recall = {label: round(hits[label] / totals[label], 3) for label in labels if totals[label]}
    mistakes = Counter((r["label"], r["pred"]) for r in results if r["pred"] != r["label"])
    summary = {
        "model": args.model,
        "n": n,
        "accuracy": round(correct / n, 3),
        "unparsed": sum(r["pred"] == "Unparsed" for r in results),
        "predicted_counts": dict(Counter(r["pred"] for r in results).most_common(8)),
        "worst_labels": dict(sorted(recall.items(), key=lambda kv: kv[1])[:8]),
        "top_mistakes": [{"label": a, "predicted": b, "count": c}
                         for (a, b), c in mistakes.most_common(8)],
    }
    if len(labels) <= 5:
        summary["per_label_recall"] = recall
    (task.results_dir / f"{args.name}_summary.json").write_text(
        json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
