MediaDesk 安装说明（macOS，无 Apple 开发者证书版本）

本应用没有使用 Apple Developer ID 签名/公证（ad-hoc 本地自签，无证书），
因此 macOS 首次打开可能会提示“无法验证开发者”或拦截运行。这不是病毒，
按下面任一方式处理一次即可，之后正常双击打开：

方式一（推荐）：双击本 DMG 里的 fix-quarantine.command
  - 若系统拦截该脚本本身：右键点它 →「打开」→ 再点「打开」确认一次；
  - 看到“已解除隔离属性”后，直接双击 MediaDesk.app。

方式二：右键 MediaDesk.app →「打开」→ 在弹窗里点「打开」。

方式三（终端）：xattr -dr com.apple.quarantine /Applications/MediaDesk.app

运行要求：macOS 13+，本机装有 Google Chrome（窗口由 Chrome 独立窗承载）、
Microsoft Edge 或 Chromium 均可。本应用是单二进制，数据在
~/MediaDeskWorkspace，密钥本地文件保存，不访问系统钥匙串。
