#!/usr/bin/env bash
# Instala a transcrição local das mensagens de voz (sessão 5.1), que é opcional: um virtualenv só do Zap, fora do repositório, com as
# versões fixas de packages/mcp/whisper/requirements.txt. É o único passo que usa a rede; a transcrição roda sem ela.
#
#   scripts/whisper-setup.sh                         cria ou atualiza o virtualenv
#   scripts/whisper-setup.sh --model large-v3-turbo  também baixa um modelo, se faltar (repita --model para vários)
#
# Pasta: ZAP_WHISPER_DIR (caminho absoluto) ou ~/.local/share/zap/whisper. Os modelos ficam no cache do Hugging Face
# (~/.cache/huggingface/hub), que outros projetos podem usar também. Para remover, apague a pasta.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dir="${ZAP_WHISPER_DIR:-$HOME/.local/share/zap/whisper}"
models=()
while [ $# -gt 0 ]; do
  case "$1" in
    --model) models+=("${2:?--model precisa de um nome}"); shift 2 ;;
    *) echo "Opção desconhecida: $1" >&2; exit 2 ;;
  esac
done
for model in ${models[@]+"${models[@]}"}; do
  grep -qF "    \"$model\": " "$here/packages/mcp/whisper/transcribe.py" || { echo "Modelo desconhecido: $model (veja REPOS em packages/mcp/whisper/transcribe.py)." >&2; exit 2; }
done
case "$dir" in /*) ;; *) echo "ZAP_WHISPER_DIR precisa ser um caminho absoluto." >&2; exit 2 ;; esac
command -v uv >/dev/null || { echo "Falta o uv (https://docs.astral.sh/uv/)." >&2; exit 1; }

mkdir -p "$dir"
[ -x "$dir/venv/bin/python" ] || uv venv --python 3.12 "$dir/venv"
uv pip sync --python "$dir/venv/bin/python" --require-hashes "$here/packages/mcp/whisper/requirements.txt"

for model in ${models[@]+"${models[@]}"}; do
  "$dir/venv/bin/python" -I -B - "$here/packages/mcp/whisper" "$model" <<'PY'
import sys

sys.path.insert(0, sys.argv[1])
from transcribe import MODEL_FILES, REPOS  # deixa o huggingface_hub offline: religado abaixo, só neste processo
import os

os.environ["HF_HUB_OFFLINE"] = "0"
from huggingface_hub import snapshot_download

snapshot_download(REPOS[sys.argv[2]], allow_patterns=MODEL_FILES)
PY
  echo "Modelo $model pronto."
done
echo "Transcrição local instalada em $dir/venv."
