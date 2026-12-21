# REAL BOXING

浏览器端体感拳击游戏（React + TypeScript + Vite / Phaser 3 / Three.js / MediaPipe Tasks Vision / WebRTC / Web Audio / localStorage）。

> **当前阶段范围**
>
> - 已完成：项目基础与状态管理、完整 UI 流程（首页 / 模式选择 / 摄像头检查 / 设置 / 战绩）、Phaser 拳台对战（玩家、三档 AI 对手、HP / 体力 / 计分 / 连击 / 60 秒倒计时）、暂停与重开、结算与本地战绩。
> - **六种游戏模式已上线**（独立模式管理模块 `src/game/modes/`）：CLASSIC 经典对战、TRAINING 沙袋训练、DEFENSE 防守训练（CORE 核心玩法）与 COMBO 连击挑战、SURVIVAL 生存挑战、RHYTHM 节奏拳击（EXTENDED 扩展玩法）。每种模式都有独立的开始 / 结束逻辑、计分规则、界面提示，共用同一套视觉识别输入接口（`InputFrame`）与统一结果页；模式选择页以六张卡片呈现，点击卡片查看玩法介绍、规则、识别 / 键盘提示后再开始。
> - **真实人体动作识别系统已上线**（独立「动作识别测试」页）：`getUserMedia` 摄像头采集、镜像实时预览、MediaPipe Pose Landmarker 本地推理（本地 WASM + 本地模型，不访问境外 CDN）、骨骼关键点叠加、`PUNCH_LEFT` / `PUNCH_RIGHT` / `HOOK_LEFT` / `HOOK_RIGHT` / `GUARD` / `DODGE_LEFT` / `DODGE_RIGHT` 七类动作事件、实时调试面板、帧率与性能监控、可调阈值/预设/冷却/平滑参数。
> - **真实视觉识别已接入对战（CAMERA 模式）**：在「摄像头启动」页开启摄像头并等本地动作模型就绪后，以 CAMERA 模式开战——视觉事件经 `CameraInputSource` 去抖、冷却后兑换成与键盘同构的 `InputFrame` 驱动玩家出拳 / 格挡 / 闪避；对战页画中画保留镜像预览并叠加骨骼，HUD 显示 CAMERA 徽标与实时识别状态；对局中一旦按下任意键盘战斗键，立即降级为 `KEYBOARD ASSIST` 并改记键盘分榜。
> - **战斗反馈**：Web Audio 实时合成拳击音效（出拳挥空、命中、反击、格挡、破防、闪避、KO、时间到，无外部音频资源）、`navigator.vibrate` 震动（设备支持时）、命中闪光、受击动画、浮动伤害数字与得分 / COUNTER / COMBO 提示。
> - **3D 第一人称对战画面（CAMERA 模式）**：CAMERA 模式开战默认使用 Three.js 渲染的第一人称 3D 拳台视角——对手 / 沙袋低模 3D、围绳立柱与聚光灯、玩家双拳 3D 拳套按 `GloveRuntime` 逐帧跟手、命中特效与浮动文字、闪避 / 受击 / 破防 / KO 镜头动作；对战页右下角按钮可随时切换到 2D 侧视画面（Phaser 渲染，含 2D 第一人称拳套层）再切回，对局不中断。键盘模式始终使用 2D 侧视画面，不加载 3D 场景。
> - **当前边界**：动作识别测试页只做真实推理与调试，**没有检测到人体时不会产生任何模拟或随机动作**，也不写任何分榜；暂未包含上勾拳 / 下勾拳；3D 第一人称画面需要浏览器支持 WebGL（创建失败时对战页显示「拳台渲染失败」提示）。

## 环境要求

- Node.js 20+（当前开发环境 v24）
- 桌面浏览器：Chrome / Edge 最新稳定版优先，360 浏览器「极速模式」次之，Safari / Firefox 基础兼容
- 摄像头：本地开发使用 `http://localhost:5173`（安全上下文）；正式部署必须使用 **HTTPS**，否则浏览器禁止调用摄像头

