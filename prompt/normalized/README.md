# 规范化提示词目录

> 原始文件保留在 `prompt/`；本目录是本轮清洗后的审阅副本。

| Code | Name | Kind | Stage | Source |
|---|---|---|---|---|
| `general.plan.combined` | 全平台品类主图详情页通用 SOP（含跨境） | `planner` | `plan` | `全平台品类主图详情页通用 SOP（含跨境）` |
| `general.plan.detail` | 平台品类详情页生成（含跨境电商） | `planner` | `plan` | `平台品类详情页生成（含跨境电商）` |
| `general.plan.main` | 全平台品类主图提示词 SOP（可选模特与人脸规则） | `planner` | `plan` | `全平台品类主图提示词 SOP（可选模特与人脸规则）` |
| `general.plan.detail.reverse` | 爆品详情页反推通用SOP（升级版） | `planner` | `plan` | `爆品详情页反推通用SOP（升级版）` |
| `general.plan.main.reverse` | 04 爆品主图反推通用SOP | `planner` | `plan` | `04 爆品主图反推通用SOP` |
| `electronics.plan.combined` | 3C数码类主图与详情页生图 SOP | `planner` | `plan` | `3C数码类主图与详情页生图 SOP` |
| `beauty.plan.main` | 美妆日化类主图整套生图提示词 | `planner` | `plan` | `美妆日化类主图整套生图提示词` |
| `household.plan.main` | 百货杯壶类主图整套生图提示词 | `planner` | `plan` | `百货杯壶类主图整套生图提示词` |
| `household.plan.detail` | 百货杯壶类详情页整套生图提示词 | `planner` | `plan` | `百货杯壶类详情页整套生图提示词` |
| `food.plan.main` | 美食类主图整套生图提示词 | `planner` | `plan` | `美食类主图整套生图提示词` |
| `food.plan.detail` | 美食类详情页整套生图提示词 | `planner` | `plan` | `美食类详情页整套生图提示词` |
| `apparel.plan.detail` | 服饰类详情页整套生图提示词 | `planner` | `plan` | `服饰类详情页整套生图提示词` |
| `furniture.plan.detail` | 家具类详情页整套生图提示词 | `planner` | `plan` | `家具类详情页整套生图提示词` |
| `seafood.plan.main` | 海产品主图提示词 | `planner` | `plan` | `海产品主图提示词` |
| `seafood.plan.detail` | 海产品详情页提示词 | `planner` | `plan` | `海产品详情页提示词` |
| `seafood.plan.combined` | 海产品整套生成提示词 | `planner` | `plan` | `海产品整套生成提示词` |
| `general.base_refine` | 产品图转干净产品底图 | `direct_generation` | `base_refine` | `产品图转干净产品底图返修提示词` |
| `general.repair.product_drift` | 外观跑偏返修 | `repair` | `task_image` | `外观跑品返修` |
| `general.repair.text` | 图中文字错误返修 | `repair` | `task_image` | `文字错误返修` |
| `general.repair.factuality` | 信息真实性返修 | `repair` | `task_image` | `信息虚构返修` |
| `general.repair.design` | 商业设计完成度返修 | `repair` | `task_image` | `设计普通返修` |

## 商品套图

迁移 `068` 首次发布下列 8 份模板，重放保留后续编辑与退役决定。

| 文件 | Code | Stage | 用途 |
|---|---|---|---|
| `suite-domain-rule-electronics.md` | `suite.domain.electronics` | `suite_domain_rule` | 3C数码 |
| `suite-domain-rule-beauty.md` | `suite.domain.beauty` | `suite_domain_rule` | 美妆个护 |
| `suite-domain-rule-apparel.md` | `suite.domain.apparel` | `suite_domain_rule` | 服饰鞋包 |
| `suite-domain-rule-food.md` | `suite.domain.food` | `suite_domain_rule` | 食品饮料 |
| `suite-domain-rule-furniture.md` | `suite.domain.furniture` | `suite_domain_rule` | 家具家装 |
| `suite-domain-rule-household.md` | `suite.domain.household` | `suite_domain_rule` | 百货杯壶 |
| `suite-domain-rule-seafood.md` | `suite.domain.seafood` | `suite_domain_rule` | 生鲜海产 |
| `suite-ai-write.md` | `suite.ai-write` | `suite_ai_write` | 根据原图和可选商品卡生成结构化简报 |

结构规划优先采用手选品类，自动识别的置信度达到 0.7 时才使用对应规则。类别规划只接收命中品类的规则与本批色板。四种单卡返修预设提炼自 `general-repair-*.md`，沿用原图或当前图重绘时均可选择，旧模板保持退役。

两阶段分组模板单独通过 `pnpm import-prompts --publish prompt/normalized/general-structure-plan-groups.md prompt/normalized/general-category-prompt-groups.md` 更新。发布前可将 `--publish` 换成 `--dry-run` 验证。

## A+详情

| 文件 | Code | Stage | 用途 |
|---|---|---|---|
| `aplus-plan.md` | `aplus.plan` | `aplus_plan` | 根据视觉风格和商品事实输出 `aplus-plan-v1`，为每个模块及尺寸独立规划画面 |
| `aplus-module-<code>.md` | `aplus.module.<code>` | `aplus_module_rule` | 按 `applicability.moduleCode` 读取，仅将所选规则拼入规划 |
| `aplus-image.md` | `aplus.image` | `aplus_image` | 将本模块画面要求、文案和尺寸包装成单图指令，保护中心安全区，背景满幅出血 |
| `aplus-ai-write.md` | `aplus.ai-write` | `aplus_ai_write` | 根据所选商品卡和上传的原图补写本批卖点与画面建议 |

16 个模块代码来自 [`APLUS_MODULES`](../../shared/aplus.ts)。方案在高级 A+ 两端共用文案，各自规划构图，`language=none` 时文案要求为空。视觉模型请求按提示词中列出的图片 ID 顺序附上原图缩略图，生图请求附上全部商品原图。

迁移 `043` 发布这 19 份模板的首版。`050` 根据实测调整规划、单图包装和 11 个模块规则，`051` 将 AI 帮写收敛为选卡后的补充建议，`052` 升级规划、单图包装和全部 16 个模块规则。`053` 将 AI 帮写收紧为 300 字以内的 3–4 条 A+ 详情图建议。修改 Markdown 后可用 `npm run import-prompts -- --publish prompt/normalized/aplus-*.md` 导入并发布新版本。迁移与导入使用相同的 Markdown 全文 SHA-256。迁移重跑会保留后续发布或退役状态。

## 清洗说明

- 一个运行时模板对应一个文件。
- 原始提示词正文放在 `System Prompt`，动态字段放在 `User Prompt Template`。
- 规划模板统一输出 `suite-plan-v1` JSON，服务端按 `items` 拆成卡片。
- 主图和详情页在同一规划模板中通过 `imageType` 区分；只有工作流不同才拆模板。
- 当前副本未覆盖原始文件，待人工审阅后再决定是否回写或导入数据库。

## 爆款视频

迁移 `056` 发布 16 份首版模板。编剧使用 `viral-video-script-plan.md`，按本批槽位组合 `viral-video-rule-<类型编码>.md` 的规则。13 个叶子类型来自 `shared/viral-video.ts`。帮写使用 `viral-video-ai-write.md`，达人肖像扩写使用 `viral-video-creator-prompt.md`。审阅修改后可用 `npm run import-prompts -- --dry-run prompt/normalized/viral-video-*.md` 验证。
