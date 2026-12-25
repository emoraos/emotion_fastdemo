# Finnox Video Emotion Analysis

**English** · [简体中文](README.zh-CN.md)

Upload a video and follow the changes in emotion as it plays. The demo keeps a local video library and lets you revisit previous analyses of the same recording.

[Try it online](https://www.finnox.cn/zh/playground) · [How to use](#how-to-use) · [Project layout](#project-layout) · [Quick start](#quick-start) · [Docker deployment](#docker-deployment) · [License](#license)

![Video playback, emotion timeline and analysis details with sample results](assets/emotion-preview.png)

## How to use

1. Choose or drag a video into the upload area. Upload it to the local library, where you can browse and search by name.
2. Select a video, choose the result language and start analysis. The server sends the video to Finnox.
3. Play the video or seek along the colored timeline. Adjacent segments with the same emotion appear as a single span. Select a span to jump to that point in the recording.
4. Review the summary, speaker intent and segment details beside the player. The visual, audio, text and combined explanations reflect the information returned by the API.
5. Select an earlier analysis from the history menu or run a new analysis of the same video.

## Project layout

```text
emotion_fastdemo/
├── README.md              # English guide
├── README.zh-CN.md        # Simplified Chinese guide
├── LICENSE                # MIT license
├── compose.yaml           # Docker service and volumes
├── scripts/
│   ├── Dockerfile         # Build the application image
│   ├── docker.sh          # Docker on Linux and macOS
│   ├── docker.cmd         # Docker on Windows
│   ├── setup.sh           # Linux and macOS setup
│   ├── setup.cmd          # Windows setup
│   ├── start.sh           # Start the server on Linux and macOS
│   └── start.cmd          # Start the server on Windows
├── .env.example           # API and local storage settings
├── requirements.txt       # Python dependencies
├── app/
│   ├── main.py            # Web page, video library and analysis routes
│   ├── config.py          # Server configuration
│   ├── finnox.py          # Media uploads and task status
│   ├── repository.py      # SQLite records and local storage
│   └── static/            # HTML, CSS and JavaScript
├── assets/                # README screenshot
└── storage/               # Created on first use
```

## Quick start

### 1. Set up the environment

Run the command for your platform from the project root. You don't need to install Python first.

| Platform | Command |
| --- | --- |
| Linux or macOS | `bash scripts/setup.sh` |
| Windows | `.\scripts\setup.cmd` |

Setup reuses a compatible Python environment or downloads a verified Python 3.12 runtime into `.venv`. It installs the dependencies and creates `.env` from [.env.example](.env.example) on first use. Rerunning setup keeps your settings.

If [FFmpeg](https://ffmpeg.org/download.html) is missing, setup uses your Linux package manager, [Homebrew](https://brew.sh/) on macOS or [WinGet](https://learn.microsoft.com/windows/package-manager/winget/) on Windows. This step may ask for administrator access.

### 2. Configure the API

Get a token from the Finnox Open Platform and enter it in the `.env` file at the project root.

```dotenv
FINNOX_API_TOKEN=your_finnox_token
```

For `FINNOX_API_BASE`, see the HTTP API guide on the Finnox Open Platform. Use `LOCAL_STORAGE_DIR` to change the local storage directory (default `storage/`).

### 3. Start the server

| Platform | Start command |
| --- | --- |
| Linux or macOS | `bash scripts/start.sh` |
| Windows | `.\scripts\start.cmd` |

Open [http://127.0.0.1:8013](http://127.0.0.1:8013) in your browser. Press `Ctrl+C` in the terminal to stop the server.

## Docker deployment

The image includes Python and FFmpeg, so you can skip local setup. Install and start Docker with [Docker Compose](https://docs.docker.com/compose/install/), then run these commands from the project root.

| Platform | Initialize | Build and start | Stop |
| --- | --- | --- | --- |
| Linux or macOS | `bash scripts/docker.sh init` | `bash scripts/docker.sh` | `bash scripts/docker.sh down` |
| Windows | `.\scripts\docker.cmd init` | `.\scripts\docker.cmd` | `.\scripts\docker.cmd down` |

On first use, run the initialization command to create `.env` from `.env.example`. Set `FINNOX_API_TOKEN` before starting the service. Run the start command again after changing the configuration.

Open [http://127.0.0.1:8013](http://127.0.0.1:8013). To change the host port, set `WEB_PORT` in `.env`.

Videos and analysis records persist in Docker volumes after shutdown. These volumes are separate from local development data.

## License

Distributed under the [MIT License](LICENSE). Finnox manages API access, pricing and service terms.
