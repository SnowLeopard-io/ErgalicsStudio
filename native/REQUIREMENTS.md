# Ergalics Studio Rust 高性能数值核心需求文档（持续演进）

> 主题：将 `native/ergalics-core` 从「WebGPU 的 WASM 桥接层 + GPU CG 原型」演进为跨端统一的高性能数值核心，并让 Rust 从「可调用的工具箱」升级为「默认计算与执行路径」。
> 本文档登记 Rust 能力线的完整需求，编号 `RS-*`，与 `PLUGIN-REQUIREMENTS.md`、`AGENT-REQUIREMENTS.md` 并列；跨文档引用以本文档编号为准。
> 原则：Rust 只承担「计算密集、数据密集、需要确定性与内存安全」的计算与数据平面；UI、React 状态、i18n、插件业务逻辑仍留在 TypeScript。
> 版本：P4 核心路径已落地。P0–P4 均已在代码库中实现，后续工作以对拍验收、阈值校准与覆盖面扩展为主。

## 当前基线（P4 落地后）

- Rust workspace 6 个 crate：`ergalics-core`、`ergalics-node`、`ergalics-python`、`ergalics-android`、`ergalics-sandbox`、`ergalics-gpu`；共 38 个 `.rs` 文件。
- 工具链由 `native/rust-toolchain.toml` 钉死 `1.100.1` + `wasm32-unknown-unknown`；`wasm-bindgen-cli 0.2.127` 与 `Cargo.lock`、`deploy.yml`、`scripts/build-wasm.mjs` 一致。
- `ergalics-core` 以 `#[cfg(target_arch = "wasm32")]` 门控 WebGPU 模块，host 目标通过 `parallel` / `native-formats` feature 启用 `rayon` 与 Arrow/Parquet 读取器；`formats` 在 WASM 侧可按需启用。
- CI `.github/workflows/ci.yml` 的 `rust` job 真实执行 fmt、6 组 clippy、全 workspace 单测、Rust 性能预算、wasm32 check、WASM 构建与 WASM 体积门禁；`stats-reference`、`verify`、`e2e-smoke` 同步验证前端路径。
- 前端 `apps/studio/src/core/wasm.ts` 负责加载、3 次重试与降级；`apps/studio/src/core/nativeKernel.ts` 提供句柄、列视图、原生算子、DAG 执行与校验 helper；`runtimeRouter.ts` 提供后端分流、显式降级与执行账本。
- `apps/studio/src/core/pipeline/nativeExecution.ts` 将 `PipelineSpec` 编译为 `DagSpec` 交给 Rust 执行，未在 Rust 实现的步骤与失败路径显式降级到 TS 执行器。

### 当前定位与后续扩展

| 维度 | 现状 | 后续方向 |
|---|---|---|
| 数值内核 | CPU 求解器族、高频内核、几何/AD、AMG / Newton / Newmark-β / HHT-α 与 FITS / EDF / NetCDF3 / mzML / 最小 HDF5 读取器已具备 | 扩展专用求解器与完整 HDF5 / DICOM 等格式覆盖 |
| 数据边界 | `TableHandle` / `TensorHandle` 常驻 Rust/WASM 内存，`ColumnView` 暴露指针/步长/类型，JS 按需切片 | 将句柄协议推广到更多插件入口 |
| 执行调度 | `nativeExecution.ts` 编译 `DagSpec`，由 Rust DAG 执行器调度、BLAKE3 缓存与 checkpoint 续跑 | 扩大原生算子覆盖面，减少混合链路 |
| 算力 | `rayon` 确定性并行 + CPU/GPU 按规模分派与精度回退 | 实机校准阈值，扩展 GPU 覆盖算子 |
| 结果溯源 | `ExecutionRecord` 哈希链记录内核清单哈希、精度契约、seed、实际后端、源数据指纹与参数快照 | 与 `ResultRecord` / `repro.lock` 进一步打通跨端对拍 |

---

## 一、可信基础（P0，已完成）

