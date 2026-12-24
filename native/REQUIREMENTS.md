# Ergalics Studio Rust 高性能数值核心需求文档（持续演进）

> 主题：将 `native/ergalics-core` 从「WebGPU 的 WASM 桥接层 + GPU CG 原型」演进为跨端统一的高性能数值核心。
> 本文档登记 Rust 能力线的完整需求，编号 `RS-*`，与 `PLUGIN-REQUIREMENTS.md`、`AGENT-REQUIREMENTS.md` 并列；跨文档引用以本文档编号为准。
> 原则：Rust 只承担「计算密集、数据密集、需要确定性与内存安全」的计算与数据平面；UI、React 状态、i18n、插件业务逻辑仍留在 TypeScript。

## 已有基础（v0.1.0 现状）

- 单 crate `native/ergalics-core`，7 个 `.rs` 共 1372 行；`cdylib + rlib`，依赖仅 `wasm-bindgen` 系列与 `serde`/`serde_json`（后者未使用）
- `device.rs` / `buffer.rs` / `compute.rs`：WebGPU adapter/device、buffer 管理、WGSL 编译与 bind group 调度
- `sparse.rs` / `solver.rs`：CSR SpMV WGSL 内核、GPU 共轭梯度迭代（f32，每轮少量读回判收敛）；注释规定 f64 级结果由 CPU 内核迭代精化
- `utils.rs`：文件魔数探测；前端 `apps/studio/src/core/wasm.ts` 负责加载、3 次重试与降级
- `native/.cargo/config.toml` 为 wasm32 开启 `--cfg=web_sys_unstable_apis`；CI `deploy.yml` 编译 WASM 并固定 `wasm-bindgen-cli 0.2.127`

### 现状缺口

| 维度 | 现状 | 目标 |
|---|---|---|
| 数值内核 | 仅 GPU CG + SpMV，CPU 侧为零 | CPU/GPU 双后端统一内核 |
| 精度 | 仅 f32，跨边界 `Vec<f32>` 拷贝 | f32/f64 双精度契约 + 零拷贝视图 |
| 宿主 | 仅浏览器 WASM | 浏览器 / Electron / Node / Android / Python |
| 测试 | 零 `#[test]`，无 `cargo test` | 单元测试 + 数值对拍 + 性能基线 |
| CI | `ci.yml` 用 `stub-native: true`，不编译 Rust | CI 真实编译并运行 Rust 门禁 |
| 工具链 | 无 `rust-toolchain.toml`，CLI 自动安装未锁版本 | 全链路版本钉死 |

---

## 一、可信基础（P0，先做）

### RS-1.1 工具链与构建确定性
- 功能：仓库根目录或 `native/` 增加 `rust-toolchain.toml`，钉死 stable 版本与 `wasm32-unknown-unknown` target；`scripts/build-wasm.mjs` 自动安装 `wasm-bindgen-cli` 时固定 `--version 0.2.127`，与 `Cargo.lock`、`deploy.yml` 一致。
- 参数：`channel`、`targets`、`components = ["rustfmt", "clippy"]`；`WASM_BINDGEN_VERSION = "0.2.127"`。
- 输出：任一干净 checkout 执行 `pnpm run build:wasm` 得到可复现的 `ergalics_core_bg.wasm`。
- 验证：连续两次构建产物 sha256 一致；`cargo check --target wasm32-unknown-unknown --locked --offline` 通过且 0 warning。
- 测试：CI 新增 `rust` job，执行 `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo check --locked`、`cargo test --locked`、`pnpm run build:wasm`；`ci.yml` 的 `stub-native` 改为仅在 `build-web` 独立 job 使用，不再跳过 Rust 编译。
- 联动：`deploy.yml`、`.github/actions/setup-web-build/action.yml`、`scripts/build-wasm.mjs`、`scripts/build-budget.mjs`。

### RS-1.2 既有代码清理
- 功能：清理 `device.rs` 的 `GpuInfo.adapter` 与 `webgpu_available` 死代码（或补齐 JS 导出）；移除 `Cargo.toml` 未使用的 `serde` / `serde_json`。
- 验收：`cargo clippy --all-targets -- -D warnings` 通过。

