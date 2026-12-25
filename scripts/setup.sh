#!/usr/bin/env bash
set -euo pipefail
CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")/.."

fail() { echo "$*" >&2; exit 1; }

# Download into a private temporary directory and verify before extraction.
work=
trap 'if [[ -n "$work" ]]; then rm -rf -- "$work"; fi' EXIT
unpack() {
    local url=$1 digest=$2 actual attempt
    if [[ -z "$work" ]]; then work=$(mktemp -d); fi
    echo "Downloading ${url##*/} ..."
    if command -v curl >/dev/null; then
        for attempt in 1 2 3; do
            curl -fL -C - --connect-timeout 15 --speed-limit 1024 --speed-time 45 \
                -o "$work/package.tar.gz" "$url" && break
            [[ $attempt != 3 ]] || fail "Download failed. Run setup again."
        done
    elif command -v wget >/dev/null; then
        wget -c -O "$work/package.tar.gz" "$url"
    else
        fail "Install curl or wget and run setup again."
    fi
    if command -v sha256sum >/dev/null; then
        actual=$(sha256sum "$work/package.tar.gz")
    else
        actual=$(shasum -a 256 "$work/package.tar.gz")
    fi
    [[ ${actual%% *} == "$digest" ]] || fail "SHA-256 mismatch. Download discarded."
    tar -xzf "$work/package.tar.gz" -C "$work"
    rm "$work/package.tar.gz"
}

install_python() {
    local target digest
    case "$(uname -s)-$(uname -m)" in
        Linux-x86_64) target=x86_64-unknown-linux-gnu
            digest=482ab7e324d42b0701f9ae88a8a86e9591b84a9a89d69e91d760796474609aad ;;
        Linux-aarch64|Linux-arm64) target=aarch64-unknown-linux-gnu
            digest=377068f63325422b75679c9c1b3f9a73d5630ea545b289cfe4bc6b969dfd1c20 ;;
        Darwin-arm64) target=aarch64-apple-darwin
            digest=608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255 ;;
        Darwin-x86_64) target=x86_64-apple-darwin
            digest=c6383b7e07bfda82bde259e716b1a66b57e794601bc883c4a60a14d5685fa995 ;;
        *) fail "Install Python 3.11+ with venv on this platform, then rerun setup." ;;
    esac
    local release=https://github.com/astral-sh/python-build-standalone/releases/download/20261215
    unpack "$release/cpython-3.12.16%2B20261215-$target-install_only_stripped.tar.gz" "$digest"
    mkdir .venv
    mv "$work/python" .venv/runtime
    .venv/runtime/bin/python3 -m venv .venv
}

has_ffmpeg() { command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null; }
if ! has_ffmpeg; then
    echo "Installing FFmpeg using the system package manager ..."
    admin=()
    if [[ $EUID -ne 0 ]]; then admin=(sudo); fi
    if [[ $(uname -s) == Darwin ]]; then
        command -v brew >/dev/null || fail "Install Homebrew from https://brew.sh/ or install FFmpeg, then rerun setup."
        brew install ffmpeg
    elif command -v apt-get >/dev/null; then
        "${admin[@]}" apt-get update
        "${admin[@]}" apt-get install -y ffmpeg
    elif command -v dnf >/dev/null; then
        "${admin[@]}" dnf install -y ffmpeg-free
    elif command -v pacman >/dev/null; then
        "${admin[@]}" pacman -S --needed ffmpeg
    fi
    has_ffmpeg || fail "Install FFmpeg (ffmpeg and ffprobe) from https://ffmpeg.org/download.html and rerun setup."
fi

if [[ ! -e .venv && ! -L .venv ]]; then
    # The macOS /usr/bin/python3 stub can launch the developer tools installer.
    if [[ $(uname -s) == Darwin && $(command -v python3 || true) == /usr/bin/python3 ]]; then
        install_python
    elif python3 -c 'import ensurepip, venv, sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then
        python3 -m venv .venv
    else
        install_python
    fi
fi

python=.venv/bin/python
[[ -f .venv/pyvenv.cfg ]] && "$python" -c 'import sys; sys.exit(sys.prefix == sys.base_prefix or sys.version_info < (3, 11))' ||
    fail "Incompatible .venv. Move it aside and rerun setup."
"$python" -m pip --require-virtualenv install -r requirements.txt

if [[ ! -e .env && ! -L .env ]]; then
    (umask 077; cp -n .env.example .env)
fi
echo "Ready. Set FINNOX_API_TOKEN in .env, then run from the project root:"
echo "  bash scripts/start.sh"
