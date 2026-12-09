"""The classification tasks this project can train and score.

Each task says where its data comes from, how a raw row becomes a prompt,
and what the valid labels are. Add a task here to use your own data.
"""
import json
from pathlib import Path

HERE = Path(__file__).parent


class Task:
    name: str
    dataset: str            # Hugging Face dataset id
    train_per_label: int    # training examples sampled per label
    test_per_label: int     # test examples sampled per label (None = whole test split)
    max_tokens: int = 12    # room for the longest label

    def labels(self) -> list[str]:
        raise NotImplementedError

    def label_of(self, row: dict) -> str:
        raise NotImplementedError

    def messages(self, row: dict) -> list[dict]:
        """System and user messages for one raw row (no answer)."""
        raise NotImplementedError

    def group_of(self, row: dict) -> str | None:
        """Rows sharing a group must not be split across train and test."""
        return None

    @property
    def data_dir(self) -> Path:
        return HERE / "data" / self.name

    @property
    def results_dir(self) -> Path:
        return HERE / "results" / self.name

    def raw(self, split: str) -> list[dict]:
        with (self.data_dir / f"{split}_raw.jsonl").open() as f:
            return [json.loads(line) for line in f]


class ResumeFit(Task):
    name = "resume_fit"
    dataset = "cnamuangtoun/resume-job-description-fit"
    train_per_label = 400
    test_per_label = 50
    # Character caps keep each example near 2,500 tokens.
    max_job_chars = 4000
    max_resume_chars = 6000

    def labels(self):
        return ["No Fit", "Potential Fit", "Good Fit"]

    def label_of(self, row):
        return row["label"]

    def group_of(self, row):
        return row["job_description_text"]

    def messages(self, row):
        system = (
            "You are a recruiting screener. Read the job description and the resume, "
            "then decide how well the candidate fits the job. "
            "Answer with exactly one of these labels and nothing else: "
            "No Fit, Potential Fit, Good Fit."
        )
        user = (
            f"JOB DESCRIPTION:\n{row['job_description_text'][:self.max_job_chars].strip()}\n\n"
            f"RESUME:\n{row['resume_text'][:self.max_resume_chars].strip()}"
        )
        return [{"role": "system", "content": system},
                {"role": "user", "content": user}]


class Banking77(Task):
    name = "banking77"
    dataset = "mteb/banking77"
    train_per_label = 65
    test_per_label = None
    max_tokens = 24

    _labels: list[str] | None = None

    def labels(self):
        if self._labels is None:
            self._labels = sorted({r["label_text"] for r in self.raw("train")})
        return self._labels

    def label_of(self, row):
        return row["label_text"]

    def messages(self, row):
        system = (
            "You route customer messages for a bank. Read the message and choose "
            "the one intent that best describes what the customer wants. "
            "Answer with exactly one intent name from this list and nothing else:\n"
            + "\n".join(self.labels())
        )
        return [{"role": "system", "content": system},
                {"role": "user", "content": row["text"]}]


TASKS = {t.name: t for t in (ResumeFit(), Banking77())}


def get_task(name: str) -> Task:
    if name not in TASKS:
        raise SystemExit(f"unknown task {name!r}; choose from {sorted(TASKS)}")
    return TASKS[name]