### RS-1.3 GPU CG 数值对拍
- 功能：为现有 `GpuConjugateGradient` 增加 Rust 侧单元测试与 CPU 内核对拍（不依赖真实 GPU 时以 CPU 参考实现验证算法逻辑）。
- 参数：SPD 对角占优矩阵规模 `n ∈ {16, 128, 1024}`，条件数 `κ ∈ {10, 1e3, 1e5}`，`tol ∈ {1e-6, 1e-9}`，固定 `seed`。
- 输出：解向量、迭代次数、相对残差 `‖b − A·x‖ / ‖b‖`、收敛标志。
- 验证：与 `packages/sci-kernels/src/fem/solve/cg.ts` 的解逐元素误差 < `1e-4`（f32 路径），相对残差满足 `tol`；至多 `n` 次迭代收敛；`b = 0`、奇异/非 SPD、空矩阵返回明确错误而非 panic。
- 复现与导出：固定 seed；结果纳入 `ResultRecord` 与 `repro.lock` 的求解器参数快照。
- 测试：小规模解析解、条件数扫描、非收敛上界、边界输入、确定性重跑逐位一致。
- 联动：`tests/stats/referenceCrossCheck.test.ts` 的对拍范式；`packages/sci-kernels/src/fem/solve/cg.ts`、`gpu/fem-gpu-device.ts`。

### RS-1.4 Rust 性能基线
- 功能：建立 Rust 侧基准（criterion），与 `bench/baseline.json` 中 TS 指标同 workload 对拍。
- 指标：`compute.matmul_gflops`（256×256×256，seed=7）、`compute.fft_ms`（n=4096，seed=11）、`compute.kmeans_ms`（20000×3，k=8，seed=23）、`fem.cg_ms`（SPD 稀疏矩阵，n=65536）。
- 验证：每个基准有 CI 门禁阈值；WASM 与原生构建分别记录，不混用。
- 联动：`bench/baseline.json`、`scripts/build-budget.mjs`、`bench.yml`。

---

## 二、统一 CPU/GPU 双后端数值内核（P1）

### RS-2.1 精度与误差契约
- 功能：定义全 crate 统一的数值契约 `NumericContract`：CPU 路径默认 f64，WASM SIMD/原生 GPU 路径 f32；提供迭代精化（iterative refinement）把 f32 初值提升到接近 f64 精度。
- 参数：`precision = "f64" | "f32"`，`refineSteps`（默认 1），`tol`，`maxIter`，`deterministicReduction = true`。
- 输出：`solution`、`residual`、`iterations`、`converged`、`precisionUsed`、`errorBound`。
- 验证：SPD FEM 系统下，1 轮精化后解相对误差较纯 f32 降低至少 2 个数量级；确定性归约顺序确保同输入同结果。
- 联动：`native/ergalics-core/src/solver.rs` 的精度契约注释、`ResultRecord` 精度字段。

### RS-2.2 FEM 求解器族迁移
- 功能：按优先级把 `packages/sci-kernels/src/fem/solve/` 的 CPU 内核迁至 Rust：先 `cg` / `precond` / `gmres`，再 `amg` / `multigrid` / `direct`，最后 `eigen` / `newton` / `transient`（`newmark`/`hht`）。
- 参数：与现有 TS 内核保持参数名与语义兼容（矩阵 CSR/CSC、rhs、初值、tol、maxIter、preconditioner）。
- 输出：与 TS 内核结构等价的 `SolveResult`，附残差历史与耗时。
- 验证：与现有 TS 内核及 SciPy `scipy.sparse.linalg` 三方对拍，解相对误差 < `1e-9`（f64）；同一算例迭代次数差异 ≤ 2。
- 测试：对角占优、病态、非对称、零 RHS、奇异矩阵、大规模稀疏（n ≥ 1e5）。
- 联动：`packages/sci-kernels/src/fem/solve/*`、FEM 插件、`tests/fem/*`。

### RS-2.3 稠密/频域/统计核心内核
- 功能：在 Rust 实现高频数值内核：matmul/BLAS 子集（`faer` 或手写分块 + SIMD）、FFT（`rustfft`）、距离矩阵与 KMeans、统计特殊函数（`normalCdf` / `studentTCdf` / `chiSquareSf` / `fSf` 及逆函数）。
- 参数：与 `packages/sci-kernels/src` 对应 API 对齐；固定随机种子与归约顺序。
- 验证：与 `tests/stats/referenceCrossCheck.test.ts` 使用的 SciPy 夹具对拍，特殊函数误差 < `1e-6`；FFT 与 `numpy.fft` 误差 < `1e-9`；matmul 与解析/随机对拍误差 < `1e-10`。
- 测试：空输入、非 2 的幂 FFT、NaN/Inf、极端分布参数、确定性重跑。
- 联动：`packages/sci-kernels/src/math/*`、`signal/*`、`stats/special.ts`、`bench/baseline.json`。