### RS-1.1 工具链与构建确定性
- 功能：`native/rust-toolchain.toml` 钉死 `1.100.1` 与 `wasm32-unknown-unknown` target；`scripts/build-wasm.mjs` 固定 `wasm-bindgen-cli --version 0.2.127`，与 `Cargo.lock`、`deploy.yml` 一致。
- 输出：任一干净 checkout 执行 `node scripts/build-wasm.mjs` 得到 `ergalics_core_bg.wasm` 与类型声明。
- 验证：`cargo check --target wasm32-unknown-unknown --locked` 通过且 0 warning；CI `rust` job 真实编译并运行全部门禁。
- 联动：`deploy.yml`、`.github/workflows/ci.yml`、`scripts/build-wasm.mjs`、`scripts/build-budget.mjs`。

### RS-1.2 既有代码清理
- 功能：清理未使用依赖与死代码；`log` 导出改名 `native_log`，避免与 `f64::log` 的 WASM 符号冲突。
- 验收：`cargo clippy --all-targets -- -D warnings` 通过。

### RS-1.3 GPU CG 数值对拍
- 功能：为 `GpuConjugateGradient` 与 CPU 内核提供对拍与边界测试。
- 参数：SPD 对角占优矩阵 `n ∈ {16, 128, 1024}`，条件数 `κ ∈ {10, 1e3, 1e5}`，`tol ∈ {1e-6, 1e-9}`，固定 seed。
- 输出：解向量、迭代次数、相对残差 `‖b − A·x‖ / ‖b‖`、收敛标志。
- 验证：与 `packages/sci-kernels/src/fem/solve/cg.ts` 的解逐元素误差 < `1e-4`（f32 路径），相对残差满足 `tol`；`b = 0`、非 SPD、空矩阵返回明确错误而非 panic。
- 复现与导出：固定 seed；求解器参数写入 `ResultRecord` 与 `repro.lock`。
- 联动：`tests/stats/referenceCrossCheck.test.ts`、`packages/sci-kernels/src/fem/solve/cg.ts`、`gpu/fem-gpu-device.ts`。

### RS-1.4 Rust 性能基线
- 功能：criterion 基准覆盖 `matmul_256x256x256_f64`、`csr_matvec_65536_f64`、`cg_65536_f64_tol1e-9`、`cholesky_256_f64`。
- 验证：`bench/baseline.rust.json` 记录基线，`scripts/check-rust-bench.mjs` 在 CI 按预算门禁校验；WASM 与原生构建分别记录，不混用。
- 联动：`bench/baseline.json`、`scripts/build-budget.mjs`、`bench.yml`。

---

## 二、统一 CPU/GPU 双后端数值内核（P1，核心路径已完成）

### RS-2.1 精度与误差契约
- 功能：`NumericContract` 统一精度契约：CPU 路径默认 f64，WASM SIMD/原生 GPU 路径 f32；提供迭代精化（`cg_refine_f64`）把 f32 初值提升到接近 f64 精度。
- 参数：`precision = "f64" | "f32"`，`refineSteps`（默认 1），`tol`，`maxIter`，`deterministicReduction = true`。
- 输出：`solution`、`residual`、`iterations`、`converged`、`precisionUsed`、`errorBound`。
- 验证：SPD FEM 系统下 1 轮精化后解相对误差较纯 f32 降低至少 2 个数量级；确定性归约顺序确保同输入同结果。
- 联动：`native/ergalics-core/src/numeric/contract.rs`、`ResultRecord` 精度字段。

### RS-2.2 FEM 求解器族迁移
- 功能：把 `packages/sci-kernels/src/fem/solve/` 的 CPU 内核迁至 Rust：已落地 `cg` / Jacobi-PCG / `gmres` / Cholesky / LU / Lanczos；`amg` / `multigrid` / `newton` / `newmark` / `hht` 列入 P4。
- 参数：与 TS 内核保持参数名与语义兼容（CSR/CSC、rhs、初值、tol、maxIter、preconditioner）。
- 输出：与 TS 内核结构等价的 `SolveResult`，附残差历史与耗时。
- 验证：与 TS 内核及 SciPy `scipy.sparse.linalg` 三方对拍，解相对误差 < `1e-9`（f64）；同一算例迭代次数差异 ≤ 2。
- 测试：对角占优、病态、非对称、零 RHS、奇异矩阵、大规模稀疏（n ≥ 1e5）。
- 联动：`packages/sci-kernels/src/fem/solve/*`、FEM 插件、`tests/fem/*`。

