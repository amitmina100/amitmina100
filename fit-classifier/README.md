# Fine-tuning trial: small-model classifiers on Together AI

A practice project for learning the fine-tuning process end to end on public
data, before using real labelled profiles. Each run fine-tunes
`Qwen/Qwen3.5-9B` with LoRA and compares it with the untuned model on a
held-back test set.

## Tasks

| Task | What the model does | Data | Licence |
|---|---|---|---|
| `banking77` | Routes a bank customer's message to one of 77 intents | `mteb/banking77` | MIT |
| `resume_fit` | Rates a resume against a job as No Fit / Potential Fit / Good Fit | `cnamuangtoun/resume-job-description-fit` | None listed; experiment only |

Tasks are defined in `tasks.py`. To use your own data, add a task there.

## Steps

Every script takes `--task <name>`.

| Script | What it does |
|---|---|
| `01_download.py` | Downloads the dataset into `data/<task>/` |
| `02_prepare.py` | Builds the training file and the held-back test file |
| `00_signal_check.py` | Free check that the labels are learnable at all (needs scikit-learn) |
| `03_evaluate.py` | Scores a model on the test set, writes `results/<task>/<name>_summary.json` |
| `04_finetune.py` | Uploads the training file, estimates the price, starts and checks the job |

Set `TOGETHER_API_KEY` before running outside the session these were written in.
A tuned model has to be deployed to a dedicated endpoint before it can be
scored; that endpoint bills per minute until it is deleted.

## Results

### resume_fit (9 Dec 2026)

| Model | Accuracy on 150 test pairs | Behaviour |
|---|---|---|
| Untuned | 34.7% | Answers "No Fit" almost every time |
| Tuned (1,200 examples, 3 passes, 66 steps) | 36.0% | Answers "Good Fit" almost every time |

Chance is 33%. Training loss went flat after step 6 at the level of a
three-way guess, and the tuned model scores 36% even on its own training
examples. Two causes are plausible and were not separated:

- The labels carry little signal. A word-count model reaches only 49% on the
  balanced test set, and the same resumes appear in training and test, so part
  of that is memorised resumes, not real fit.
- The run was short. With long examples packed into long sequences, three
  passes came to only 66 training steps.

### banking77 (9 Dec 2026)

| Model | Accuracy on 3,076 test messages | Replies that were not a valid intent |
|---|---|---|
| Untuned | 72.0% | 54 |
| Tuned (4,941 examples, 3 passes, 222 steps) | 93.4% | 0 |

The free check predicted this would work: a word-count model reaches 86.5%.
93.4% is in line with the best published results for this dataset (93-95%);
part of the remaining error is label noise in the dataset itself. Training
cost $4.00 (the minimum charge) and took about 20 minutes including the queue;
scoring needed a dedicated endpoint for about 5 minutes.