### RS-2.4 零拷贝数据通道
- 功能：以 WASM 线性内存视图 / `SharedArrayBuffer` 取代 `Vec<f32>` 全量克隆；提供 `Float64View` / `Float32View` / `CsrView` 句柄，JS 侧以 TypedArray 零拷贝读写。
- 参数：对齐要求（≥ 8 字节）、所有权语义（borrow / owned）、生命周期释放接口。
- 输出：`GpuBuffer` 与 JS TypedArray 共享同一 backing store；显式 `free()` 或 RAII 回收。
- 验证：1e6 元素传入/传出无额外堆拷贝（以 Chrome Performance 内存分配与 `performance.memory` 校验）；无悬垂读写与双重释放。
- 测试：边界对齐、零长度、视图越界、并发 worker 访问、释放后再访问报错。
- 联动：`apps/studio/src/core/wasm.ts`、`packages/sci-kernels/src/host-contracts.ts`。

---

## 三、跨端宿主绑定（P2）

### RS-3.1 桌面 / Node 原生绑定
- 功能：以 `napi-rs` 暴露同一套 Rust 内核给 Electron 主进程与 Node CLI，使用本地多核 CPU（`rayon`）与原生 `wgpu`（Vulkan/Metal/DX12）后端。
- 参数：`backend = "cpu" | "gpu"`，`threads`（默认 CPU 核数），`gpuAdapter`。
- 输出：与 WASM 版同构的 API 与 `SolveResult`，附加后端信息。
- 验证：同一算例在浏览器 WASM 与桌面原生下的解误差 < `1e-6`（f64）；大矩阵（n ≥ 1e6）原生路径较 TS 有 ≥ 3× 加速。
- 测试：多后端切换、线程数边界、无 GPU 环境降级、进程级资源回收。
- 联动：`deploy/windows/`、`deploy/linux/`、`apps/studio/src/core/compute.ts`。

### RS-3.2 Android / Python 宿主
- 功能：提供 JNI 绑定（Android Capacitor）与 PyO3 模块（Pyodide/本地 Python），共享同一内核 crate。
- 验收：三个宿主（浏览器 WASM、桌面原生、Python）对同一 SCI 基准算例输出逐项一致（f64 误差 < `1e-9`）。
- 联动：`deploy/android/`、`apps/studio/public/pyodide/`、`scripts/copy-pyodide.mjs`。

---

## 四、高速 IO 与列式内存（P2）

### RS-4.1 Arrow 列式零拷贝导入
- 功能：把 `detect_file_kind` 扩展为 Rust 流式解析与格式识别层，优先支持 CSV / JSON / Parquet / Arrow；后续扩展 HDF5 / NetCDF / FITS / NWB / EDF / mzML。
- 参数：`delimiter`、`hasHeader`、`chunkRows`（默认 65536）、`columns`、`encoding`、`onProgress`。
- 输出：Arrow RecordBatch 或连续列式 TypedArray，附列类型、行数、数据指纹与解析诊断。
- 验证：50000 行 CSV 导入吞吐 ≥ 500k rows/s（较基线 98k rows/s 提升 ≥ 5×）；与 `apps/studio/src/core/fileFormat.ts` 解析结果逐格一致。
- 复现与导出：源文件 sha256、解析参数快照进入 `repro.lock`；导出 CSV 与内存表逐行一致。
- 测试：损坏文件、BOM、混合类型、缺失值、超大文件分块、UTF-8 非法字节、进度回调与取消。
- 联动：`apps/studio/src/core/fileFormat.ts`、`apps/studio/src/core/io/*`、`tests/io/*`。

---

## 五、科研工作流与实验调度引擎（P2）

### RS-5.1 Rust 侧 DAG 执行器
- 功能：把 `core/pipeline` 的 `validatePipeline` / `executePipeline` / `runPipelineSweep` 与 `blocks/compiler.ts` 的拓扑编译迁至 Rust，提供内容寻址缓存、并行步骤调度和增量重算。
- 参数：`spec`（`PipelineSpec` JSON）、`cachePolicy = "none" | "content" | "incremental"`、`maxParallel`、`seed`、`checkpointPath`。
- 输出：每步 `ResearchArtifact` + 内容哈希、命中缓存标记、执行耗时、完整 DAG 血缘。
- 验证：同输入同参数两次执行结果哈希一致；单步输出不变时下游步骤命中缓存不重算；注入失败步骤后可从 checkpoint 续跑。
- 测试：环检测、缺失端口、类型不匹配、部分失败回滚、并行竞态、缓存污染。
- 联动：`apps/studio/src/core/pipeline/*`、`apps/studio/src/editor/flow/pipelineAdapter.ts`、`ResultRecord`、`repro.lock`、`Activity` 模型。

