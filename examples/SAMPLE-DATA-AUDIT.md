# 示例数据复杂度审计

日期：2026-12-16
审计对象：`examples/data/` 与 `apps/studio/src/core/examples.ts` 中注册的示例数据。

## 1. 审计范围与判定标准

仓库共注册 189 个示例条目：

- 14 个流体 / 电磁相关条目按用户要求完全排除，不纳入结论：`example.fluid-cfd-coupler`（4）、`example.fluid`（1）、`example.fluid3d`（1）、`example.em-eigensolver`（6）、`example.electromag`（2）。
- 6 个内嵌资产不在 `examples/data/` 磁盘目录中：测试图案、图像处理测试图、4 个 AI 训练 CSV。
- 实际审计 169 个文件驱动示例。

文件大小不是唯一标准：CIF、DICOM、GLB、GeoJSON、XYZ 等格式天然紧凑，不能只按字节数否定。真正的问题分为三类：

1. **占位符 / 选择器冒充数据**：文件只包含一个 ID 或标题，真实内容全在插件内置常量里。
2. **参数预设冒充数据**：文件只有初值、阈值、场景开关，适合交互演示，但不能体现数据解析或科研计算能力。
3. **教学样本过小**：确实有数据，但记录数、重复数、变量数或时间跨度不足以支撑统计稳定性或复杂可视化。

量化结果：在 169 个纳入审计的文件中，66 个不超过 400 B（39%），95 个不超过 800 B（56%）。小文件数量本身不是问题，问题是其中相当一部分属于上述三类。

## 2. 结论摘要

最需要优先处理的不是“文件字节数最小的几个”，而是以下几组：

| 优先级 | 组别 | 问题性质 | 建议动作 |
| --- | --- | --- | --- |
| P0 ✅ 已完成 | 化学反应 14 个 `reaction-*.json` | 占位符 / ID 选择器 | 已改为自包含完整反应数据（物种/化学计量/分子几何/热化学键/单位与来源），见 `ergalics.chem-reaction/1` |
| P0 | CS 7 个示例 | 教学样本过小 / 参数预设 | 建立规模化的可复现 benchmark 数据集 |
| P0 | 生物 / 医学若干示例 | 单点、单重复、单倍样本 | 增加重复、位点数、时间跨度与来源元数据 |
| P0 | 环境 4 个示例 | 点位和时间跨度太少 | 做多站点、长期、带单位与不确定性的监测数据 |
| P1 | 通用可视化示例 | 记录数小、维度少 | 使用完整公开数据或更大规模确定性合成数据 |
| P1 | 视觉特效 21 个 `fx-*` | 参数预设，不是科研数据 | 保留但明确标注为“预设”，不要计入科研数据说服力 |
| P1 | 天文流水线 3 个 JSON | 只是模拟器配置 | 补充星表、测光序列或图像产物 |
| P1 | 光学 / 双摆 / 调律等 | 参数预设 | 保留为交互预设，另补扫描轨迹或实测/合成序列 |

## 3. P0：明显过于简单，建议优先替换

### 3.1 化学反应：`reaction-*.json` 共 14 个（✅ 已修复）

> 2026-12-16 更新：这 14 个文件已不再是 ID 选择器。它们现在携带完整反应定义（每个物种的分子几何、化学计量、热化学键、单位与来源元数据，2–11 KB），插件 `loadData` 优先读取文件内的定义，并保留对旧 ID-only 文件的兼容。wire 格式为 `ergalics.chem-reaction/1`，由 `catalog.ts` 的 `reactionToData` / `reactionFromData` 负责双向转换，并有对拍测试保证与内置 catalog 一致。

涉及文件：

- `reaction-ch4-o2.json`、`reaction-hcl-naoh.json`、`reaction-caco3-cao.json`、`reaction-cuo-h2.json`
- `reaction-c2h5oh-c2h4.json`、`reaction-nacl-electrolysis.json`、`reaction-c2h4-br2.json`
- `reaction-zn-hcl.json`、`reaction-agno3-nacl.json`、`reaction-ch4-cl2.json`
- `reaction-c2h5oh-o2.json`、`reaction-c6h6-h2.json`、`reaction-esterification.json`、`reaction-c7h8-kmno4.json`

