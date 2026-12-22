# dsh-futures-data

DSH 期货插件的共享数据底座。设计文档见工作区文档库中的《DSH 期货数据底座详细设计》v0.4.1；当前为 **Phase 0–1E** 实现（`0.1.0`）。

## Host 接入

```js
export const inject = ['webServer', 'futuresData']
const { data, meta } = await ctx.futuresData.getQuotes(['RB0'])
```

已实现：`getQuotes`（新浪 `futures` / `index` / `foreign` 快照）、`getDailyBars`（`main` 新浪 / `weighted` 东财 / `index` 东财）、`getIntradayBars`（新浪 5/15/30/60 分钟）、`getOptionMeta`/`getOptionChain`、`getSpotTable`（100ppi / Mysteel 葵油）、`getWarrants`、`getWarrantCodeMap`、`getReference`（Brent / FX / SCFIS / 中金所公告）、`getEnergyRef`、`getNews`（粮油网 / 中金所 / 金十 / 东财 / 新浪 7×24）、`getEastmoneyMarketSnapshot`（全市场暂定日线快照）、`getCatalog({at})`、`getCalendarInfo`、`getMarketSession`、`getMarketState({code,at?})`、`getHealth`、`searchProducts`。服务通过函数插件 + `ctx.provide` 注册，不依赖 `@deepseek-ai/cordis` 裸包。

## 无宿主入口

```js
import { createClient } from 'dsh-futures-data/standalone'
const client = createClient({ fetchImpl: fetch, now: Date.now })
const { data } = await client.getQuotes(['RB0'])
await client.dispose()

import { parseSnapshotText } from 'dsh-futures-data/pure/quotes'
```

## 当前边界

- 不提供业务 UI；不注册 HTTP 路由或 Agent 工具。
- 东财加权日线为空时已接入全市场当日快照聚合兜底（按持仓量加权，标记为暂时值）；期权到期日仍由应用规则计算，底座提供最近月份与完整期权链。
- 旧来源错误已规范化为 `FuturesDataError`，并带超时/网络/解析/HTTP 分类与有限重试；CLI 脚本已切到 `dsh-futures-data/standalone`，旧测试仍可走 `legacy-sources` 兼容导出。
- legacy 适配器通过请求上下文接收 Host 的 `fetchImpl` 与 `AbortSignal`；连续 3 次失败后来源进入 60 秒冷却并返回 `RATE_LIMITED`，`getHealth().policies` 可见。
- 提供 Standard Schema `Config`（Cordis 启动前校验并规范化配置）和基于 `ctx.logger` 的基础结构化故障日志。
- 不做长期落盘；只使用内存缓存。
- radar、ribbon、basis-watch 已接入共享服务；radar 运行时主路径不再调用旧快照辅助代码，旧文件仅保留给离线测试/脚本兼容。
