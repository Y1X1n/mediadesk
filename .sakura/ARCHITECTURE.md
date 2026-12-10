# ARCHITECTURE.md（Full 模式冷文件：模块映射与架构决策）

## 模块映射与归属
- 前端 / 客户端：`frontend/src`（沿用旧渲染层页面与组件；禁止直接访问数据库或导入 Go 实现细节）
- 契约层：`frontend/src/api`（MediadeskApi 唯一契约：以 Wails 绑定实现，DTO 与旧版 shared/types 字段一致；事件流走绑定事件）
- 后端 / Host 服务：`internal/`（Go 服务按域拆分：store 数据访问、accounts/projects/settings/news/radar/topics/creators/analytics/publish/media/cards；domain 不依赖 Wails 与具体传输）
- 采集驱动：`internal/collectors`（专用 Chrome CDP 客户端自有实现；资料目录与端口派生与旧版一致）
- AI 边车（过渡）：`internal/aisidecar`（仅里程碑 5 前存在，经 localhost HTTP 调旧 Node pi 层；禁止新功能依赖此边界扩张）
- 数据持久化：`~/MediaDeskWorkspace/mediadesk.db`（现代 SQLite schema v5 兼容；Schema 变更必须附迁移并使受影响证据失效）+ 工作区透明文件目录
- 扩展桥：本机 39271 端口 HTTP 接口（与旧版令牌格式、路径、落盘语义完全兼容）

## 关键架构决策记录（ADR）
- `2026-12-10`：运行形态选 Wails v3 原生窗口 + Go 单二进制（参考 magpie 框架选型，clean-room 自有实现），替代 Electron 壳并将体积目标定为 50MB 内。
- `2026-12-10`：新仓与旧 Electron 仓同级独立，旧仓只读保护，避免未提交采集改动被迁移过程污染。
- `2026-12-10`：数据库与工作区完全兼容现有 v5 与目录结构，禁止另起数据格式。
- `2026-12-10`：采集唯一驱动为专用 Chrome CDP 主世界执行；Electron 隔离世界与扩展为辅助路径，不作为主路径承诺。
- `2026-12-10`：AI 层采用 Node 边车过渡策略，里程碑 5 原生化后摘除；边车只许 localhost 且令牌鉴权。