证据：文件大小仅 94–154 B，典型内容是：

```json
{
  "reaction": "hcl-naoh",
  "titleZh": "盐酸中和氢氧化钠",
  "titleEn": "HCl neutralises NaOH"
}
```

插件 `packages/plugins/src/builtin/chem/reaction/plugin.ts:157-170` 只读取 `reaction` 字符串，随后从内置反应库构建物理场景。它们不是数据集，而是“加载某个内置预设”的选择器。示例对话框却用“动力学”等措辞描述，容易让人误以为文件包含实验数据。

升级方向：每个反应提供 `time / temperature / pressure / species concentrations / bond energy / observable` 等字段的轨迹数据，至少 200 个时间步；保留 reaction ID 作为元数据，而不是文件内容本体。来源应写清是文献数字化、合成模型还是实验数据，并附 seed 与单位。

### 3.2 计算机科学 7 个示例

| 文件 | 现状 | 问题 |
| --- | --- | --- |
| `cs-sort-input.csv` | 14 个整数，60 B | 只能演示动画，不能体现算法性能或复杂度 |
| `cs-bst-ops.csv` | 14 条插入/查找/删除，164 B | 树规模太小，AVL 旋转几乎不可见 |
| `cs-automata.txt` | 1 个正则 + 5 个测试串，142 B | 不足以展示 NFA/DFA 规模、最小化差异与边界反例 |
| `cs-crypto-params.json` | 1 组 RSA 小素数 + 1 组 AES 向量，164 B | 教学可以，无法体现 NIST 向量、timing 诊断或批量验证 |
| `cs-complexity-runs.csv` | 7 个合成时间点，85 B | 无重复测量、无置信区间，无法严谨拟合复杂度指数 |
| `cs-neuralviz-xor.json` | 4 点 XOR + 手工权重，466 B | 文档宣称 circle/spiral，但示例只有 XOR |
| `cs-netproto-scenario.json` | 20 RTT、5 个 RTT 样本，242 B | 没有包级事件或拥塞窗口轨迹，只有配置 |

升级方向：CS 套件应提供“可验证 benchmark 包”而不是单组教学参数：

- 排序：1k / 10k / 100k 三档，包含随机、已排序、逆序、少量重复、大量重复等分布。
- 数据结构：≥500 次操作脚本，记录期望树高、旋转次数、查找命中率。
- 自动机：≥20 个正则、≥100 个接受/拒绝测试串，含最小 DFA 状态数参考值。
- 密码学：NIST 向量 + 固定种子 timing profile，而不是一组小素数。
- 复杂度：每个规模 ≥30 次重复，提供均值、标准差和拟合指数参考值。
- 神经网络：补 circle / spiral 数据集各 ≥200 点，附 loss 曲线与决策边界基准。
- 网络协议：包级事件日志或逐 RTT cwnd/RTT/RTO 轨迹，而不是仅有场景配置。

### 3.3 生物 / 医学样本

| 文件 | 现状 | 问题 |
| --- | --- | --- |
| `bio-popgen-hwe.csv` | 1 行汇总计数 `52,96,50`，150 B | 只有聚合结果，不能展示个体级 VCF 解析或多位点分析 |
| `bio-popgen-example.vcf` | 1 个位点、10 个样本、2 条记录，470 B | 与“群体遗传”规模不匹配；注释还写着 198 个样本的计数 |
| `bio-enzyme-mild.csv` | 14 个浓度，每个 1 次测量，290 B | 无重复、无残差分布，无法支撑严谨参数区间 |
| `bio-epidemic-measles.json` | 只有 R₀、潜伏期、传染期、人口等参数，173 B | 是模型预设，不是观测数据 |
| `bio-epidemic-influenza.csv` | 约 5 周逐日新增，450 B | 时间跨度短，难以展示季节性、Rt 变化或模型拟合优势 |
| `med-epi-metapop-regions.csv` | 5 个区域，235 B | 区域数过少，迁移网络几乎无法显现 |
| `med-biostat-ae.csv` | 2 药 × 8 类不良事件，367 B | 能演示 PRR，但统计功效与多重校正展示不足 |
| `bio-seqalign-hemoglobin.fasta` | 真实 UniProt 序列，但只有 α/β 两条，384 B | 数据真实性好，但缺少多物种同源序列，无法展示 MSA/进化分析 |

