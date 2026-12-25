# Changelog

## 0.1.1

- Phase 1G：期权目录先扩充到 70 个新浪可用品种，再按合约最大持仓量 ≥500 手保留 61 个活跃品种，并与 radar 期权目录保持同步；入口用查询串重新加载引擎，修复 DSH 插件热重载后仍使用旧模块内期权目录的问题。

## 0.1.0

- Phase 0 初始实现：Host 服务、公共目录/日历、新浪快照、缓存/限流基础与 standalone/pure 导出。
- Phase 1A：新浪日线/分钟线、东财加权日线（实例级访客 Cookie 会话）、`getDailyBars`/`getIntradayBars`、序列隔离与 CM 加权能力保护。
- Phase 1B：指数/外盘快照、指数日线、期权元数据/期权链、现货表、仓单、参考序列与资讯适配器；radar、ribbon、basis-watch 三个插件迁移到共享底座。
- Phase 1C：legacy HTTP 错误统一分类/有限重试、东财加权空结果全市场快照兜底、`getEnergyRef`/`getWarrantCodeMap` 公共化、basis/radar CLI 切到 standalone、移除 radar 主路径旧快照辅助。
- Phase 1D：legacy 请求上下文透传 `fetchImpl`/`AbortSignal`、三连失败来源冷却、Standard Schema `Config`、`ctx.logger` 故障日志；旧 eastmoney/http/snapshot 实现改为兼容导出，新增取消/冷却/配置测试。
- Phase 1E：审查修复——`force`/`fresh` 仅绕过新鲜度仍可回退旧值；index/foreign 降级保留行级 stale；期权 single-flight 使用下游 waiter 隔离信号；network 与 capability 错误区分；basis 旧值 meta/行级 stale 透传；ribbon 清理全部 legacy 函数并输出 kline meta。
- Phase 1F：修复东财加权日线请求抛网络错误时未进入全市场快照兜底，导致 radar 刷新连续失败并触发熔断；快照兜底带出降级 warning，部分市场失败时缩短缓存 TTL，补回归测试。
