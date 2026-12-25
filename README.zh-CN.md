# Finnox 视频情绪分析 Demo

[English](README.md) · **简体中文**

上传一段视频，查看情绪随时间的变化。支持本地视频库、视频回放、情绪时间线、片段详情和分析历史。

[快速在线体验](https://www.finnox.cn/zh/playground)

![视频情绪分析界面（模拟结果）](assets/emotion-preview.png)

[使用说明](#使用说明) · [目录结构](#目录结构) · [快速开始](#快速开始) · [Docker 部署](#docker-部署) · [许可证](#许可证)

## 使用说明

- **本地视频库**：上传、搜索和浏览视频。
- **情绪时间线**：相邻且情绪相同的时间片合并显示，在情绪变化处划分；色带与播放进度同步，支持拖动定位。
- **结果详情**：在主页面并排查看视频、情绪片段、全片摘要与说话人意图；视觉、音频、文本和综合说明按接口实际返回的内容展示。
- **分析历史**：保留同一视频的多次分析结果，可切换查看。

## 目录结构

```text
emotion_fastdemo/
├── README.md              # 英文说明
├── README.zh-CN.md        # 简体中文说明
├── compose.yaml           # Docker 服务与数据卷
├── scripts/
│   ├── Dockerfile         # 构建应用镜像
│   ├── docker.sh          # Linux 和 macOS 容器部署
│   ├── docker.cmd         # Windows 容器部署
│   ├── setup.sh           # Linux 和 macOS 环境配置
│   ├── setup.cmd          # Windows 环境配置
│   ├── start.sh           # Linux 和 macOS 启动服务
│   └── start.cmd          # Windows 启动服务
├── LICENSE                # MIT 许可证
├── .env.example           # API 与本地存储配置模板
├── requirements.txt       # Python 运行依赖
├── app/
│   ├── main.py            # 网页、视频库与分析接口
│   ├── config.py          # 服务端配置
│   ├── finnox.py          # Finnox 上传与任务查询
│   ├── repository.py      # SQLite 记录与本地存储
│   └── static/            # 原生 HTML、CSS、JavaScript 页面
├── assets/                # README 界面截图
└── storage/               # 运行时数据，自动创建并由 Git 忽略
```

## 快速开始

### 1. 一键配置环境

在项目根目录执行对应系统的命令，无需预装 Python。

| 系统 | 命令 |
| --- | --- |
| Linux、macOS | `bash scripts/setup.sh` |
| Windows | `.\scripts\setup.cmd` |

脚本会优先复用兼容的 Python 环境，缺少时自动下载并校验 Python 3.12，安装到项目的 `.venv` 目录。随后安装项目依赖，首次运行时将 [.env.example](.env.example) 复制为 `.env`。重复运行会保留已有配置。

缺少 [FFmpeg](https://ffmpeg.org/download.html) 时，脚本会调用 Linux 系统包管理器、macOS 的 [Homebrew](https://brew.sh/zh-cn/) 或 Windows 的 [WinGet](https://learn.microsoft.com/zh-cn/windows/package-manager/winget/) 安装，可能需要管理员权限。

### 2. 配置 API

在 Finnox 开放平台开通账号并获取 Token，将令牌填入项目根目录的 `.env`。

```dotenv
FINNOX_API_TOKEN=你的_Finnox_Token
```

`FINNOX_API_BASE` 以 Finnox 开放平台 API 文档为准。可通过 `LOCAL_STORAGE_DIR` 修改本地数据目录，默认为项目下的 `storage/`。

### 3. 启动

| 系统 | 启动命令 |
| --- | --- |
| Linux、macOS | `bash scripts/start.sh` |
| Windows | `.\scripts\start.cmd` |

打开 **[http://127.0.0.1:8013](http://127.0.0.1:8013)**。在终端按 `Ctrl+C` 停止服务。

## Docker 部署

镜像包含 Python 和 FFmpeg，可跳过本机环境配置。安装并启动带有 [Docker Compose](https://docs.docker.com/compose/install/) 的 Docker，在项目根目录执行以下命令。

| 系统 | 初始化配置 | 构建并启动 | 停止 |
| --- | --- | --- | --- |
| Linux、macOS | `bash scripts/docker.sh init` | `bash scripts/docker.sh` | `bash scripts/docker.sh down` |
| Windows | `.\scripts\docker.cmd init` | `.\scripts\docker.cmd` | `.\scripts\docker.cmd down` |

首次部署时，先执行初始化命令，从 `.env.example` 创建 `.env`，填入 `FINNOX_API_TOKEN` 后再启动。修改配置后，再次执行启动命令即可。

启动后打开 [http://127.0.0.1:8013](http://127.0.0.1:8013)。如需更换本机端口，在 `.env` 中设置 `WEB_PORT`。

视频和分析记录保存在独立的 Docker 数据卷中，与本机直接运行时的数据分开。停止服务后数据会保留。

## 许可证

本项目采用 [MIT License](LICENSE)。Finnox API 的账号权限、计费与服务条款由服务提供方管理。
