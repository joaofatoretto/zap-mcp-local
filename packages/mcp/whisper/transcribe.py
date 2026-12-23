"""Transcrição local de uma mensagem de voz (sessão 5.1), chamada pelo MCP do Zap (packages/mcp/src/transcribe.ts).

O áudio chega pelo stdin e o resultado sai pelo stdout, numa linha JSON; nada é escrito em disco nem em log. Tudo roda sem rede: o
modelo só é aberto de arquivos locais (cache do Hugging Face ou uma pasta), e uma tentativa de conexão derruba a transcrição. Uma
falha sai só com um código, nunca com a mensagem, que poderia trazer caminhos ou conteúdo.

Instalação: scripts/whisper-setup.sh. O Python é o do virtualenv que ele cria.
"""

import argparse
import ctypes
import io
import json
import os
import signal
import sys

# Antes de importar o huggingface_hub, que lê estas variáveis no import.
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

REPOS = {
    "tiny": "Systran/faster-whisper-tiny",
    "base": "Systran/faster-whisper-base",
    "small": "Systran/faster-whisper-small",
    "medium": "Systran/faster-whisper-medium",
    "large-v3": "Systran/faster-whisper-large-v3",
    "large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
}
# Os arquivos do modelo que o faster-whisper usa (os mesmos que ele baixa).
MODEL_FILES = ["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.*"]
# O modelo de cada aparelho quando ninguém escolheu um (medidas em docs/arquitetura.md, "Transcrição local").
DEFAULT_MODEL = {"cuda": "large-v3-turbo", "cpu": "small"}
COMPUTE_TYPE = {"cuda": "int8_float16", "cpu": "int8"}
# Abaixo disto a detecção de idioma num áudio curto erra demais: fica o português.
LANGUAGE_MIN_PROBABILITY = 0.8
SAMPLE_RATE = 16000


class Failure(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def block_network():
    """Nenhuma conexão sai deste processo, nem por engano de uma biblioteca."""

    def hook(event, _args):
        if event in ("socket.connect", "socket.getaddrinfo", "socket.sendto"):
            raise Failure("NETWORK_BLOCKED")

    sys.addaudithook(hook)


def die_with_parent():
    """Se o MCP morrer, o núcleo do Linux encerra este processo: sozinho ele seguiria usando a GPU, sem prazo."""
    PR_SET_PDEATHSIG = 1
    ctypes.CDLL(None).prctl(PR_SET_PDEATHSIG, signal.SIGKILL)


def model_dir(name):
    """A pasta local do modelo, ou MODEL_MISSING. Nunca baixa."""
    if os.path.isabs(name):
        if os.path.isfile(os.path.join(name, "model.bin")):
            return name
        raise Failure("MODEL_MISSING")
    if name not in REPOS:
        raise Failure("BAD_MODEL")
    from huggingface_hub import snapshot_download

    try:
        path = snapshot_download(REPOS[name], allow_patterns=MODEL_FILES, local_files_only=True)
    except Exception:
        raise Failure("MODEL_MISSING") from None
    if not os.path.isfile(os.path.join(path, "model.bin")):
        raise Failure("MODEL_MISSING")
    return path


def preload_cuda_libraries():
    """O ctranslate2 abre o cuBLAS e o cuDNN pelo nome; os do virtualenv não estão no caminho de busca do sistema."""
    import glob
    import sysconfig

    base = os.path.join(sysconfig.get_paths()["purelib"], "nvidia")
    for pattern in ("cublas/lib/libcublas*.so*", "cudnn/lib/libcudnn*.so*"):
        for path in sorted(glob.glob(os.path.join(base, pattern))):
            try:
                ctypes.CDLL(path, mode=ctypes.RTLD_GLOBAL)
            except OSError:
                pass


def has_cuda():
    try:
        import ctranslate2

        return ctranslate2.get_cuda_device_count() > 0
    except Exception:
        return False


def transcribe(audio, device, wanted):
    name = DEFAULT_MODEL[device] if wanted == "auto" else wanted
    path = model_dir(name)
    if device == "cuda":
        preload_cuda_libraries()
    from faster_whisper import WhisperModel

    threads = min(8, os.cpu_count() or 4)
    model = WhisperModel(path, device=device, compute_type=COMPUTE_TYPE[device], cpu_threads=threads, local_files_only=True)

    def run(language):
        # vad_filter: sem ele o Whisper inventa frases nos silêncios. condition_on_previous_text: sem ele não repete em laço.
        return model.transcribe(audio, language=language, beam_size=5, vad_filter=True, condition_on_previous_text=False)

    segments, info = run(None)
    language = info.language
    if language != "pt" and info.language_probability < LANGUAGE_MIN_PROBABILITY:
        language = "pt"
        segments, info = run(language)
    text = " ".join(s.text.strip() for s in segments).strip()
    return {"ok": True, "text": text, "language": language, "model": "custom" if os.path.isabs(name) else name, "device": device,
            "seconds": round(len(audio) / SAMPLE_RATE, 1)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--device", choices=("auto", "cuda", "cpu"), default="auto")
    parser.add_argument("--model", default="auto")
    args = parser.parse_args()
    die_with_parent()
    block_network()

    import av
    from faster_whisper.audio import decode_audio

    try:
        audio = decode_audio(io.BytesIO(sys.stdin.buffer.read()), sampling_rate=SAMPLE_RATE)
    except (av.error.FFmpegError, IndexError):  # IndexError: um arquivo sem faixa de áudio
        raise Failure("BAD_AUDIO") from None

    if args.device == "cpu" or (args.device == "auto" and not has_cuda()):
        return transcribe(audio, "cpu", args.model)
    try:
        return transcribe(audio, "cuda", args.model)
    except Exception as err:
        # Sem memória livre na GPU, bibliotecas CUDA ausentes, modelo da GPU não baixado: a CPU ainda pode resolver.
        if args.device == "cuda":
            raise err if isinstance(err, Failure) else Failure("CUDA_FAILED") from None
        return transcribe(audio, "cpu", args.model)


if __name__ == "__main__":
    # Só esta saída usa o stdout: o que uma biblioteca escrever nele vai para o nada.
    out = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(os.open(os.devnull, os.O_WRONLY), 1)
    try:
        result = main()
    except Failure as err:
        result = {"ok": False, "code": err.code}
    except MemoryError:
        result = {"ok": False, "code": "NO_MEMORY"}
    except Exception:
        result = {"ok": False, "code": "FAILED"}
    out.write(json.dumps(result) + "\n")
    out.flush()
    sys.exit(0 if result["ok"] else 1)
