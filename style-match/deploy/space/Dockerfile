# style-match search API for a Hugging Face Docker Space (CPU basic: 2 vCPU, 16 GB RAM).
FROM python:3.12-slim

RUN useradd -m -u 1000 user
WORKDIR /home/user/app

COPY requirements.txt .
RUN pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir -r requirements.txt

USER user
ENV HOME=/home/user HF_HOME=/home/user/.cache/huggingface PYTHONUNBUFFERED=1
# Bake the fashion model into the image so a cold start doesn't download 800 MB.
RUN python -c "import open_clip as oc; m='hf-hub:Marqo/marqo-fashionSigLIP'; oc.create_model_and_transforms(m); oc.get_tokenizer(m)"

COPY --chown=user . .
EXPOSE 7860
# The catalog/fingerprints are fetched at startup from STYLE_MATCH_DATA_REPO using the HF_TOKEN secret.
CMD ["uvicorn", "app.server:app", "--host", "0.0.0.0", "--port", "7860"]