升级方向：酶动力学改为 12 个浓度 × 4 次重复；VCF 扩到 ≥100 个样本 × ≥50 个位点并保留真实计数校验；流行病数据改为 ≥1 年周/日序列；序列比对立一套 ≥10 条同源蛋白的多序列 FASTA。

### 3.4 环境四件套

| 文件 | 现状 | 问题 |
| --- | --- | --- |
| `env-aqi-week.csv` | 7 天 × 6 污染物，312 B | 无明显季节结构，无法体现标准切换的差异稳定性 |
| `env-water-river.csv` | 4 个断面，326 B | 断面太少，空间梯度与异常检测都偏单薄 |
| `env-biodiversity-sites.csv` | 12 类群 × 3 样点，325 B | 能算多样性指数，但样本量偏教学化 |
| `env-carbon-pools.csv` | 4 个碳库、4 行通量，233 B | 没有时间序列，无法展示碳循环积分与守恒残差 |

升级方向：AQI 至少 1 年逐日记录；水质至少 12 个断面 × 12 个月；生物多样性做 10 个样点 × 50 个类群；碳循环提供 240 个月通量矩阵与参考稳态。所有文件应补单位、来源、缺失值标记与 seed。

## 4. P1：不是错误，但不足以体现科研级能力

### 4.1 通用可视化示例

以下文件都能完成插件演示，但规模偏“教学卡片”：

- `radar-data.csv`：4 款产品 × 5 个维度，191 B。
- `network-edges.csv`：15 节点 / 23 边，210 B。
- `parallel-data.csv`：鸢尾花只取 30 行，852 B；经典数据集应为 150 行。
- `bar-data.csv`：12 个月营收/成本，403 B。
- `sankey-data.csv`：20 条流，499 B。
- `bubble-data.csv`：30 个点，717 B。
- `boxplot-data.csv` / `violin-data.csv`：4 组 × 20 值，约 1 KB。
- `errorband-data.csv`：21 个测量点，370 B。
- `treemap-data.csv`：层级和体量都偏小，432 B。

建议：对“展示型”插件，至少把核心样例提升到 150–1000 条记录；网络图提升到 100–300 节点；雷达/桑基/树图提升到 30–80 条语义明确的边或节点。优先使用完整公开数据集（如完整 Iris、公开网络图、真实能源流向表），而不是继续手写小数表。

### 4.2 视觉特效预设

`fx-*` 共 21 个文件（sky 3、water 3、cloud 3、stars 3、misty 3、ocean 3、blackhole 3），大小多在 170–360 B。这些本质是渲染参数预设，例如相机、天空状态、粒子密度、噪声阈值，不是数据集。

建议保留，但需要在示例对话框中明确归类为“视觉预设”，不要与科研数据集混在同一“189 个数据集”口径里对外宣传。若希望它们展示更复杂能力，可升级为多层场景描述（图层、时间轴、光源、粒子场、后处理链），但仍不应称为科研数据。

### 4.3 天文流水线

`astro-sim-deep-field.json`、`astro-benchmark-photometry.json`、`astro-sim-noisy-short.json` 分别约 423–430 B，内容都是模拟器配置：frameSize、nStars、fwhmPx、exposureS、seed、thresholdSigma 等。

这些配置可以驱动插件生成结果，但文件本身不包含观测数据。建议补充：

- 合成星表 CSV（id、ra、dec、flux、magnitude、参考真值）。
- 测光时间序列 CSV（time、flux、flux_err、truth）。
- 至少一份小型 FITS 图像，演示真实数据格式入口。

