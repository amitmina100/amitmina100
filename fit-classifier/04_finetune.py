"""Upload the training file to Together AI and start a LoRA fine-tuning job.

Usage:
  python3 04_finetune.py upload          # upload data/train.jsonl, print file id
  python3 04_finetune.py estimate FILE   # price estimate, nothing is charged
  python3 04_finetune.py start FILE      # start the job (billed)
  python3 04_finetune.py status JOB      # job status and recent events
"""
import json
import os
import sys
import time
from pathlib import Path

os.environ.setdefault("TOGETHER_API_KEY", "proxy-injected")
from together import Together  # noqa: E402

HERE = Path(__file__).parent
BASE_MODEL = "Qwen/Qwen3.5-9B"
PARAMS = dict(
    model=BASE_MODEL,
    n_epochs=3,
    n_checkpoints=1,
    learning_rate=1e-4,
    warmup_ratio=0.05,
    train_on_inputs=False,
    lora=True,
    lora_r=16,
    lora_alpha=32,
    suffix="resume-fit-v1",
)

# This session's saved key is tied to api.together.xyz; the toolkit's default
# host is api.together.ai. Override with TOGETHER_BASE_URL if needed.
client = Together(base_url=os.environ.get("TOGETHER_BASE_URL", "https://api.together.xyz"))


def upload() -> None:
    f = client.files.upload(file=str(HERE / "data" / "train.jsonl"),
                            purpose="fine-tune", check=True)
    print("file id:", f.id)
    wait_processed(f.id)


def wait_processed(file_id: str) -> None:
    while True:
        meta = client.files.retrieve(file_id)
        status = getattr(meta, "processing_status", "COMPLETED")
        print("processing:", status)
        if status in ("COMPLETED", "INVALID_FORMAT", "FAILED"):
            print(getattr(meta, "validation_report", None))
            break
        time.sleep(5)


def estimate(file_id: str) -> None:
    print(client.fine_tuning.estimate_price(
        training_file=file_id, model=BASE_MODEL, n_epochs=PARAMS["n_epochs"],
        training_method={"method": "sft"},
        training_type={"type": "Lora", "lora_r": 16, "lora_alpha": 32},
    ))


def start(file_id: str) -> None:
    job = client.fine_tuning.create(training_file=file_id, **PARAMS)
    print("job id:", job.id)
    (HERE / "results" / "job.json").write_text(
        json.dumps({"job_id": job.id, "file_id": file_id, **PARAMS}, indent=2) + "\n")


def status(job_id: str) -> None:
    job = client.fine_tuning.retrieve(id=job_id)
    d = job.model_dump()
    for key in ("status", "steps_completed", "total_steps", "epochs_completed",
                "token_count", "total_price", "api_model_object_id",
                "api_model_object_name"):
        print(f"{key}: {d.get(key)}")
    for e in (d.get("events") or [])[-6:]:
        print(" ", e["created_at"], e["message"])


if __name__ == "__main__":
    cmd, *rest = sys.argv[1:]
    {"upload": upload, "estimate": estimate, "start": start, "status": status}[cmd](*rest)
