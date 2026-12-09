"""Upload a task's training file to Together AI and run a LoRA fine-tuning job.

Usage:
  python3 04_finetune.py --task banking77 upload          # prints a file id
  python3 04_finetune.py --task banking77 estimate FILE   # price, nothing charged
  python3 04_finetune.py --task banking77 start FILE      # start the job (billed)
  python3 04_finetune.py --task banking77 status [JOB]    # progress and events
  python3 04_finetune.py --task banking77 loss [JOB]      # training loss by step
"""
import argparse
import json
import os
import time

os.environ.setdefault("TOGETHER_API_KEY", "proxy-injected")
from together import Together  # noqa: E402

from common import api  # noqa: E402
from tasks import get_task  # noqa: E402

BASE_MODEL = "Qwen/Qwen3.5-9B"
LORA = {"lora_r": 16, "lora_alpha": 32}

# Together fixes the batch at 8 sequences and packs several short examples into
# each sequence, up to max_seq_length. A long max_seq_length therefore means
# very few training steps on short examples; 4096 is the smallest allowed.
PARAMS = {
    "resume_fit": dict(n_epochs=3, learning_rate=1e-4, warmup_ratio=0.05),
    "banking77": dict(n_epochs=3, learning_rate=2e-4, warmup_ratio=0.05,
                      max_seq_length=4096),
}

# This session's saved key is tied to api.together.xyz; the toolkit's default
# host is api.together.ai. Override with TOGETHER_BASE_URL if needed.
client = Together(base_url=os.environ.get("TOGETHER_BASE_URL", "https://api.together.xyz"))


def upload(task) -> None:
    f = client.files.upload(file=str(task.data_dir / "train.jsonl"),
                            purpose="fine-tune", check=True)
    print("file id:", f.id)
    while True:
        meta = client.files.retrieve(f.id)
        status = getattr(meta, "processing_status", "COMPLETED")
        print("processing:", status)
        if status in ("COMPLETED", "INVALID_FORMAT", "FAILED"):
            break
        time.sleep(5)


def estimate(task, file_id: str) -> None:
    e = client.fine_tuning.estimate_price(
        training_file=file_id, model=BASE_MODEL,
        n_epochs=PARAMS[task.name]["n_epochs"],
        training_method={"method": "sft"},
        training_type={"type": "Lora", **LORA},
    )
    print(f"estimated price: ${e.estimated_total_price:.2f} "
          f"for {e.estimated_train_token_count / 1e6:.2f}M training tokens; "
          f"allowed to proceed: {e.allowed_to_proceed}")


def start(task, file_id: str) -> None:
    params = dict(model=BASE_MODEL, lora=True, **LORA, n_checkpoints=1,
                  train_on_inputs=False, suffix=f"{task.name}-v1".replace("_", "-"),
                  **PARAMS[task.name])
    job = client.fine_tuning.create(training_file=file_id, **params)
    print("job id:", job.id)
    task.results_dir.mkdir(parents=True, exist_ok=True)
    (task.results_dir / "job.json").write_text(
        json.dumps({"job_id": job.id, "file_id": file_id, **params}, indent=2) + "\n")


def saved_job(task) -> str:
    return json.loads((task.results_dir / "job.json").read_text())["job_id"]


def status(task, job_id: str | None = None) -> None:
    d = client.fine_tuning.retrieve(id=job_id or saved_job(task)).model_dump()
    for key in ("status", "steps_completed", "total_steps", "epochs_completed",
                "token_count", "total_price", "api_model_object_id",
                "api_model_object_name"):
        print(f"{key}: {d.get(key)}")
    for e in (d.get("events") or [])[-6:]:
        print(" ", e["created_at"], e["message"])


def loss(task, job_id: str | None = None) -> None:
    metrics = api("GET", f"/fine-tunes/{job_id or saved_job(task)}/metrics")["metrics"]
    stride = max(1, len(metrics) // 15)
    for m in metrics[::stride] + metrics[-1:]:
        print(f"step {int(m['train/global_step']):>4}  loss {m['train/loss']:.3f}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", required=True)
    ap.add_argument("command", choices=["upload", "estimate", "start", "status", "loss"])
    ap.add_argument("arg", nargs="?")
    a = ap.parse_args()
    fn = globals()[a.command]
    fn(get_task(a.task), a.arg) if a.arg else fn(get_task(a.task))
