# 雷达数据层证据（Issue #40）

- `youtube-search.fixture.json`、`github-search.fixture.json`、`ai-rss.fixture.json`、`user-import.csv`：四类离线源 fixture。
- `radar-search-sample.json`：四源入库后的搜索 DTO（含赞粉比 0.2/0.1/0.04/null 等）。
- `radar-audit-sample.jsonl`：源/许可/结果/error_code 审计；不含正文、密钥或绝对路径。
- `radar-tests.log`：测试、覆盖率和合规结论。
- 初始雷达为空库；未内置目标站点 3052 条数据，也没有抓取脚本。