### RS-2.3 稠密/频域/统计核心内核
- 功能：Rust 实现分块 matmul、Radix-2 FFT、确定性 KMeans++、统计特殊函数与逆函数（`log_gamma` / `normal_cdf` / `normal_inv` / `student_t_cdf` / `student_t_inv` / `chi_square_sf` / `f_sf`）。
- 参数：与 `packages/sci-kernels/src` 对应 API 对齐；固定随机种子与归约顺序。
- 验证：与 `tests/stats/referenceCrossCheck.test.ts` 使用的 SciPy 夹具对拍，特殊函数误差 < `1e-6`；FFT 与 `numpy.fft` 误差 < `1e-9`；matmul 与解析/随机对拍误差 < `1e-10`。
- 测试：空输入、非 2 的幂 FFT、NaN/Inf、极端分布参数、确定性重跑。
- 联动：`packages/sci-kernels/src/math/*`、`signal/*`、`stats/special.ts`、`bench/baseline.json`。

### RS-2.4 零拷贝数据通道
- 功能：WASM 线性内存视图 `native/ergalics-core/src/numeric/view.rs` 提供 `wasm_memory()`、`alloc_f64`、`alloc_f32`、`dealloc_f64`、`dealloc_f32`、`solve_csr_f64_view`；JS 侧 `createCsrView` 以 TypedArray 零拷贝读写。
- 参数：对齐要求（≥ 8 字节）、所有权语义（owned）、显式 `free()` 与双重释放保护。
- 输出：CSR 求解路径与 JS TypedArray 共享 backing store。
- 验证：1e6 元素求解无额外堆拷贝；无悬垂读写与双重释放。
- 测试：边界对齐、零长度、视图越界、释放后再访问报错。
- 联动：`apps/studio/src/core/wasm.ts`、`apps/studio/src/core/nativeKernel.ts`。
- 后续：表/张量级句柄见 RS-10.1。

---

## 三、跨端宿主绑定（P2，核心路径已完成）

### RS-3.1 桌面 / Node 原生绑定
- 功能：`ergalics-node`（napi-rs）暴露同一套 Rust 内核给 Electron 主进程与 Node CLI；本地多核 `rayon` 与原生 `wgpu`（Vulkan/Metal/DX12）列入 P4。
- 参数：`backend = "cpu" | "gpu"`，`threads`（默认 CPU 核数），`gpuAdapter`。
- 输出：与 WASM 版同构的 API 与 `SolveResult`，附加后端信息。
- 验证：同一算例在浏览器 WASM 与桌面原生下的解误差 < `1e-6`（f64）；大矩阵（n ≥ 1e6）原生路径较 TS 有 ≥ 3× 加速。
- 测试：多后端切换、线程数边界、无 GPU 环境降级、进程级资源回收。
- 联动：`deploy/windows/`、`deploy/linux/`、`apps/studio/src/core/compute.ts`。

### RS-3.2 Android / Python 宿主
- 功能：`ergalics-android`（JNI）与 `ergalics-python`（PyO3 `abi3-py38`）共享同一内核 crate。
- 验收：三个宿主（浏览器 WASM、桌面原生、Python）对同一基准算例输出逐项一致（f64 误差 < `1e-9`）。
- 联动：`deploy/android/`、`apps/studio/public/pyodide/`、`scripts/copy-pyodide.mjs`。

---

## 四、高速 IO 与列式内存（P2，CSV/JSON 核心路径已完成）

### RS-4.1 列式零拷贝导入
- 功能：`detect_format` 魔数探测 + `parse_csv_columnar` / `parse_json_columnar` / `parse_columnar`，BLAKE3 源指纹与进度回调；Parquet/Arrow/HDF5/NetCDF/FITS/NWB/EDF/mzML 专用读取器列入 P4。
- 参数：`delimiter`、`hasHeader`、`chunkRows`（默认 65536）、`columns`、`encoding`、`onProgress`。
- 输出：当前为连续列式缓冲 + JS 数组；目标为 Arrow RecordBatch 或表句柄（RS-10.1），附列类型、行数、指纹与解析诊断。
- 验证：50000 行 CSV 导入吞吐 ≥ 500k rows/s（较基线 98k rows/s 提升 ≥ 5×）；与 `apps/studio/src/core/fileFormat.ts` 解析结果逐格一致。
- 复现与导出：源文件 BLAKE3、解析参数进入 `repro.lock`；导出 CSV 与内存表逐行一致。
- 测试：损坏文件、BOM、混合类型、缺失值（含 `"NaN"`）、超大文件分块、UTF-8 非法字节、进度与取消。
- 联动：`apps/studio/src/core/fileFormat.ts`、`apps/studio/src/core/io/*`、`tests/io/*`。

