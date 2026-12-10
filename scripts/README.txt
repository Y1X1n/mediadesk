MediaDesk（Go 单二进制版）安装说明
====================================

本包不需要 Apple 开发者证书、不需要签名、没有 .app 也没有 DMG：
就是一个 mediadesk-go 二进制 + 一键安装脚本（参考麦田的分发方式）。

要求：macOS 13 或更高版本；本机装有 Google Chrome / Microsoft Edge /
Chromium 任意一款（专用 Chrome 窗口与采集都依赖它）。

方式一：一键安装（推荐，带开机自启）
  在本目录打开终端，运行：
      ./install.sh
  它会把二进制装到 ~/mediadesk/，注册 launchd 守护进程
  （com.mediadesk.daemon，开机自启、异常自动重启），
  然后在浏览器打开仪表盘 http://127.0.0.1:17654/ 。
  日志在 ~/mediadesk/daemon.log。
  卸载自启：~/mediadesk/install.sh --uninstall

方式二：双击直开
  双击 start-mediadesk.command：直接以专用 Chrome 独立窗口打开应用，
  关窗即退出。保持弹出的终端窗口开着即可。

数据与隐私
  - 工作区数据库仍是 ~/MediaDeskWorkspace/mediadesk.db（与旧版互通）。
  - API 密钥只存在本机数据目录的 secrets.json（0600），不进系统钥匙串。
  - 服务只监听 127.0.0.1，本机之外连不进来。