---

## 六、几何、网格与渲染内核（P3）

### RS-6.1 网格与几何算法
- 功能：承接内嵌 `earcut.ts`、`fem/mesh`、`raytrace`、`geo`、`draco`，提供 Delaunay/四面体网格生成、等值面 Marching Cubes、BVH 光线追踪、网格质量诊断（非流形/自交）、图布局与边路由。
- 参数：网格尺寸、质量阈值、BVH 分裂策略、固定 seed。
- 输出：索引化网格缓冲、质量报告、命中/交点数组。
- 验证：标准立方体 STL 包围盒误差 < `1e-6`；解析场等值面位置误差 < 1 个网格步长；与 `earcut` 三角剖分面积误差 < `1e-9`。
- 测试：退化三角形、空网格、非流形、自交、大规模点云。
- 联动：`packages/sci-kernels/src/fem/mesh/*`、`raytrace/*`、`geo/*`、`apps/studio/src/core/engineering/earcut.ts`、`THIRD_PARTY.md`。

### RS-6.2 统一 wgpu 渲染与计算管线
- 功能：在原生宿主用 `wgpu` 统一 3D 绘制与计算着色器，减少 WebGL/WebGPU 双栈；浏览器侧继续复用现有 WebGPU WGSL。
- 验收：同一 WGSL 内核在浏览器与原生后端编译通过，输出逐像素差异 ≤ 1 LSB。

---

## 七、可微仿真与自动微分（P3）

### RS-7.1 反向模式 AD
- 功能：在 Rust 侧为求解器与参数化模型提供反向模式自动微分，支撑参数拟合、ODE/PDE 反演、敏感度分析与优化器。
- 参数：目标函数、可微参数向量、梯度容差、`maxIter`、固定 seed。
- 输出：目标值与梯度、敏感度矩阵、收敛轨迹。
- 验证：与有限差分梯度对拍，相对误差 < `1e-5`（f64）；解析可微算例梯度误差 < `1e-9`。
- 测试：不可微点、参数边界、梯度爆炸、确定性重跑。
- 联动：`core/pipeline` 参数扫描、FEM 逆问题、优化插件。

---

## 八、插件沙箱与资源配额（P3）

### RS-8.1 Wasmtime 组件模型宿主
- 功能：为第三方科研插件提供基于 Wasmtime + WIT 的真实内存隔离、capability 权限（数据/文件/网络按 grant 授权）与 CPU/内存/超时配额。
- 参数：`fuelLimit`、`memoryLimitBytes`、`timeoutMs`、`grants`。
- 输出：插件执行结果、资源消耗账本、越权拦截日志。
- 验证：越界内存访问、死循环、超配额分配均被宿主终止且不影响主进程；同一插件在授权范围变化时的行为可审计。
- 测试：恶意 WASM 样本、配额边界、权限撤销、并发插件隔离。
- 联动：`packages/plugins/`、`packages/plugin-signing/`、`studio.invoke` 授权模型、`AGENT-REQUIREMENTS.md` 的 AG-1.3。

---

## 九、本地优先实验存储（P3）

### RS-9.1 嵌入式结果与产物库
- 功能：承接 VFS 会话与 `runs/*.json`，以 `redb` / `rusqlite` 提供嵌入式列式结果库与内容寻址 artifact store，支持版本化、增量同步与冲突合并。
- 参数：`storePath`、`contentHashAlgo = "blake3"`、`retention`。
- 输出：按内容哈希去重的 artifact、实验版本链、溯源索引。
- 验证：相同产物只存一份；断电/进程崩溃后库一致性通过完整性校验；10000 条实验记录检索 P95 < 20 ms。
- 测试：并发写、损坏恢复、哈希碰撞处理、大对象流式读写。
- 联动：`apps/studio/src/core/pipeline/session.ts`、`ResultRecord`、`scienceOutput`、`.ergalics` 项目格式。

---

## 优先级与里程碑

| 阶段 | 编号 | 交付判据 |
|---|---|---|
| P0 可信基础 | RS-1.1 ~ RS-1.4 | 工具链钉死、CI 真实编译 Rust、0 warning、GPU CG 对拍通过、性能基线入库 |
| P1 统一数值内核 | RS-2.1 ~ RS-2.4 | f32/f64 契约落地、FEM 求解器族与高频内核可用、零拷贝通道验证 |
| P2 跨端与数据平面 | RS-3.1 ~ RS-3.2、RS-4.1、RS-5.1 | 桌面/Node/Android/Python 共享内核、Arrow 导入提速、DAG 执行器可缓存增量重算 |
| P3 高阶能力 | RS-6.1 ~ RS-6.2、RS-7.1、RS-8.1、RS-9.1 | 几何/渲染统一、可微仿真、插件硬沙箱、本地实验库 |