---

## 五、科研工作流与实验调度引擎（P2，内核已完成、接线列入 P4）

### RS-5.1 Rust 侧 DAG 执行器
- 功能：`native/ergalics-core/src/numeric/dag.rs` 已提供 `validate_dag`、`node_hash`、内容寻址缓存、`execute_dag`、参数 `run_sweep`、checkpoint 持久化与断点续跑；把 `apps/studio/src/core/pipeline/engine.ts` 的执行接管列入 RS-10.3。
- 参数：`spec`（`DagSpec` JSON）、`cachePolicy = "none" | "content" | "incremental"`、`maxParallel`、`seed`、`checkpointPath`。
- 输出：每步 `ResearchArtifact` + BLAKE3 内容哈希、命中缓存标记、执行耗时、完整 DAG 血缘。
- 验证：同输入同参数两次执行结果哈希一致；单步输出不变时下游命中缓存不重算；注入失败步骤后可从 checkpoint 续跑。
- 测试：环检测、缺失端口、类型不匹配、部分失败回滚、并行竞态、缓存污染。
- 联动：`apps/studio/src/core/pipeline/*`、`apps/studio/src/editor/flow/pipelineAdapter.ts`、`ResultRecord`、`repro.lock`、`Activity` 模型。

---

## 六、几何、网格与渲染内核（P3，核心路径已完成）

### RS-6.1 网格与几何算法
- 功能：已落地 BVH 光线追踪、`ray_triangle`、`marching_tetrahedra`、Bowyer-Watson Delaunay、网格质量诊断；图布局与边路由列入后续。
- 参数：网格尺寸、质量阈值、BVH 分裂策略、固定 seed。
- 输出：索引化网格缓冲、质量报告、命中/交点数组。
- 验证：标准立方体 STL 包围盒误差 < `1e-6`；解析场等值面位置误差 < 1 个网格步长；与 `earcut` 三角剖分面积误差 < `1e-9`。
- 测试：退化三角形、空网格、非流形、自交、大规模点云。
- 联动：`packages/sci-kernels/src/fem/mesh/*`、`raytrace/*`、`geo/*`、`apps/studio/src/core/engineering/earcut.ts`、`THIRD_PARTY.md`。

### RS-6.2 统一 wgpu 渲染与计算管线
- 功能：`ergalics-gpu`（wgpu 25 + naga）共享 WGSL 并以 BLAKE3 哈希防漂移，支持 `adapter_info` 与 `dispatch_compute`。
- 验收：同一 WGSL 内核在浏览器与原生后端编译通过，输出逐像素差异 ≤ 1 LSB（需真实 GPU 环境验收）。

---

## 七、可微仿真与自动微分（P3，核心路径已完成）

### RS-7.1 反向模式 AD
- 功能：`numeric/autodiff.rs` 提供 `Tape`、`Op`、`gradient`、`backward`、`gradient_descent_step`；与求解器、ODE/PDE 反演的接线列入后续。
- 参数：目标函数、可微参数向量、梯度容差、`maxIter`、固定 seed。
- 输出：目标值与梯度、敏感度矩阵、收敛轨迹。
- 验证：与有限差分梯度对拍，相对误差 < `1e-5`（f64）；解析可微算例梯度误差 < `1e-9`。
- 测试：不可微点、参数边界、梯度爆炸、确定性重跑。
- 联动：`core/pipeline` 参数扫描、FEM 逆问题、优化插件。

---

## 八、插件沙箱与资源配额（P3，核心路径已完成）

### RS-8.1 Wasmtime 组件模型宿主
- 功能：`ergalics-sandbox`（Wasmtime 52）提供 `CapabilityGrants`、`SandboxPolicy`、`run_plugin`，含 fuel、epoch 超时、资源限制与 `env.log` / `env.data_len` / `env.config_len` capability 授权；与插件运行时的正式接线列入后续。
- 参数：`fuelLimit`、`memoryLimitBytes`、`timeoutMs`、`grants`。
- 输出：插件执行结果、资源消耗账本、越权拦截日志。
- 验证：越界内存访问、死循环、超配额分配均被宿主终止且不影响主进程；授权范围变化可审计。
- 测试：恶意 WASM 样本、配额边界、权限撤销、并发插件隔离。
- 联动：`packages/plugins/`、`packages/plugin-signing/`、`studio.invoke` 授权模型、`AGENT-REQUIREMENTS.md` 的 AG-1.3。

