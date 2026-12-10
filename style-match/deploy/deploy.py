"""Deploy style-match: data -> private HF dataset, search API -> HF Docker Space, web page -> Vercel.

    python deploy/deploy.py data      # export the slim bundle and upload it to <hf-user>/style-match-data (private)
    python deploy/deploy.py space     # upload the API code to the Space <hf-user>/style-match and set its variables
    python deploy/deploy.py web       # deploy app/index.html to Vercel, pointed at the Space
    python deploy/deploy.py status    # Space build/runtime state

Tokens: HF_TOKEN (write) and VERCEL_TOKEN are read from the environment. The Space itself needs
a *read* token as a secret named HF_TOKEN to fetch the private dataset (set it once in the
Space settings, or with --space-secret-from-env).
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
DATA_REPO_NAME = "style-match-data"
SPACE_NAME = "style-match"
VERCEL_PROJECT = "style-match"


def hf():
    from huggingface_hub import HfApi
    return HfApi(token=os.environ.get("HF_TOKEN"))


def hf_user(api) -> str:
    return api.whoami()["name"]


def cmd_data(args):
    subprocess.run([sys.executable, str(ROOT / "deploy" / "export_bundle.py")], check=True)
    api = hf()
    repo = f"{hf_user(api)}/{DATA_REPO_NAME}"
    api.create_repo(repo, repo_type="dataset", private=True, exist_ok=True)
    api.upload_file(path_or_fileobj=str(ROOT / "data" / "bundle" / "catalog.db"), path_in_repo="catalog.db",
                    repo_id=repo, repo_type="dataset", commit_message="Update catalog + fingerprints")
    print(f"uploaded data -> https://huggingface.co/datasets/{repo} (private)")


def cmd_space(args):
    api = hf()
    user = hf_user(api)
    repo = f"{user}/{SPACE_NAME}"
    api.create_repo(repo, repo_type="space", space_sdk="docker", private=False, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp)
        for f in ("Dockerfile", "requirements.txt", "README.md"):
            shutil.copy(ROOT / "deploy" / "space" / f, stage / f)
        for d, files in {"app": ["server.py", "index.html"], "search": ["engine.py"],
                         "embed": ["embed_images.py"], "catalog": ["brands.json"]}.items():
            (stage / d).mkdir()
            for f in files:
                shutil.copy(ROOT / d / f, stage / d / f)
        api.upload_folder(folder_path=str(stage), repo_id=repo, repo_type="space",
                          commit_message="Deploy style-match API")
    api.add_space_variable(repo, "STYLE_MATCH_DATA_REPO", f"{user}/{DATA_REPO_NAME}")
    api.add_space_variable(repo, "ALLOWED_ORIGINS", args.origins)
    print(f"space -> https://huggingface.co/spaces/{repo}")
    print(f"api   -> {space_url(user)}")


def space_url(user: str) -> str:
    return f"https://{user.lower().replace('_', '-')}-{SPACE_NAME}.hf.space"


def cmd_status(args):
    api = hf()
    repo = f"{hf_user(api)}/{SPACE_NAME}"
    rt = api.get_space_runtime(repo)
    print(json.dumps({"stage": rt.stage, "hardware": rt.hardware, "raw": rt.raw.get("errorMessage")}, indent=1))


def cmd_web(args):
    api_base = args.api or space_url(hf_user(hf()))
    files = [
        {"file": name, "data": (ROOT / "app" / name).read_text()}
        for name in args.pages.split(",")
    ] + [
        {"file": "config.js", "data": f"window.STYLE_MATCH_API = {json.dumps(api_base)};"},
        {"file": "vercel.json", "data": json.dumps({"cleanUrls": True})},
    ]
    r = requests.post(
        "https://api.vercel.com/v13/deployments" + (f"?teamId={os.environ['VERCEL_TEAM_ID']}" if os.environ.get("VERCEL_TEAM_ID") else ""),
        headers={"Authorization": f"Bearer {os.environ.get('VERCEL_TOKEN', 'dummy')}"},
        json={"name": VERCEL_PROJECT, "files": files, "target": "production",
              "projectSettings": {"framework": None, "buildCommand": None, "outputDirectory": None}},
        timeout=60,
    )
    if not r.ok:
        sys.exit(f"Vercel error {r.status_code}: {r.text[:500]}")
    d = r.json()
    print(f"deployment {d.get('id')} state={d.get('readyState')}")
    print("url:", "https://" + d.get("url", ""))
    for alias in d.get("alias", []):
        print("alias: https://" + alias)


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("data")
    sp = sub.add_parser("space")
    sp.add_argument("--origins", default="*", help="comma-separated origins allowed to call the API")
    sub.add_parser("status")
    w = sub.add_parser("web")
    w.add_argument("--api", help="API base URL (default: the Space URL)")
    w.add_argument("--pages", default="index.html,technology.html", help="comma-separated pages from app/ to ship")
    args = ap.parse_args()
    {"data": cmd_data, "space": cmd_space, "status": cmd_status, "web": cmd_web}[args.cmd](args)


if __name__ == "__main__":
    main()
