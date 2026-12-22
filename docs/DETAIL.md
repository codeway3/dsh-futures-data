# Futures data service

共享的 DSH Host-only 期货数据服务。它通过 `ctx.futuresData` 为 radar、ribbon 和 basis-watch 提供数据来源，不提供业务界面。当前为 Phase 0–1E 实现（`0.1.0`）。

## 当前范围

- 公共期货目录（87 个品种，含乘数、别名、上市日、合约月份）、交易日历（2024–2027）、市场级与品种级时段；
- 新浪期货/指数/外盘快照、日线和分钟线；东财加权/指数日线（独立访客 Cookie 会话、空权重 K 线的全市场持仓量快照兜底）；新浪期权页与期权链；100ppi/Mysteel 现货表、东财仓单、Brent/FX/SCFIS/中金所公告、Brent×USDCNY 快照、仓单代码表、五路资讯源；
- `getQuotes`、`getDailyBars`、`getIntradayBars`、`getOptionMeta`、`getOptionChain`、`getSpotTable`、`getWarrants`、`getWarrantCodeMap`、`getReference`、`getEnergyRef`、`getNews`、`getEastmoneyMarketSnapshot`、`getCatalog({at})`、`getCalendarInfo`、`getMarketSession`、`getMarketState({code,at?})`、`getHealth`、`searchProducts`；
- 无 Cordis 的 `dsh-futures-data/standalone` 与 `dsh-futures-data/pure/*` 入口；
- Host 服务健康诊断。

## 尚未覆盖

期权到期日计算仍由应用负责；radar/ribbon/basis 主路径走 `ctx.futuresData`，basis/radar 离线 CLI 使用 `standalone` 客户端。旧适配器已抛分类后的 `FuturesDataError`，支持有限重试、AbortSignal 透传、连续失败 60 秒冷却与 stale；提供 Standard Schema `Config` 与基础结构化日志。第一版只提供内存缓存，不保存应用的策略、告警、持仓或长期业务数据。