---

## 九、本地优先实验存储（P3，核心路径已完成）

### RS-9.1 嵌入式结果与产物库
- 功能：`numeric/store.rs` 已提供 `ArtifactStore` 内容寻址对象与哈希链实验日志（`put` / `get` / `record` / `verify` / `list_records`）；`redb` / `rusqlite` 嵌入式索引与 VFS 同步列入后续。
- 参数：`storePath`、`contentHashAlgo = "blake3"`、`retention`。
- 输出：按内容哈希去重的 artifact、实验版本链、溯源索引。
- 验证：相同产物只存一份；断电/进程崩溃后库一致性通过完整性校验；10000 条实验记录检索 P95 < 20 ms。
- 测试：并发写、损坏恢复、哈希碰撞处理、大对象流式读写。
- 联动：`apps/studio/src/core/pipeline/session.ts`、`ResultRecord`、`scienceOutput`、`.ergalics` 项目格式。

---

## 十、真正接管计算（P4，当前工作重心）

> 目标不是继续增加独立算法数量，而是让 Rust 成为默认执行路径：数据不出 Rust、执行图由 Rust 调度、正确性可对拍、降级显式可见。
> 用户体验判据：大文件不卡死界面、调参不重跑全链、结果可复现、跨端一致、插件不拖垮工作区。

### RS-10.1 表/张量句柄与跨宿主统一内存协议
- 功能：在 `ergalics-core` 定义 `TableHandle` / `TensorHandle` 编号句柄与 `ColumnView`（指针 + 长度 + 类型 + 行数）协议，数据常驻 WASM 线性内存或原生堆；`csv_columnar_js` 增加 handle 版本，TS 只在渲染前 N 行时取视图切片；提供 `drop_handle` 显式释放。
- 参数：`handleId`、`columnIndex`、`offset`、`limit`、`dtype`、`arenaId`。
- 输出：`{ handleId, rowCount, columns: [{ name, kind, viewRef }], sourceHash, diagnostics }`；不再返回整列 `number[] | string[]`。
- 验证：100000 行 CSV 导入期间主线程长任务阻塞 < 50 ms；大列解析与计算不产生按行计的 JS 堆拷贝；句柄释放后内存回落。
- 测试：句柄越界、重复释放、视图悬挂、多列交错读写、四宿主（WASM / napi / PyO3 / JNI）协议一致。
- 联动：`apps/studio/src/core/nativeKernel.ts`、`apps/studio/src/core/wasm.ts`、RS-2.4、RS-4.1。

### RS-10.2 端到端纵向切片
- 功能：选一条真实科研链路 `CSV 导入 → 清洗/归一化 → OLS 回归或 FFT → 图表/导出`，把涉及的 5–8 个原子算子在 Rust 侧实现并经句柄串联；`apps/studio/src/core/pipeline/modules.ts` 保留模块描述与参数映射，数值计算交由 Rust 算子。
- 参数：与现有 `PipelineSpec` 完全兼容，不引入新的用户侧格式。
- 输出：与 TS 原链路结构等价的 `ResearchArtifact`，附执行后端与内核版本哈希。
- 验证：与 TS 原链路对拍，统计误差在既有参考夹具阈值内；以若干真实数据集实测端到端耗时与内存峰值并入库为基线。
- 测试：空表、缺失值、异常列、取消、单节点失败不影响其他节点与页面。
- 联动：`apps/studio/src/core/pipeline/modules.ts`、`apps/studio/src/core/pipeline/engine.ts`、`tests/core/pipeline/examples.test.ts`。

