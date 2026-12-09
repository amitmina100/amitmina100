"""Score a model on the held-back test set.

Usage:
  python3 03_evaluate.py --model Qwen/Qwen3.5-9B --name base
  python3 03_evaluate.py --model <endpoint string> --name tuned \
      --base https://api-inference.together.ai/v1
"""
import argparse
import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from common import API_BASE, LABELS, api

HERE = Path(__file__).parent


def parse(text: str) -> str:
    """Map the model's reply to a label; anything unrecognised is 'Unparsed'."""
    t = (text or "").strip().lower()
    for label in ("Potential Fit", "Good Fit", "No Fit"):
        if t.startswith(label.lower()):
            return label
    hits = [label for label in LABELS if label.lower() in t]
    return hits[0] if len(hits) == 1 else "Unparsed"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--base", default=API_BASE)
    ap.add_argument("--workers", type=int, default=8)
    args = ap.parse_args()

    rows = [json.loads(line) for line in (HERE / "data" / "test.jsonl").open()]

    def run(row: dict) -> dict:
        out = api("POST", "/chat/completions", {
            "model": args.model,
            "messages": row["messages"],
            "max_tokens": 10,
            "temperature": 0,
            "reasoning": {"enabled": False},
        }, base=args.base)
        reply = out["choices"][0]["message"].get("content") or ""
        return {"label": row["label"], "reply": reply, "pred": parse(reply)}

    with ThreadPoolExecutor(args.workers) as pool:
        results = list(pool.map(run, rows))

    with (HERE / "results" / f"{args.name}.jsonl").open("w") as f:
        for r in results:
            f.write(json.dumps(r) + "\n")

    correct = sum(r["pred"] == r["label"] for r in results)
    confusion = Counter((r["label"], r["pred"]) for r in results)
    preds = LABELS + ["Unparsed"]
    summary = {
        "model": args.model,
        "n": len(results),
        "accuracy": round(correct / len(results), 3),
        "per_label_recall": {
            label: round(confusion[(label, label)]
                         / sum(confusion[(label, p)] for p in preds), 3)
            for label in LABELS
        },
        "confusion": {label: {p: confusion[(label, p)] for p in preds}
                      for label in LABELS},
    }
    (HERE / "results" / f"{args.name}_summary.json").write_text(
        json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