## 快速开始

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # 类型检查 + 生产构建（输出 dist/）
npm run preview    # http://localhost:4173 预览构建产物
```

## 操作方式

**CAMERA 模式（真实摄像头动作识别）**

| 动作 | 视觉事件 | 说明 |
| --- | --- | --- |
| 左手直拳 / 右手直拳 | `PUNCH_LEFT` / `PUNCH_RIGHT` | 对摄像头出拳；同手事件冷却 320ms 丢弃抖动重复，引擎侧还有前摇 / 命中 / 收招攻击状态校验 |
| 左手勾拳 / 右手勾拳 | `HOOK_LEFT` / `HOOK_RIGHT` | 屈肘横摆、拳头沿水平弧线摆过中线；肘部前摆或肩部内转至少一项达标即可，伤害 13、体力 10、前摇 100ms、收招 240ms；与直拳共享同手 320ms 冷却 |
| 双手高位防守（完整格挡） | `GUARD` + 实时 `guardLevel = full` | 持续格挡，伤害降到 15%；单帧识别波动有 160ms 释放宽限，`GUARD` 事件锁存 260ms |
| 单手高位防守（半格挡） | 实时 `guardLevel = half` | 持续半格挡，伤害减半 |
| 上身左右闪 | `DODGE_LEFT` / `DODGE_RIGHT` | 无敌窗口 0.04–0.30s，成功躲过攻击额外 +8 分 |

对战画面：CAMERA 模式默认 **3D 第一人称**（Three.js）；对战页右下角「3D 第一人称 · 切到 2D」按钮可随时在 3D 第一人称与 2D 侧视之间切换（对局、识别与 HUD 不中断）；降级为键盘或键盘模式开战时固定为 2D 侧视，不显示切换按钮。

**KEYBOARD ASSIST（键盘备用，始终可用）**

| 按键 | 动作 |
| --- | --- |
| `J` / `K` | 左直拳 / 右直拳 |
| `U` / `I` | 左勾拳 / 右勾拳（伤害 13、体力 10、前摇 100ms、收招 240ms；命中基础分与直拳同为 10，共享连击 / 反击倍率） |
| `Space`（按住） | 完整格挡 |
| `H`（按住） | 半格挡 |
| `A` / `D` | 左闪 / 右闪 |
| `S` | 下潜闪避 |
| `Esc` / `P` | 暂停 / 继续；结算与暂停面板内可返回首页或重新开始 |

规则要点（CLASSIC 经典对战）：玩家与 AI 生命值各 100，一回合 60 秒；直拳伤害 10 / 体力 8 / 前摇 120ms，勾拳伤害 13 / 体力 10 / 前摇 100ms（收招 240ms），勾拳命中基础得分与直拳同为 10；出拳命中得分，连续命中形成 COMBO（每段 +5%，封顶 +15%），在对手出拳前摇期间命中触发 COUNTER（×1.3 并额外 +5 分）；完整格挡减伤至 15% 并得奖励分 +3、半格挡减半，但格挡消耗体力并可能被破防眩晕 0.9s；对手出拳前摇有琥珀色预警，命中后触发受击动画与 0.22s 受击硬直；任意一方生命值归零即 KO 终结，时间到按剩余生命值判定、相同时比较得分。AI 三档难度（新手 / 挑战者 / 冠军）具有不同的出拳前摇、攻击频率与防守倾向，能主动攻击、防御、闪避。

## 六种游戏模式

模式管理模块位于 `src/game/modes/`：`definitions.ts` 定义六种模式的元数据（卡片要点、规则说明、摄像头 / 键盘提示、是否受难度影响），`factory.ts` 的 `createModeEngine({ mode, difficulty, seed })` 统一创建引擎，`engines/` 下各引擎实现同一个 `ModeEngine` 接口（`step(playerInput, dtMs)` / `getSnapshot()`），`results.ts` 的 `buildModeRecord` / `buildModeResultView` 统一产出战绩记录与结果页文案，`ModeHud` 按 `snapshot.modeData` 渲染各模式的专属面板与目标提示。视觉识别输入、键盘输入、暂停 / 重开、战绩分榜写入与统一结果页对所有模式一致生效。

| 模式 | 级别 | 时长 | 开始 / 结束 | 计分规则 | 界面提示 |
| --- | --- | --- | --- | --- | --- |
| CLASSIC 经典对战 | CORE | 60 秒 | 三档 AI 对手；KO 或时间到判定 | 命中得分、交替连击、COUNTER、格挡 / 闪避奖励、KO +50、时间到获胜 +20 | 经典战斗 HUD（双方 HP / 体力 / 分数 / 计时） |
| TRAINING 沙袋训练 | CORE | 30 秒 | 重型沙袋，时间到即结算 | 干净命中 = 10 + 拳速加成，再乘交替连击倍率（最高 +15%） | 沙袋回摆条、CLEAN / GLANCE 判定、出拳 / 命中 / 命中率 / 最快拳速 / 最高连击 |
| DEFENSE 防守训练 | CORE | 45 秒 | AI 连续出拳；HP 归零失败，撑满 45 秒成功 | 完整格挡 +10、半格挡 +5、闪避 +15，连防每次再 +2（上限 +10） | 来拳前摇进度条（手别 / 拳种）、连防、成功 / 失误、各类防守次数 |
| COMBO 连击挑战 | EXTENDED | 60 秒 · 6 组 | 按提示顺序打完 6 组随机组合即成功（每组 3 / 3 / 4 / 4 / 5 / 5 拳）；时间到失败 | 正确一步 10 分 + 连击每步 +2（上限 +10）；整组零失误 +30 / 有失误 +15 | 组合提示条（已完成 / 当前 / 待出拳）、本组进度、连击、失误、整组奖励 |
| SURVIVAL 生存挑战 | EXTENDED | 无尽 · 最长 5 分钟 | 每 10 秒提速一波；HP 归零结束 | 存活每秒 +3；格挡 / 半挡 / 闪避与连防奖励同 DEFENSE | 波次、已存活时间、连防与防守统计、来拳前摇进度条 |
| RHYTHM 节奏拳击 | EXTENDED | 19.2 秒 · 100 BPM | 32 拍内按拍点提示出拳；结束按准确度评级 | 拍点 ±100ms PERFECT +30、±200ms GOOD +15，错过或出错 MISS；准确度 ≥60% 过关、≥35% 平局（S / A / B / C / D 评级） | 节拍点脉冲、窗口拍点提示条（左右手 + 直 / 勾拳）、最近判定与偏差毫秒、准确度 / 评级 |

规则细节：

- **沙袋训练**：每次干净命中后沙袋回摆 330ms；回摆未结束时再出拳只算擦碰（伤害 2、不得分、不计命中、断连击、不刷新回摆计时）。
- **防守训练 / 生存挑战**：防守训练 AI 前摇固定按难度（最低 300ms）；生存挑战每 10 秒进入下一波，前摇每波 -55ms（最低 260ms）、出拳间隔逐波缩短。玩家可以出拳但不造成伤害、不打断 AI。时间到瞬间仍在空中的来拳不算落地，不计入总攻防、也不算失误。
- **连击挑战**：连击跨组保留；打错一步本组进度归零、连击清零并记一次失误；整组最后一拳正确时结算整组奖励并立即生成下一组；本模式不限体力，保证连续按提示出拳不被体力打断。
- **节奏拳击**：共 14 个拍点，从 beat 4 起每 2 拍一个（左右手交替，前两个固定直拳，其余随机直拳 / 勾拳）；错过或出错的拍点记 MISS，无输入时过期拍点同样记 MISS。配有程序化 Web Audio 节拍伴奏（`src/audio/RhythmMusic.ts`），随暂停 / 重开 / 结束同步启停。
- 键盘备用在六种模式下通用：`J` / `K` 左右直拳、`U` / `I` 左右勾拳、`Space` / `H` 完整 / 半格挡、`A` / `D` / `S` 闪避；所有成绩按当前输入模式写入对应的 CAMERA / KEYBOARD 分榜，战绩弹窗支持按模式筛选且各模式展示专属统计项。

## 动作识别测试页（Vision Lab）

首页点击「动作识别测试」（或摄像头检查页的入口按钮）进入。站到摄像头前即可真实挥拳测试：

1. 页面打开即从本地加载 MediaPipe Pose Landmarker（`/mediapipe/wasm/vision_wasm_internal.*` + `/mediapipe/models/pose_landmarker_lite.task`，优先 GPU 委托、失败自动回落 CPU）。
2. 点击「开启摄像头，开始真实识别」授权并开启摄像头；画面为镜像实时预览，叠加 33 点人体骨骼（左手琥珀色、右手红色，腕部带 `L`/`R` 标注）。
3. 按页面顶部 7 张动作指南做出动作，调试面板与事件日志会实时显示真实识别结果：

| 事件 | 动作 | 关键判定 |
| --- | --- | --- |
| `PUNCH_LEFT` / `PUNCH_RIGHT` | 左手 / 右手直拳 | 先屈肘收拳（预备）→ 快速前伸（肘伸展比、时间窗内伸展增幅、前伸距离、前向速度、腕速同时达标）→ 收拳后重新武装；同一只手有冷却。**真实相机校准**：肘伸展比 ≥ `punchExtMin` 直接通过；落在辅助通道 `[punchAssistExtMin, punchExtMin)`（标准 `0.76–0.86`）时需**肘部前摆或肩部内转**至少一项达标（关节自由度辅助通道），抵消 MediaPipe 对“朝镜头出拳”深度/伸展的低估 |
| `HOOK_LEFT` / `HOOK_RIGHT` | 左手 / 右手勾拳 | 屈肘停在体侧（向内坐标进入预备腔）→ 拳头沿水平弧线快速摆过中线（横向位移幅度、横摆速度、向内击打点、3D 腕速、适度伸展区间、前向速度同时达标），且**肘部前摆或肩部内转至少一项达标**（关节自由度：可更多依赖转肩或前顶肘部来完成）→ 拳头回到体侧后重新武装；同一只手有独立冷却（默认 360ms）。另设**前向速度上限** `hookMaxForwardSpeed`（标准 0.3、灵敏 0.35、严格 0.2 躯干/秒）：勾拳是横向弧线，朝镜头急刺的直拳不会因拳头摆过中线而被抢先误判为勾拳 |
| `GUARD` | 双手格挡 | 双手手腕同时高位（抬升、居中、屈肘、向前、肘低于腕）并稳定保持 `guardHoldMs`；单手只算半格挡，不触发事件 |
| `DODGE_LEFT` / `DODGE_RIGHT` | 左侧 / 右侧闪避 | 躯干相对平滑基线的横移幅度、峰值速度与时间窗内位移同时达标，回到中线附近后才可再次触发 |

- **直拳阈值（标准预设）**：伸展比 ≥ 0.86（直接）/ 辅助下限 0.76（需关节驱动）；伸展增幅 ≥ 0.08；肩到腕距离 ≥ 0.75 躯干；手腕领先肩部 ≥ 0.42 躯干；3D 腕速 ≥ 1.2 躯干/秒且（前向速度 ≥ 0.35 或画面速度 ≥ 1.5 肩宽/秒）；冷却 320ms。灵敏预设（伸展 0.82 / 辅助 0.72 / 增幅 0.06 / 距离 0.68 / 前伸 0.38 / 腕速 0.9 / 前向 0.25 / 画面 1.2 / 冷却 260ms）与严格预设（0.9 / 0.84 / 0.12 / 0.82 / 0.55 / 1.8 / 0.55 / 2.0 / 420ms）各自成体系。旧参数（伸展 0.9、增幅 0.14、前伸 0.7、距离 0.85、腕速 1.6）按理想夹具设定，真实摄像头下朝镜头出拳时 MediaPipe 会低估深度与伸展，导致左右直拳难以触发，现已按真实相机校准并在两档均保留关节自由度辅助通道；同一只手的直拳与勾拳触发后共享冷却锁定（直拳触发也顺延勾拳冷却，反之亦然），一次挥拳不会同时或连续触发两类事件。
- **调试面板**：识别状态（待机 / 模型加载中 / 就绪 / 未检测到人体 / 置信度过低 / 正在追踪 / 出错）、摄像头运行状态、当前动作、最近触发置信度、格挡等级与保持进度、躯干偏移、七类动作计数与清零、左右手腕坐标（镜像归一化）与全部特征（可见度、肘伸展比与角度、腕速、前向速度、前伸距离、抬升高度、向内坐标、横摆速度、横摆幅度、肘部前摆、肩部转动、格挡高位、出拳阶段/冷却、勾拳阶段/冷却与重新武装状态）、性能指标（rAF 循环 FPS、姿态识别 FPS、模型推理耗时与峰值、动作判定耗时）。
- **阈值配置**：灵敏 / 标准 / 严格三档预设，外加 15 个滑杆（出拳速度、前向速度、伸展阈值、伸展增幅、出拳冷却、勾拳最大伸展、勾拳横摆速度、勾拳横摆幅度、格挡保持、闪避位移、闪避速度、闪避冷却、平滑最低截止频率、平滑速度系数、最低关键点置信度），拖动后立即作用于识别器，可一键恢复标准参数。
- **独立于游戏渲染**：`VisionLoop` 由 `requestAnimationFrame` 驱动（优先使用 `requestVideoFrameCallback` 在视频帧到达时取帧），只在 `<video>` 出现新帧时推理一次，最新帧优先、同一帧不重复处理；推理引擎 `poseEngine` 优先放入 Web Worker（`poseWorker.ts`，主线程只做 `createImageBitmap` 与接收结果，单次推理耗时在 Worker 内实测），Worker 不可用或初始化失败才回退主线程，两条路径对上层完全一致。识别器 `ActionRecognizer` 为纯 TypeScript 且每帧零对象分配，不触碰 Phaser / React 渲染。调试快照约 8Hz 推送给 React。
- **本地资源**：`public/mediapipe/wasm` 与 `public/mediapipe/models` 随站点部署，页面运行时只请求本站资源。

## 第一人称拳套实时同步与同步实验室（Sync Lab）

> 技术栈说明：CAMERA 模式对战默认是 **Three.js** 渲染的第一人称 3D 拳台（`src/render/firstPerson/`，独立异步 chunk），可切换回 **Phaser 3** 的 2D 侧视拳台。2D 画面里的第一人称拳套是叠加在拳台画面前景的独立 Phaser 图形层（`src/render/fight/FirstPersonGloves.ts`）；3D 视角的 3D 拳套（`PlayerGloves3D`）与它消费同一份 `GloveRuntime` 样本、使用同一套归一化映射；同步实验室里的拳套预览是等价的 Canvas 2D 绘制。

核心原则是**两套系统严格解耦**：

- **A. 拳套实时跟手系统**（`src/vision/glove/`）：`GloveTracker` 只吃 MediaPipe 关键点（肩 / 肘 / 腕），用 One Euro 滤波 + 速度估计计算左右手腕的镜像画面坐标、前向深度、旋转与缩放，以及肘角、腕肩距离、肩部转动、置信度等运动学量；`GloveRuntime` 为左右手各维护独立通道，在两次推理之间做有上限的短时外推：外推时长 = 姿态年龄 + 该结果的推理管线耗时（`resultAt − frameArrivedAt`，封顶 400ms），总时长封顶 `maxPredictionMs`（140ms）；xy / 深度 / 旋转三个通道各自有速度阈值（0.3 / 1.1 / 1.3，均高于 30fps 静止关键点抖动的速度）与**软增益门限**——速度刚过阈值只按比例外推，达到阈值 2 倍才全额补偿，静止抖动几乎不触发外推；位移上限 `maxPredictionDistance` 0.1、`maxPredictionDepth` 0.26、`maxPredictionRotation` 0.34 同时约束急停过冲（`predictionEnabled` 可关）。实测（30fps 摄像头 + 45ms 推理管线 + 60fps 渲染的回放仿真）：开启预测后直拳 / 勾拳的 xy / 深度 / 旋转滞后由滤波后的约 76–92ms 降到约 42–60ms。真实手腕一动，同侧拳套在下一个渲染帧就移动，不等识别结果。**双手格挡保持**：`VisionLoop` 每帧把识别器给出的左右手实时格挡高位（`guardHigh`）交给 `GloveRuntime.noteGuard`——双手同时高位且稳住满 `guardHoldDelayMs`（140ms）后，拳套从当前追踪位置平滑收敛到守备锚点（左 `(0.36, 0.40)` / 右 `(0.64, 0.40)`、深 0.22、旋转 ±0.22，收敛时间常数 140ms），之后不再跟随摄像头手位漂移，只做自身轻微正弦摆动（xy 约 ±0.007 / ±0.013、深度约 ±0.016、旋转约 ±0.05）；单手另行离位时只释放该侧，且释放条件同时检测原始 `guardHigh` 变化与速度（平面 0.85 / 深度 2.6 / 旋转 3.0，均高于静止抖动实测上限）——直拳出拳第一帧即凭深度速度释放、勾拳凭原始格挡位下降或速度释放；释放后经 `guardReleaseBlendMs`（70ms）从保持姿态平滑过渡回真实跟手，收拳回到高位后重新锁定（`guardHoldEnabled` 可关）。
- **B. 拳击动作识别系统**（`ActionRecognizer`）：保留 `PUNCH_LEFT` / `PUNCH_RIGHT` / `HOOK_LEFT` / `HOOK_RIGHT`（直拳与勾拳的判定特征见上图），只负责确认拳法类别与攻击有效性；每个动作事件带唯一 `id`（`act-<实例>-<序号>`），一次真实出拳只触发一次攻击。对局中出拳命中才出现冲击波 / 音效 / 伤害数字，挥空不会强行播放命中特效。针对真实摄像头 30fps + 关键点抖动工况：直拳腕速达标后有 `punchSpeedMemoryMs`（160ms）短暂记忆窗口——速度峰值比位置类条件（reach / 前伸）早一帧到达时仍判为有效出拳（事件里记录达标时的真实速度）；直拳预备证据只采信上次出拳之后的帧，避免收拳未完成时被再次判定。
- **与攻击动画同步**：`FirstPersonGloves` 每帧渲染 `GloveRuntime` 里的真实跟手位置（位置 / 旋转 / 缩放 / 深度 / 左右手拇指朝向），只在快速移动时出现短促拖尾（减少动态效果时禁用）；拳套回位由真实手腕收回驱动或平滑回归守备位，不会在玩家已经收拳后继续播完整的预设出拳动画。
- **不重复触发**：识别层冷却 + 重新武装、`CameraInputSource` 冷却去抖、引擎攻击状态机三层防线；对局中拳套命中攻击的判定仍完全由 `ActionEvent → CameraInputSource → InputFrame → 引擎` 这条链决定。

**同步实验室**（首页「同步实验室」/ `sync` 屏幕，`src/pages/SyncPage.tsx`）是开发者调试页，实测显示：

| 指标 | 说明 |
| --- | --- |
| 摄像头实际帧率 / 推理频率 | 由视频帧 `currentTime` 推进与每次真实推理统计 |
| 拳套渲染帧率 | 独立 rAF 渲染循环里 `noteRendered` 的实际帧数（1 秒滑动窗口） |
| MediaPipe 推理耗时 / 峰值 | 每次 `detectForVideo` 在推理线程内的实测耗时 |
| 最新识别结果年龄 | 现在时刻 − 最新结果到达时刻 |
| 识别丢帧 | 新视频帧到达但推理正忙被丢弃的帧数（最新帧优先，不积压旧帧） |
| 左右手腕实时坐标、当前动作分类、动作置信度、最近事件（含 action ID） | 来自真实识别链路；无人体时如实显示未追踪 / 无事件 |
| 拳套目标位置 / 实际位置（x、y、深度） | 每侧分别显示；实际位置含短时外推，标注是否命中预测 |
| 端到端延迟 | `frame`（姿态帧到达 → 渲染）、`strike`（手腕起动 → 拳套开始移动）、`recognize`（手腕起动 → 动作识别确认）、`attack`（手腕起动 → 出拳指令，仅 CAMERA 对战中采样）；各显示样本数、最近、P50、P95、最大值 |
| P95 判定 | 初期目标 `frame.p95 < 100ms`；无样本时如实显示「样本不足」，不伪造达标 |

- 同步实验室的画中画叠加**拳套轨迹可视化**：真实手腕位置（圆点）与拳套位置（菱形）用连线相连，可直接观察两者是否存在延迟；底部是动作事件日志。
- 页面内可开关预测补偿、清空延迟样本、清空事件日志。
- 开发模式下提供确定性姿态回放接口 `window.__rbDevPose.play(frames, { loop })`（仅 `import.meta.env.DEV` 且仅经 `VisionLoop` 参与回放；生产构建不安装，真实摄像头路径从不启用），用于自动化测试在不使用随机假数据的前提下按真实时间回放固定关键点序列，走与真实摄像头完全相同的后处理链路（无真实推理，`inferenceMs = 0`）。
- **实测记录（自动化运行，写入 `test-results/sync-lab-*.json`）**：
  - 假摄像头设备链路（Edge + 假设备 + 本地 Pose 模型 GPU 委托，Worker 引擎，无人体）：摄像头约 21 fps、推理约 21–24 fps、拳套渲染循环约 146 fps（无头环境 rAF 不锁 60）、推理平均约 21ms / 峰值约 51ms、结果年龄约 31ms；无人体时面板如实显示未追踪、无延迟样本、P95「样本不足」、0 条事件。
  - 确定性姿态回放（无真实推理）：`frame` 延迟 P95 约 0.6ms、`strike` 延迟 P95 约 0.8ms、`recognize` 延迟 P50 约 85ms；四种拳法各触发 1 次且 action ID 唯一、无重复；勾拳峰值与直拳轨迹分离并自然回到守备位。
  - 以上数字是自动化环境的实测值，**不是**真实摄像头 + 真人的端到端结果；真实设备上的最终验收需在同步实验室里用真实摄像头完成（物理摄像头、光照与人体姿态都会影响识别耗时与结果年龄）。

## CAMERA 模式对战与反馈

1. 首页「开始游戏」进入模式选择页：点击模式卡片查看玩法介绍与规则（CLASSIC / DEFENSE / SURVIVAL 另可选三档难度，TRAINING / COMBO / RHYTHM 使用固定规则）→「配置摄像头并继续」进入「摄像头启动」页。页面显示本地动作模型状态（加载中 / 就绪 · GPU 或 CPU / 加载失败）；开启摄像头后，模型就绪时「开始比赛（摄像头动作识别 · CAMERA）」按钮可用。模型加载失败可重试，或直接「先用键盘备用模式开战（KEYBOARD ASSIST）」。
2. 进入对战页后默认是 **3D 第一人称**画面（Three.js，懒加载独立 chunk）：相机即玩家双眼——守备时双拳在画面下方，直拳向对手前伸、勾拳横摆越过中线，拳套位置全部来自 `GloveRuntime` 的实时跟手样本（`PlayerGloves3D`，与出拳判定无关）；对手 / 沙袋、围绳立柱、观众席与聚光灯为程序化低模 3D，闪避 / 受击 / 破防 / KO 会带动相机横移、下潜、后仰或倒地，命中闪光、冲击环、浮动伤害数字（含 `COUNTER` / `COMBO` 与得分加成）由 3D 特效层 `Effects3D` 按 1280×720 设计坐标投影绘制。右下角「切到 2D」可随时切到 Phaser 2D 侧视画面（含 2D 第一人称拳套层 `FirstPersonGloves`），再点「切到 3D」切回；对局、识别与 HUD 不受视角切换影响，任意时刻只有一个渲染画布。HUD 显示 `CAMERA` 徽标与识别状态 chip（待机 / 模型加载中 / 等待首帧 / 未检测到人体 / 正在追踪 / 置信度低 / 识别出错）；右上画中画保留镜像摄像头预览并叠加骨骼，标注「CAMERA · 实时识别」。对手出拳前摇预警、受击动画、命中闪光、浮动伤害数字（含 `COUNTER` / `COMBO` 与得分加成）、挥空 / 命中 / 格挡 / 破防 / 闪避 / KO 音效和震动反馈均实时触发。
   - **实时调试面板**（`src/components/fight/FightDebugOverlay.tsx`）：仅在 CAMERA 模式显示于对战画面左上角（只读、不拦截操作；键盘降级 / 键盘模式不显示），全部数据来自真实链路：游戏 FPS（渲染循环实测）、识别帧率（次/秒，附摄像头帧率属性）、识别耗时（推理 ms · 后处理 ms）、动作识别结果（无 / 双手格挡 / 某拳法 + 置信度 %）、左右手腕坐标（镜像归一化，无人体时如实显示「未检测」）、左右拳套当前位置与实际深度（取自渲染端同一套 `GloveRuntime` 采样，外推帧标注「外推 +Nms」，双手格挡锁定期间标注「格挡保持」，无追踪时如实显示「未追踪」）、帧延迟（帧到达 → 渲染的 P95 与样本数）、识别延迟（手腕起动 → 识别确认的 P50 / P95 与样本数）；尚无样本时显示「采样中」。
3. 通过 `VisionLoop`（独立 rAF 循环）识别出的 `ActionEvent` 只交给 `CameraInputSource`：它不依赖 MediaPipe / DOM / Phaser，负责时间戳乱序拒绝、每个手独立 320ms 冷却去抖（直拳与勾拳共享）、待消费队列上限 2 拳、闪避单槽与 420ms 冷却、格挡锁存与 160ms 释放宽限，输出与键盘完全同构的 `InputFrame`；`InputRouter` 按模式轮询对应输入源，当前模式引擎再用 `BoxerActor` 攻击状态机（前摇 / 命中 / 收招）与输入缓冲做最终裁决，因此单帧识别波动不会重复出招。
4. 对局中任意键盘战斗键（`J` `K` `U` `I` `Space` `H` `A` `D` `S`）都会立即切回键盘并把该局标记为 `KEYBOARD ASSIST`，识别循环随之停止、画中画退化为「CAMERA · 仅预览」、画面回到 2D 侧视（切换按钮隐藏）；本局成绩写入键盘分榜。
5. 异常兜底：动作模型加载失败、识别循环出错、摄像头画面不可用都会在对战页顶部给出中文提示条，可重试或按键盘键切到 `KEYBOARD ASSIST` 继续打完。
6. 反馈实现：`src/audio/FightAudio.ts` 用 Web Audio 振荡器 + 噪声缓冲实时合成全部音效（首次用户手势解锁，无外部音频文件）；`src/app/haptics.ts` 按事件类型映射 `navigator.vibrate` 震动模式，不支持或调用被拒时静默返回 `false`；浮动伤害数字与得分提示由 Phaser 特效层（`src/render/fight/effects.ts`，2D 侧视）与内容一致的 Three.js 特效层（`src/render/firstPerson/effects3d.ts`，3D 第一人称，挂载于相机空间）根据引擎事件绘制。

## 校验与测试

```bash
npm run typecheck  # tsc -b
npm test           # Vitest 单元测试（战斗核心 / 六模式引擎 / AI / 输入 / 视觉输入适配 / 反馈 / 持久化 / 状态 / 能力检测 / 动作识别）
npm run e2e        # Playwright 端到端测试（模拟摄像头 + 本地模型真实推理，含六种模式流程）
```

- 单元测试共 15 个文件、224 条：
  - `tests/unit/gloveTracker.test.ts`（10 条）：拳套跟手核心——镜像左右手映射不颠倒、左 / 右直拳只带动同侧拳套且起始帧不重复、左 / 右勾拳横向过中线且旋转自然 / 深度保持低位（与直拳轨迹不同）、静止抖动抑制（One Euro 滤波后抖动小于原始输入）、可见度不足 / 无人体立即停止追踪并可恢复、运动学指标（置信度、肘角、腕肩距离、肩部转动）、`glovePointToView` 反算回镜像画面坐标、校准锚点与 `reset`。
  - `tests/unit/gloveRuntime.test.ts`（15 条）：`GloveRuntime` 短时预测开关与外推上限、姿态年龄 + 推理管线耗时补偿（xy / 深度 / 旋转三通道分别外推与各自上限）、**软增益门限**（速度刚过阈值按比例外推、达到 2 倍阈值才全额补偿、阈值以下不外推）、结果年龄与过期回收、帧延迟 / 起动 / 识别 / 攻击延迟统计与 `resetLatency`、`renderFps`、`getDebugSnapshot` 左右手目标与实际位置、`setPredictionEnabled` 等；**双手格挡保持（4 条）**：双手高位连续 140ms 才锁定且锁定时位置连续不跳变、锁定后摄像头手位漂移 ±0.06 时拳套停在守备锚点附近只做小幅自身摆动（缩放仍随深度变化）、半格挡永不锁定、单手离位 / 深度速度 / 平面速度 / 旋转速度各释放通道只释放对应侧并在速度低于阈值时保持、释放后 70ms 线性混合回真实跟手、`guardHoldEnabled: false` 不锁定、调试快照 `targetX` 仍跟手而 `actualX` 停在锚点、`reset` 清空保持与计时。
  - `tests/unit/gameModes.test.ts`（31 条）：六种模式引擎与统一结果层——模式工厂与确定性种子、`BoxerActor` 复用（前摇 / 收招 / 闪避无敌 / 连击倍率）、TRAINING 干净命中 / 擦碰 / 拳速加成 / 30 秒结算、DEFENSE 完整格挡 / 半格挡 / 闪避 / 破防 / KO 落败 / 45 秒撑满成功、SURVIVAL 每秒 +3 存活分 / 波次提速 / 挂机 KO、COMBO 组合生成 / 按序计分 / 整组奖励 / 打错重置 / 全部完成与超时、RHYTHM 拍点生成 / PERFECT / GOOD / MISS / 准确度评级 / 过关与平局线，以及 `buildModeRecord` / `buildModeResultView` 的统一记录与文案、旧快照回退 classic。
  - `tests/unit/visionRecognizer.test.ts`（47 条）：用确定性姿态夹具驱动 `ActionRecognizer`，覆盖左右直拳（含不重复触发、冷却、收拳重新武装、慢动作/低可见度/未收拳/无预备拒绝）、**真实相机直拳校准**（降级直拳经关节自由度辅助通道在标准 / 灵敏预设触发且左右对称、朝中线横摆越线带转肩的直拳不被抢先误判为勾拳或双触发、无肘前摆/肩内转时辅助通道不放行）、**左右勾拳与关节自由度**（屈肘横摆弧线、向内击打点、重新武装、冷却、慢速/低可见度拒绝、仅肘前摆触发、仅肩内转触发、两者皆无不触发、直拳/勾拳互不误判、三档预设、阈值热更新）、格挡（完整/半格挡、滞回、保持时长）、左右闪避（幅度、速度、回中重新武装）、噪声与缺帧（`markNoPose`）、肩部低可见度、配置热更新与预设；**30fps 低帧率与噪声（真实摄像头工况回归）**（4 条）：30fps + 0.012 噪声下四种拳法各 12 个噪声种子全部恰好触发 1 次且不误判、降级直拳（速度记忆 + 辅助通道）左右手 12 种子全部触发且事件速度为达标时的真实值、灵敏 / 标准预设快速收拳不触发第二次判定、30fps 静止格挡 + 0.02 噪声 4 秒零误报。
  - `tests/unit/fightEngine.test.ts`（24 条）：规则与战斗引擎，包括左右勾拳的伤害 13 / 体力 10 / 前摇 100ms / 收招 240ms、格挡结算、连击循环、反击、输入缓冲与「勾拳优先于同帧直拳」。
  - `tests/unit/cameraInput.test.ts`（26 条）：覆盖 `CameraInputSource` 七类事件映射、同手冷却与左右手独立（直拳与勾拳共享冷却）、队列上限、乱序时间戳拒绝、闪避单槽冷却、禁用/释放、格挡锁存与释放宽限、单帧丢失人体；以及通过 `InputRouter` + `FightEngine` 验证视觉出拳（含勾拳）/ 连击 / 格挡 / 闪避完整链路与防重复触发。
  - `tests/unit/input.test.ts`（10 条）：键盘输入源，含 `U` / `I` 左右勾拳与直拳队列独立、reset / 失焦 / 禁用清空。
  - `tests/unit/calibration.test.ts`（16 条）：摄像头校准流程与预设推荐。
  - `tests/unit/feedback.test.ts`（5 条）：覆盖 `vibrationForEvent` 各事件分支（含勾拳）、`triggerHaptics` 的可用 / 不支持 / 抛错降级，以及 `FightAudio` 在无 AudioContext 时的静默降级与解锁后全事件类型合成调度。
  - 其余：`visionInfra`（10，含 `poseEngine` 回退与 Worker 协议）、持久化（8）、AI（7）、能力检测（5）、应用状态（6）、引导（4）。
- E2E 默认复用系统已安装的 **Microsoft Edge**（`channel: 'msedge'`），并使用 Chromium 假摄像头参数（`--use-fake-device-for-media-stream`、`--use-fake-ui-for-media-stream`）。
- 如需改用 Playwright 自带 Chromium：先执行 `npx playwright install chromium`，再运行 `PW_CHANNEL=chromium npm run e2e`。
- E2E 共 24 条（原有 12 条 + 六模式 6 条 + 同步实验室 2 条 + 3D 第一人称视角 4 条）：
  - 原有 12 条：摄像头真实预览（假设备流）→ 模型就绪 → CAMERA 模式开战（CAMERA 徽标、识别状态 `no-person`、骨架画布不伪造关键点）→ 键盘介入自动降级为 KEYBOARD ASSIST → 出拳、格挡、暂停/恢复/重开；完整对局结算写入 `KEYBOARD` 分榜且 `CAMERA` 分榜保持为空；设置持久化；权限被拒与浏览器不支持时的提示和键盘备用；动作模型加载失败时「开始比赛」保持禁用且可重试 / 键盘开战；动作识别测试页（本地 WASM/模型加载、无人体时如实报告 `no-person` 且计数为 0、性能指标推进、阈值预设/自定义/恢复、重新连接、关闭摄像头、返回主页释放设备、权限被拒提示）。
  - `tests/e2e/modes.spec.ts`（6 条）：模式选择页六张卡片、详情切换与难度区显隐；TRAINING 键盘出拳连续命中（连击 ×2）、30 秒结算显示「训练时间到」、写入 KEYBOARD 分榜、重开复位与战绩弹窗按模式筛选；DEFENSE 按住空格完整格挡得分、连防统计与暂停冻结；COMBO 按提示顺序出拳推进进度、整组奖励与打错重置；SURVIVAL 挂机被击倒后结果页展示「止步第 N 波 · HP 归零」并可重开；RHYTHM 错过拍点判 MISS 并按时长以「准确度 0% · 评级 D」结算。
  - `tests/e2e/sync.spec.ts`（2 条）：同步实验室。① 真实摄像头链路（假设备）：只请求本站资源，模型就绪（Worker / 主线程），无人体时面板如实显示无样本 / 未追踪 / P95「样本不足」/ 0 条事件，预测开关与关闭摄像头复位，实测指标写入 `test-results/sync-lab-camera-metrics.json`；② 确定性姿态回放（`__rbDevPose.play`，与真实摄像头同一后处理链路）：左直拳 / 右直拳 / 左勾拳 / 右勾拳依次回放，断言拳套跟手与左右映射、勾拳与直拳轨迹 / 深度 / 旋转分离、同侧独立、预测外推命中、回守备位、每种拳法恰好 1 个事件且 action ID 唯一、无重复触发，延迟样本写入 `test-results/sync-lab-replay-metrics.json`。
  - `tests/e2e/fightView3d.spec.ts`（4 条）：3D 第一人称视角、实时调试面板、双手格挡保持与 2D 切换。① CAMERA 开战默认 `data-view="fp3d"` 且画布为 Three.js（`data-engine="three"`）、显示切换按钮与实时调试面板；点「切到 2D」→ `side2d`（Three 画布移除、仅 1 个 Phaser 画布、按钮文案变化）→ 再切回 `fp3d`；暂停冻结计时、继续、重新开始（计时复位且仍为 3D 单画布）；按 `J` 降级键盘后按钮与调试面板消失并回到 2D 侧视；② 实时调试面板：游戏 FPS / 识别帧率 / 识别耗时来自真实链路持续刷新，假摄像头无人体时手腕「未检测」、拳套「未追踪」、动作「无」；循环回放「格挡 → 左直拳 → 格挡」（`__rbDevPose.play`）后，左手腕 / 左拳套坐标始终在左半侧、右手腕 / 右拳套在右半侧，动作识别显示「左直拳 · 置信 N%」，帧延迟 P95 与识别延迟 P50 / P95 出现实测样本；③ 键盘模式开战：`side2d`、无切换按钮、无调试面板、无 Three.js 画布；④ 双手格挡保持（`__rbDevPose.play` 单次回放「双手高位稳住 → 左直拳 → 收回格挡」，60fps 合成关键点抖动 + 躯干缓慢横移带动摄像头手腕持续漂移）：锁定后左右拳套 `data-guard-hold="true"` 并标注「格挡保持」、`data-predicted="false"`、位置停留在各自守备锚点带内，摄像头手腕横移范围 > 0.008 而两只拳套横移范围 < 0.03（不跟手漂移且存在自身小幅摆动）；左直拳时只有左拳套解除保持并前伸（深度 > 0.5）、右拳套保持不动；收拳后左拳套重新锁定回守备带内。


## 目录结构

```
src/
  app/          屏幕路由类型、摄像头能力检测、错误分类、摄像头会话单例与 Hook、震动反馈（haptics）
  audio/        FightAudio（Web Audio 实时合成拳击音效）、RhythmMusic（节奏模式节拍伴奏，无外部音频资源）
  game/
    core/       纯 TypeScript 规则/战斗引擎（60Hz 固定步长）、快照与事件类型、战绩记录
    modes/       六模式管理模块：definitions（模式元数据 / 规则 / 提示）、factory（引擎工厂）、engines/（Classic / Training / Defense / Combo / Rhythm 引擎 + BoxerActor + shared）、results（统一战绩记录与结果页文案）、constants（各模式数值）
    ai/         AI 对手决策（只输出 InputFrame，与玩家输入同构）
    input/      键盘输入源、CameraInputSource（视觉事件 → InputFrame 去抖/冷却适配）、InputRouter（键盘活动自动降级并标记）
    session/    GameSession：独立 rAF 累加器驱动当前模式引擎，对页面/渲染只暴露快照与事件
  pages/        首页、模式选择（六模式卡片 + 详情）、摄像头检查、动作识别测试、同步实验室（拳套同步 · 延迟监测）、对战、设置
  components/   通用 UI（Button / Modal / Toggle / SegmentedControl / 相机预览 / 战绩弹窗等）、fight/ 经典战斗 HUD 与分模式 ModeHud、暂停与结算面板、vision/ 调试面板 / 事件日志 / 阈值面板
  render/       渲染层（按需异步 chunk）：Phaser 2D 侧视（拳台、程序化贴图、双人拳手 Rig、命中闪光与浮动伤害数字、FirstPersonGloves 第一人称拳套层、FightScene）；Three.js 3D 第一人称（firstPerson/：FirstPersonFightScene 场景与相机运动、PlayerGloves3D 3D 拳套、OpponentRig / BagRig3D 对手与沙袋、Effects3D 特效与震屏、arena3d 拳台、textures3d 程序化贴图、layout3d 布局常量）；createFirstPersonFight（动态入口）
  store/        Zustand 应用状态 + 版本化 localStorage（real-boxing:v1）
  styles/       设计令牌与全局样式
  shared/       通用工具（格式化、随机数、className）
  vision/       动作识别与拳套同步：ActionRecognizer（判定核心）、config（阈值与预设）、filters（One Euro 平滑）、history（零分配环形历史）、glove/（GloveTracker 跟手滤波与运动学、GloveRuntime 运行时/短时外推/延迟统计、gloveDisplay 渲染态缓动、GloveTrajectoryPainter 轨迹可视化）、poseEngine / poseWorker / poseWorkerProtocol（Worker 优先、主线程回退的推理引擎）、poseLandmarker（主线程本地 PoseLandmarker 加载/缓存）、visionLoop（rAF + requestVideoFrameCallback 推理循环，最新帧优先）、devPoseSource（仅 DEV 的确定性回放源）、skeleton / skeletonOverlay（骨骼叠加 Canvas）、perf（性能监控）、status（识别状态推导）、types