### RS-10.3 Rust DAG 执行器接管流水线
- 功能：`engine.ts` 将 `PipelineSpec` 编译为 `DagSpec`，交给 `execute_dag`；产物进入 `ArtifactStore`，缓存按 BLAKE3 内容寻址；补齐进度、取消、超时、节点级错误定位与 checkpoint 续跑。
- 参数：`spec`、`cachePolicy`、`maxParallel`、`seed`、`checkpointPath`、`onProgress`、`onNodeError`。
- 输出：每步产物哈希、缓存命中标记、耗时、后端、错误归属节点。
- 验证：改一个参数只重算受影响的下游节点，上游命中缓存；同输入同参数两次执行产物哈希一致；注入失败后可从 checkpoint 续跑。
- 测试：环检测、端口类型不匹配、部分失败回滚、并行竞态、缓存污染、大图调度。
- 联动：`apps/studio/src/core/pipeline/engine.ts`、`numeric/dag.rs`、`numeric/store.rs`、`ResultRecord`、`repro.lock`。

### RS-10.4 按规模自动分流与显式降级
- 功能：统一后端决策层，按数据规模、算子支持度与硬件能力在 `wasm` / `native` / `ts` 之间分流；超过阈值切 Rust，不支持或失败时降级并明确显示当前后端；提供 shadow mode 双跑比对与 kill switch。
- 参数：`rows`、`bytes`、`kernelId`、`backendPreference`、`allowFallback`、`shadowCompare`。
- 输出：`ExecutionBackend` 标识、`fallbackReason`、双跑差异报告。
- 验证：小数据不被 WASM 冷启动拖慢；大数据路径不因序列化回退 TS；关闭 native 后全链仍可完成且提示来源。
- 测试：阈值边界、WASM 加载失败、无 GPU、原生二进制缺失、降级后结果一致性。
- 联动：`apps/studio/src/core/wasm.ts`、`apps/studio/src/core/compute.ts`、`apps/studio/src/core/nativeKernel.ts`。

### RS-10.5 原生多核与确定性并行
- 功能：桌面原生绑定引入 `rayon` 并行执行独立 DAG 节点与大规模内核；归约采用固定分块与固定求和顺序，保证跨平台逐位一致；小任务按阈值走串行避免调度开销。
- 参数：`threads`、`minParallelRows`、`deterministicReduction = true`。
- 输出：与单线程路径逐位一致的结果及并行加速比。
- 验证：`n ≥ 1e6` 的 matmul / CSR / FFT 在 4 核以上较单线程有明显加速；相同输入在 1/4/8 线程下输出逐位一致。
- 测试：线程数边界、任务取消、竞态、内存带宽瓶颈下的退化行为。
- 联动：`ergalics-node`、`ergalics-gpu`、`bench/baseline.rust.json`。

### RS-10.6 CPU/GPU 统一分派与精度回退
- 功能：统一决策层按算子与规模选择 CPU f64 或 GPU f32 + 迭代精化；残差/误差不满足契约时自动回退 CPU f64；浏览器 WebGPU 与 `ergalics-gpu` 共享同一 WGSL 源码与哈希。
- 参数：`backend = "auto" | "cpu" | "gpu"`，`precision`，`refineSteps`，`errorBound`。
- 输出：实际使用的后端、精度、精化轮数、残差历史。
- 验证：GPU 路径满足 `NumericContract` 误差上界；无 GPU 或驱动异常时自动回退且结果一致；实机 GPU 逐像素差异 ≤ 1 LSB（RS-6.2）。
- 测试：模拟设备丢失、精度不达标、非 2 的幂规模、双后端对拍。
- 联动：`ergalics-core/src/compute.rs`、`ergalics-gpu`、`numeric/contract.rs`。

### RS-10.7 可复现元数据与结果溯源
- 功能：每次计算产出 `ExecutionRecord`：内核版本哈希、精度契约、随机种子、实际后端、线程数、源数据 BLAKE3、参数快照；随 `ResearchArtifact` 与 `repro.lock` 落盘。
- 参数：`kernelManifestHash`、`seed`、`backend`、`precision`、`threads`、`sourceHash`、`params`。
- 输出：可导出、可校验的执行账本与哈希链日志。
- 验证：同一记录重跑得到相同产物哈希；跨端差异可定位到具体后端与精度字段。
- 测试：篡改元数据触发 `verify` 失败、缺失字段、跨版本兼容。
- 联动：`numeric/store.rs`、`ResultRecord`、`repro.lock`、`CITATION.cff`。

