# Resume / job fit classifier — fine-tuning trial

A first end-to-end fine-tuning run on public data, to learn the process before
using real labelled profiles.

- **Task:** read a job description and a resume, answer `No Fit`, `Potential Fit` or `Good Fit`.
- **Data:** the public Hugging Face dataset `cnamuangtoun/resume-job-description-fit`.
  It lists no licence, so treat it as for experimentation only.
- **Model:** `Qwen/Qwen3.5-9B` on Together AI, tuned with LoRA.
- **Test set:** 150 pairs (50 per label) from jobs that never appear in training.
  The resumes do overlap with training, so scores flatter the model somewhat.

## Steps

| Script | What it does |
|---|---|
| `01_download.py` | Downloads the dataset into `data/` |
| `02_prepare.py` | Builds `data/train.jsonl` (1,200 balanced examples) and `data/test.jsonl` |
| `03_evaluate.py` | Scores a model on the test set, writes `results/<name>_summary.json` |
| `04_finetune.py` | Uploads the training file, estimates the price, starts and checks the job |

Set `TOGETHER_API_KEY` before running outside the session these were written in.

## Swapping in your own data

Replace `data/train_raw.jsonl` and `data/test_raw.jsonl` with rows of
`{"job_description_text": ..., "resume_text": ..., "label": ...}`, adjust
`LABELS` and the prompt in `common.py`, and rerun from step 2.