## 实现状态（当前工作区）

| 阶段 | 编号 | 状态 | 交付内容 |
|---|---|---|---|
| P0 | RS-1.1 ~ RS-1.4 | 完成 | `rust-toolchain.toml` 钉 `1.100.1` + `wasm-bindgen-cli 0.2.127`；CI 新增 `rust` job 真实编译并跑 fmt/clippy/test/bench/wasm32；清理死代码与未用依赖；CG/Cholesky/PCG/GMRES 对拍；`criterion` 基准与 `bench/baseline.rust.json` + `scripts/check-rust-bench.mjs` 预算门禁 |
| P1 | RS-2.1 ~ RS-2.4 | 完成（核心路径） | `NumericContract` + 迭代精化；f64/f32 CG、Jacobi-PCG、GMRES、Cholesky、LU、Lanczos 主特征值；分块 matmul、Radix-2 FFT、统计特殊函数与逆函数、确定性 KMeans；WASM 零拷贝线性内存视图（`view.rs` + `apps/studio/src/core/nativeKernel.ts`）与 wasm-bindgen 导出层 |
| P2 | RS-3.1 ~ RS-3.2、RS-4.1、RS-5.1 | 完成（核心路径） | `ergalics-node`（napi-rs）、`ergalics-python`（PyO3）、`ergalics-android`（JNI）三宿主共享内核；CSV/JSON 列式流式解析 + 格式魔数探测 + BLAKE3 指纹；DAG 拓扑校验、内容寻址缓存、参数扫描、checkpoint 持久化与断点续跑 |
| P3 | RS-6.1 ~ RS-6.2、RS-7.1、RS-8.1、RS-9.1 | 完成（核心路径） | BVH 光线追踪、Marching Tetrahedra 等值面、Bowyer-Watson Delaunay、网格质量诊断；反向模式 AD 与梯度下降；`ergalics-sandbox`（Wasmtime 52，fuel/epoch/内存/capability 授权）；内容寻址产物库与哈希链实验日志；`ergalics-gpu`（wgpu 25 + naga WGSL 校验与计算调度） |

### 刻意留白与后续边界

- **求解器族完整迁移**：AMG / multigrid / Newton / Newmark / HHT 的 Rust 版本尚未落地，TS 内核继续作为降级后端；当前 Rust 已覆盖 CG / PCG / GMRES / 直接法 / 特征求解。
- **Arrow / Parquet / HDF5 / NetCDF / FITS / NWB / EDF / mzML**：`detect_format` 已识别 `ARROW1` / `PAR1` 魔数， dedicated readers 留给后续；当前 CSV/JSON 直接产出连续列式缓冲（Arrow 兼容内存布局）。
- **原生多核并行**：`rayon` 线程调度未接入；桌面原生绑定当前使用确定性单线程路径以保证跨平台逐位一致。
- **WGSL 逐像素一致性**：`ergalics-gpu` 已共享 WGSL 源码并以 BLAKE3 哈希防漂移，但浏览器与原生逐像素 ≤ 1 LSB 需在实际 GPU 环境验收。
- **浏览器 WASM 体积**：新增 blake3/serde/serde_json 后 `ergalics_core_bg.wasm` 约 235 KB，尚未按 feature 裁剪；`build-budget.mjs` 当前只约束首屏 JS。

## 外部依赖 / 待决策

| 事项 | 说明 |
|---|---|
| 依赖引入 | `faer` / `nalgebra` / `ndarray` / `rayon` / `rustfft` / `criterion` / `napi-rs` / `wasmtime` / `redb`；需评估 WASM 体积预算与 `scripts/build-budget.mjs` 门槛 |
| WASM 体积 | `wasm-bindgen` + WebGPU 绑定已占一定体积；数值库按 feature flag 裁剪，避免拖累首屏 |
| 精度默认 | 浏览器 GPU 路径默认 f32 + 1 轮精化还是直接 f64 WASM，需结合实测性能与科研可复现要求决策 |
| 迁移节奏 | TS 内核在迁移期作为降级后端保留；以数值对拍通过为切换条件，不一次性替换 |
| 原生分发 | `napi-rs` 预编译二进制的跨平台构建与签名、桌面安装包体积增量 |