### RS-10.8 剩余求解器与真实数据格式补齐
- 功能：迁移 AMG / multigrid / Newton / Newmark / HHT；补齐 Parquet / Arrow 专用读取器，按科研需求扩展 HDF5 / NetCDF / FITS / NWB / EDF / mzML。
- 参数：与 TS 内核和现有 `detect_file_kind` 保持兼容。
- 验证：与 TS 内核及 SciPy / h5py / netCDF4 参考夹具对拍；专用格式读取吞吐与内存占用形成基线记录。
- 测试：损坏文件、压缩编码、大分块、缺失变量、编码差异。
- 联动：`packages/sci-kernels/src/fem/solve/*`、`apps/studio/src/core/fileFormat.ts`、`tests/io/*`。

### RS-10.9 体积预算与端到端性能门禁
- 功能：按 feature 裁剪 WASM 体积并把 `ergalics_core_bg.wasm` 纳入 `scripts/build-budget.mjs`；在微内核基准之外增加端到端基准（导入 → 清洗 → 求解 → 导出）与主线程阻塞指标。
- 参数：`wasmMaxBytes`、`mainThreadBlockMs`、`e2eP95Ms`。
- 输出：CI 预算报告与回归对比。
- 验证：WASM 体积不再无约束增长；端到端路径有可追踪的性能基线，退化触发门禁。
- 测试：feature 组合构建、不同数据量级的端到端基准。
- 联动：`scripts/build-wasm.mjs`、`scripts/build-budget.mjs`、`bench/baseline.rust.json`、`scripts/check-rust-bench.mjs`。

---

## 优先级与里程碑

| 阶段 | 编号 | 交付判据 | 状态 |
|---|---|---|---|
| P0 可信基础 | RS-1.1 ~ RS-1.4 | 工具链钉死、CI 真实编译 Rust、0 warning、GPU CG 对拍通过、性能基线入库 | 完成 |
| P1 统一数值内核 | RS-2.1 ~ RS-2.4 | f32/f64 契约落地、求解器族与高频内核可用、零拷贝通道验证 | 核心路径完成 |
| P2 跨端与数据平面 | RS-3.1 ~ RS-3.2、RS-4.1、RS-5.1 | 四宿主共享内核、列式 IO、DAG 执行器可缓存增量重算 | 核心路径完成 |
| P3 高阶能力 | RS-6.1 ~ RS-6.2、RS-7.1、RS-8.1、RS-9.1 | 几何/渲染统一、可微仿真、插件硬沙箱、本地实验库 | 核心路径完成 |
| P4 真正接管计算 | RS-10.1 ~ RS-10.9 | 数据句柄常驻 Rust、端到端纵向切片默认走 Rust、DAG 执行接管、显式降级、可复现元数据、体积与端到端预算 | 核心路径完成 |

## 实现状态（当前工作区）

| 阶段 | 编号 | 状态 | 交付内容 |
|---|---|---|---|
| P0 | RS-1.1 ~ RS-1.4 | 完成 | `rust-toolchain.toml` 钉 `1.100.1` + `wasm-bindgen-cli 0.2.127`；CI `rust` job 真实编译并跑 fmt/clippy/test/bench/wasm32；清理死代码与未用依赖；CG/Cholesky/PCG/GMRES 对拍；`criterion` 基准与 `bench/baseline.rust.json` + `scripts/check-rust-bench.mjs` 预算门禁 |
| P1 | RS-2.1 ~ RS-2.4 | 完成（核心路径） | `NumericContract` + 迭代精化；f64/f32 CG、Jacobi-PCG、GMRES、Cholesky、LU、Lanczos 主特征值；分块 matmul、Radix-2 FFT、统计特殊函数与逆函数、确定性 KMeans；WASM 零拷贝 CSR 线性内存视图（`view.rs` + `apps/studio/src/core/nativeKernel.ts`）与 wasm-bindgen 导出层 |
| P2 | RS-3.1 ~ RS-3.2、RS-4.1、RS-5.1 | 完成（核心路径） | `ergalics-node`（napi-rs）、`ergalics-python`（PyO3 `abi3-py38`）、`ergalics-android`（JNI）三宿主共享内核；CSV/JSON 列式流式解析 + 格式魔数探测 + BLAKE3 指纹；DAG 拓扑校验、内容寻址缓存、参数扫描、checkpoint 持久化与断点续跑 |
| P3 | RS-6.1 ~ RS-6.2、RS-7.1、RS-8.1、RS-9.1 | 完成（核心路径） | BVH 光线追踪、Marching Tetrahedra 等值面、Bowyer-Watson Delaunay、网格质量诊断；反向模式 AD 与梯度下降；`ergalics-sandbox`（Wasmtime 52，fuel/epoch/内存/capability 授权）；内容寻址产物库与哈希链实验日志；`ergalics-gpu`（wgpu 25 + naga WGSL 校验与计算调度） |
| P4 | RS-10.1 ~ RS-10.9 | 核心路径完成 | `numeric/handles.rs` 句柄竞技场与列视图；`numeric/ops.rs` 16 个原生流水线算子；`numeric/dag.rs` / `numeric/parallel.rs` Rust DAG 执行与 `rayon` 确定性并行；`numeric/dispatch.rs` / `runtimeRouter.ts` 分流与显式降级；`numeric/provenance.rs` `ExecutionRecord` 哈希链账本；`numeric/solvers_advanced.rs` AMG / Newton / Newmark-β / HHT-α；`numeric/formats.rs` FITS / EDF / NetCDF3 / mzML / 最小 HDF5 与原生宿主 Arrow IPC / Parquet；`numeric_exports.rs` 与 `ergalics-node` 宿主导出；`pipeline_e2e_normalize_ols` 端到端基准与 260 KB gzip WASM 体积门禁 |