public/mediapipe/ 本地部署的 MediaPipe WASM（wasm/vision_wasm_internal.*）与模型（models/pose_landmarker_lite.task）
tests/
  unit/         Vitest 单元测试
  e2e/          Playwright 端到端测试
```

## 数据与隐私

- 摄像头画面仅在本机浏览器内预览与本地推理，**不上传、不录制**。
- 所有设置与战绩保存在本机 `localStorage` 的 `real-boxing:v1` 键下；`CAMERA` 与 `KEYBOARD ASSIST` 两个分榜独立存储、独立排序、不混合（每个分榜最多保留 50 条）。
- 设置页支持镜像预览、显示键位提示、减少动态效果、默认对手强度，以及带二次确认的清空战绩。

## 设计约定

- `game/core` 与 `game/modes` 不依赖 React / Phaser / DOM，可单独测试；动作识别模块 `vision/` 同样不依赖游戏层。六种模式的引擎统一实现 `ModeEngine` 接口，`GameSession` 只按 `{ mode, difficulty, seed }` 通过工厂创建引擎——视觉识别接口对所有模式完全一致：视觉输入链路为 `VisionLoop → ActionEvent[] → CameraInputSource.ingestEvents → InputFrame → InputRouter → ModeEngine`，`CameraInputSource` 只认统一的 `ActionEvent`，各模式引擎只认 `InputFrame`，两者之间没有直接引用；识别层仅通过 `guardProvider` 暴露实时格挡等级；`VisionLoop` 每帧从识别器调试态读取左右手实时 `guardHigh` 并调用 `GloveRuntime.noteGuard`，是双手格挡保持的唯一触发来源（不读游戏引擎的格挡状态，键盘模式不涉及）。
- 统一结果层：所有模式结束时由 `GameSession` 产生 `fightEnd` 事件，`buildModeRecord` 把快照转成同构的 `FightRecord` 写入对应输入模式分榜，`buildModeResultView` 决定统一结果页的标题、判定原因与统计项；未知 / 旧版快照回退为 classic。
- 视觉输入在适配层（冷却 / 去抖 / 队列上限 / 锁存与宽限）和引擎层（攻击状态机 / 输入缓冲 / 体力）各有一次防线，单帧识别波动不会造成重复出招或防御闪烁。
- 渲染层不修改引擎状态，仅读取 `GameSession` 的快照与事件队列；音效与震动同样只订阅事件流，不反向影响战斗逻辑；识别/推理由独立 rAF 循环驱动，不参与游戏渲染。3D 第一人称场景（`FirstPersonFightScene`）与 2D `FightScene` 完全对称：只读同一份快照与事件队列，视角切换只销毁并重建渲染器，不影响对局状态；Three.js 通过动态 `import()` 按需加载（独立 chunk），键盘模式与 2D 侧视不会下载 3D 场景。
- 拳套同步（A 系统）与动作识别（B 系统）解耦：`GloveTracker` / `GloveRuntime` 只消费关键点，不读 `ActionRecognizer` 的结果；`FirstPersonGloves` 与同步实验室的拳套预览每帧只读 `GloveRuntime.sample()`，不等下一次推理完成；`ActionRecognizer` 的 `ActionEvent` 仍只经 `CameraInputSource` 进入战斗逻辑，拳套跟手从不触发出拳或伤害。
- MediaPipe WASM 与模型文件放在 `public/mediapipe/` 本地提供，运行时不访问境外 CDN；正式部署使用 HTTPS 并确保该目录随站点发布。Worker 推理（`poseWorker.ts`）在 Chromium module worker 下用同步 XHR + 间接 eval 补齐 `importScripts` 以挂载 `ModuleFactory`，失败时自动回退主线程并给出 `console.warn`。