### 4.4 其他参数预设

以下文件规模小是合理的，因为插件语义就是“初值/参数”，不应被误判为坏数据：

- `optics-convex-imaging.json`、`optics-concave-diverging.json`、`optics-prism-dispersion.json`：光学元件布局。
- `pendulum-chaos.json`、`pendulum-flip.json`：双摆初始条件。
- `tuning-just-intonation.csv`、`synth-presets.json`、`color-palettes.csv`：教学调律、合成器与调色板预设。

改进方式是“另加数据”，而不是把这些文件硬撑大：例如补一组参数扫描轨迹、频响测量、色盲仿真输入表等。

### 4.5 地球科学、统计与医学的次级问题

这些样例可用，但作为科研级展示偏薄：

- `geo-climate-*.csv`：每月 12 行，只能展示气候直方图的标准季节形态；可补多站点或 30 年月序列。
- `geo-pop-*.csv`：约 20 个年龄组，适合画金字塔；可补分性别人口与多年份。
- `geo-seismic-velocity.csv`：9 层 PREM 近似，适合展示速度模型；可补真实深度采样与不确定区间。
- `stats-doe.csv`：16 跑次 2³ 设计，含重复，结构正确但规模小；可补响应曲面验证点和残差。
- `stats-meta.csv`：12 项试验，可演示森林图；可扩到 30–50 项以展示异质性与偏倚检验。
- `med-circos-rearrangements.csv`：30 条事件，演示足够，科研展示偏小。
- `dataset.json`：结构化测量 JSON 只有约 20 行，适合格式演示，不适合展示大文件解析能力。

## 5. 明确不建议误判的项

以下文件虽然小或紧凑，但不应因为字节数被列入“过于简单”：

- 晶体 CIF：结构紧凑是格式特性，包含晶胞、对称性与原子位点。
- `med-phantom-slices.dcm`、模型文件（OBJ/PLY/GLB/GLTF/STL）、GeoJSON、点云 XYZ：二进制或几何格式天然高效。
- `em-cavity-degenerate.mtx`、`med-gwas-sim.csv`、`med-ecg-*.csv`、`ai-mnist.csv`、`nbody.json`、`protein.json`、`geo-terrain-demo-synthetic.asc`、`china-provinces.geojson`：已经是复杂数据，不适合作为“过简”案例。
- 用户明确排除的流体与电磁条目：本次不评价、不修改。

## 6. 建议执行顺序

1. **先修“假数据”**：14 个 `reaction-*.json` 明确改为选择器或替换为真实轨迹数据；二选一，不要继续以“动力学数据”名义展示 ID 文件。
2. **再做 CS benchmark 包**：这是最容易体现“科研级 + 可验证”的一组，且已有科研诊断内核可对接。
3. **补生物/环境 flagship 数据**：酶重复测量、多位点 VCF、一年 AQI、多断面水质。
4. **升级通用可视化样本**：完整 Iris、大规模网络图、真实能源流或多站点观测数据。
5. **重分类视觉与交互预设**：在示例对话框标注“参数预设”，不混入科研数据口径。
6. **统一元数据**：新增或升级的样例均应包含 `source`、`license`、`seed`、`units`、`expected_result` 与必要时的数据生成脚本。

## 7. 验收标准

后续任何“升级完成”的示例数据应同时满足：

- 数据规模与插件主张匹配：时间序列通常不少于 100 个点；统计样本不少于 200 行；空间数据不少于 50 个点或 64×64 网格。
- 有可核实真值或参考值：解析解、文献值、独立实现结果或固定 seed 的合成参数。
- 有明确语义：单位、来源、许可、seed、缺失值策略、字段说明。
- 可确定性复现：生成脚本纳入 `scripts/`，重跑后文件内容字节一致或差异可解释。
- 示例描述与文件内容一致：参数预设不得写成“数据集”，ID 选择器不得写成“动力学数据”。
- 测试覆盖：每个升级后的样例至少有一条加载测试，验证能解析、能运行、关键读数与参考值一致。