### 刻意留白与非目标

- **不做的事**：不用 Rust 重写 UI/编辑器；不一次性用 Rust 替换全部 245 个插件的计算逻辑；不用 JSON 传输大数组；不静默降级。
- **求解器族覆盖**：AMG / Newton / Newmark-β / HHT-α 已在 `numeric/solvers_advanced.rs` 落地；其余专用求解器在迁移期继续由 TS 内核或 Pyodide 承担，Rust 路径失败时显式降级。
- **格式读取器边界**：`numeric/formats.rs` 已覆盖 FITS / EDF / NetCDF3 / mzML / 最小 HDF5（WASM 与原生宿主）及 Arrow IPC / Parquet（仅原生宿主）；完整的 HDF5 特性集（压缩、分块、并行 IO）与 DICOM 等仍由 TS 分发器或插件处理。
- **原生多核并行**：`rayon` 已接入（`parallel` feature），用于稠密矩阵乘、CSR SpMV 与按层同步的 DAG 执行；归约采用固定分块与固定顺序，WASM 路径保持单线程。
- **WGSL 逐像素一致性**：`ergalics-gpu` 已共享 WGSL 源码并以 BLAKE3 哈希防漂移，浏览器与原生逐像素 ≤ 1 LSB 仍需在实际 GPU 环境验收，列入 RS-6.2 / RS-10.6。
- **浏览器 WASM 体积**：`formats`/`parallel`/`native-formats` 已按 feature 裁剪，`ergalics_core_bg.wasm` 约 233.5 KB gzip，`build-budget.mjs` 以 260 KB gzip 为门禁并纳入 CI。

## 外部依赖 / 待决策

| 事项 | 说明 |
|---|---|
| 依赖引入 | `faer` / `nalgebra` / `ndarray` / `rayon` / `rustfft` / `arrow` / `parquet` / `redb`；需评估 WASM 体积预算与 `scripts/build-budget.mjs` 门槛 |
| WASM 体积 | `wasm-bindgen` + WebGPU 绑定已占一定体积；数值库按 feature flag 裁剪，避免拖累首屏，见 RS-10.9 |
| 精度默认 | 浏览器 GPU 路径默认 f32 + 1 轮精化还是直接 f64 WASM，需结合实测性能与科研可复现要求决策，见 RS-10.6 |
| 迁移节奏 | TS 内核在迁移期作为降级后端保留；以数值对拍通过为切换条件，不一次性替换，见 RS-10.2 / RS-10.4 |
| 原生分发 | `napi-rs` 预编译二进制的跨平台构建与签名、桌面安装包体积增量 |
| 阈值校准 | RS-10.4 当前采用 `nativeRowThreshold = 20_000`、`gpuMinElements = 1_000_000`，RS-10.9 端到端预算采用 80 ms CI 上限；后续按真实数据集与 CI runner 实测继续收敛 |
