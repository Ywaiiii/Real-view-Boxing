import { useCallback, useEffect, useRef, useState } from 'react';
import { detectCameraSupport, type CameraCapabilities } from '../app/capabilities';
import { cameraSupportError } from '../app/cameraErrors';
import { cameraSession } from '../app/cameraSession';
import { useCameraState } from '../app/useCameraSession';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { CameraErrorNotice } from '../components/CameraErrorNotice';
import { CameraPreview } from '../components/CameraPreview';
import { ScreenShell } from '../components/ScreenShell';
import { TopBar } from '../components/TopBar';
import { VisionEventLog, type EventLogEntry } from '../components/vision/VisionEventLog';
import { CameraIcon } from '../components/icons';
import { cn } from '../shared/cn';
import { useAppStore } from '../store/appStore';
import { ActionRecognizer } from '../vision/ActionRecognizer';
import { loadCalibrationProfile } from '../vision/calibration';
import { configFromPreset } from '../vision/config';
import {
  EMPTY_LATENCY_SUMMARY,
  GloveRuntime,
  type GloveRuntimeDebug,
  type LatencySummary,
} from '../vision/glove/GloveRuntime';
import { GLOVE_SIDES, GloveTracker, type GloveSide } from '../vision/glove/GloveTracker';
import { GloveTrajectoryPainter } from '../vision/glove/GloveTrajectoryPainter';
import {
  createGloveDisplayState,
  stepGloveDisplay,
  type GloveDisplayState,
} from '../vision/glove/gloveDisplay';
import { disposePoseEngine, loadPoseEngine, type PoseEngine } from '../vision/poseEngine';
import { SkeletonOverlay } from '../vision/skeletonOverlay';
import {
  ACTION_LABELS,
  type ActionEvent,
  type ModelStatus,
  type PoseDelegate,
} from '../vision/types';
import { VisionLoop, type VisionDebugSnapshot } from '../vision/visionLoop';
import styles from './SyncPage.module.css';

const MAX_EVENT_ROWS = 30;
const PUSH_INTERVAL_MS = 80;
/** 初期优化目标：端到端动作响应 P95（视频帧到达 → 拳套渲染）低于 100 ms */
const SYNC_TARGET_P95_MS = 100;

interface EngineState {
  status: ModelStatus;
  engine: PoseEngine | null;
  kind: 'worker' | 'main' | null;
  delegate: PoseDelegate | null;
  loadMs: number;
  error: string | null;
}

interface SampleView {
  valid: boolean;
  x: number;
  y: number;
}

function fmt(value: number, digits = 1): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}

/** 第一人称拳套小预览：直接画 GloveDisplayState（由 GloveRuntime.sample 逐帧推进） */
function drawGlovePreview(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  displays: Record<GloveSide, GloveDisplayState>,
): void {
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (cssW <= 0 || cssH <= 0) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const bw = Math.round(cssW * dpr);
  const bh = Math.round(cssH * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  ctx.fillStyle = '#0b0c0e';
  ctx.fillRect(0, 0, cssW, cssH);
  // 中线与守备参考线
  ctx.strokeStyle = 'rgba(244, 242, 237, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cssW / 2, 0);
  ctx.lineTo(cssW / 2, cssH);
  ctx.stroke();

  const R = (56 / 720) * cssH;
  for (const side of GLOVE_SIDES) {
    const d = displays[side];
    const px = d.x * cssW;
    const py = d.y * cssH;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(d.rotation);
    ctx.scale(d.scale, d.scale);
    ctx.globalAlpha = d.tracking ? 1 : 0.42;

    // 前臂
    ctx.fillStyle = '#d99a6c';
    ctx.beginPath();
    ctx.moveTo(-R * 0.6, R * 0.62);
    ctx.lineTo(R * 0.6, R * 0.62);
    ctx.lineTo(R * 1.25, R * 5.2);
    ctx.lineTo(-R * 1.25, R * 5.2);
    ctx.closePath();
    ctx.fill();
    // 腕部缠带
    ctx.fillStyle = '#f4f2ed';
    ctx.beginPath();
    ctx.roundRect(-R * 0.74, R * 0.42, R * 1.48, R * 0.62, R * 0.22);
    ctx.fill();
    // 拳套主体
    ctx.fillStyle = '#b01d1e';
    ctx.beginPath();
    ctx.ellipse(0, R * 0.02, R * 1.06, R * 1.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ff4b44';
    ctx.beginPath();
    ctx.ellipse(-R * 0.06, -R * 0.14, R * 0.93, R * 0.96, 0, 0, Math.PI * 2);
    ctx.fill();
    // 拇指（朝向画面内侧）
    const thumb = side === 'left' ? 1 : -1;
    ctx.beginPath();
    ctx.ellipse(thumb * R * 0.86, -R * 0.02, R * 0.36, R * 0.51, 0, 0, Math.PI * 2);
    ctx.fill();
    // 高光
    ctx.fillStyle = 'rgba(255, 182, 174, 0.85)';
    ctx.beginPath();
    ctx.ellipse(-R * 0.34, -R * 0.5, R * 0.46, R * 0.25, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function LatencyRow({
  testId,
  label,
  desc,
  summary,
}: {
  testId: string;
  label: string;
  desc: string;
  summary: LatencySummary;
}) {
  const has = summary.count > 0;
  return (
    <div
      className={styles.latencyRow}
      data-testid={testId}
      data-p50={summary.p50.toFixed(2)}
      data-p95={summary.p95.toFixed(2)}
      data-max={summary.max.toFixed(2)}
      data-last={summary.last.toFixed(2)}
      data-count={summary.count}
    >
      <div className={styles.latencyHead}>
        <span className={styles.latencyLabel}>{label}</span>
        <span className={styles.latencyDesc}>{desc}</span>
      </div>
      <div className={styles.latencyNums}>
        <span>
          P50 <b>{has ? fmt(summary.p50) : '—'}</b>
        </span>
        <span>
          P95 <b>{has ? fmt(summary.p95) : '—'}</b>
        </span>
        <span>
          MAX <b>{has ? fmt(summary.max) : '—'}</b>
        </span>
        <span>
          n <b>{summary.count}</b>
        </span>
      </div>
    </div>
  );
}

/**
 * 拳套同步实验室（开发者延迟监测面板 + 真实摄像头验证环境）：
 * - A 系统（GloveTracker → GloveRuntime → 拳套渲染）与 B 系统（ActionRecognizer → 事件日志）同屏对照；
 * - 摄像头预览上叠加真实手腕 vs 虚拟拳套的轨迹对比（GloveTrajectoryPainter）；
 * - 所有帧率、耗时、延迟全部来自真实时钟测量（performance.now），没有样本时显示 “—”，不补零不伪造。
 */
export function SyncPage() {
  const navigate = useAppStore((state) => state.navigate);
  const mirrorCamera = useAppStore((state) => state.settings.mirrorCamera);
  const cam = useCameraState();

  const [support, setSupport] = useState<CameraCapabilities | null>(null);
  useEffect(() => {
    setSupport(detectCameraSupport());
  }, []);

  const [engineState, setEngineState] = useState<EngineState>({
    status: 'idle',
    engine: null,
    kind: null,
    delegate: null,
    loadMs: 0,
    error: null,
  });
  const loadTokenRef = useRef(0);

  const [recognizer] = useState(() => {
    const created = new ActionRecognizer(
      configFromPreset(useAppStore.getState().settings.recognitionSensitivity),
    );
    const calibration = loadCalibrationProfile();
    if (calibration) created.applyCalibration(calibration);
    return created;
  });
  const [runtime] = useState(() => new GloveRuntime());
  const trackerRef = useRef<GloveTracker | null>(null);
  const [predictionEnabled, setPredictionEnabled] = useState(runtime.predictionEnabled);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const skeletonCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const trajCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const gloveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<SkeletonOverlay | null>(null);
  const loopRef = useRef<VisionLoop | null>(null);
  const mirrorRef = useRef(mirrorCamera);
  mirrorRef.current = mirrorCamera;

  const [cameraRunning, setCameraRunning] = useState(false);
  const [loopRunning, setLoopRunning] = useState(false);
  const [loopError, setLoopError] = useState<string | null>(null);
  const [loopNonce, setLoopNonce] = useState(0);
  const [visionDebug, setVisionDebug] = useState<VisionDebugSnapshot | null>(null);
  const [runtimeDebug, setRuntimeDebug] = useState<GloveRuntimeDebug | null>(null);

  const [events, setEvents] = useState<EventLogEntry[]>([]);
  const nextEventIdRef = useRef(1);
  const [lastEvent, setLastEvent] = useState<ActionEvent | null>(null);

  // ---------- 本地推理引擎加载（Worker 优先；失败回退主线程） ----------
  const loadModel = useCallback(() => {
    const token = ++loadTokenRef.current;
    setEngineState((prev) => ({ ...prev, status: 'loading', error: null }));
    loadPoseEngine()
      .then((loaded) => {
        if (token !== loadTokenRef.current) return;
        setEngineState({
          status: 'ready',
          engine: loaded.engine,
          kind: loaded.kind,
          delegate: loaded.delegate,
          loadMs: loaded.loadMs,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (token !== loadTokenRef.current) return;
        setEngineState({
          status: 'error',
          engine: null,
          kind: null,
          delegate: null,
          loadMs: 0,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }, []);

  useEffect(() => {
    loadModel();
    return () => {
      loadTokenRef.current += 1;
    };
  }, [loadModel]);

  // DEV：暴露当前运行时，供自动化测试读取真实测量值
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    window.__rbGloveRuntime = runtime;
    return () => {
      if (window.__rbGloveRuntime === runtime) delete window.__rbGloveRuntime;
    };
  }, [runtime]);

  const handleEvents = useCallback((incoming: ActionEvent[]) => {
    const wallTime = Date.now();
    setEvents((prev) => {
      const fresh = incoming.map((event) => ({
        id: nextEventIdRef.current++,
        event,
        wallTime,
      }));
      fresh.reverse();
      return [...fresh, ...prev].slice(0, MAX_EVENT_ROWS);
    });
    if (incoming.length > 0) setLastEvent(incoming[incoming.length - 1]!);
  }, []);

  // ---------- 采集-推理循环：仅当摄像头就绪 + 视频元素挂载 + 推理引擎就绪时运行 ----------
  useEffect(() => {
    const video = videoRef.current;
    const canvas = skeletonCanvasRef.current;
    const engine = engineState.engine;
    if (cam.status !== 'ready' || !cam.stream || !video || !canvas || !engine) return;

    const tracker = new GloveTracker();
    const calibration = loadCalibrationProfile();
    if (calibration) tracker.applyCalibration(calibration);
    trackerRef.current = tracker;
    runtime.reset();
    setPredictionEnabled(runtime.predictionEnabled);

    const overlay = new SkeletonOverlay(canvas, mirrorRef.current);
    overlayRef.current = overlay;
    const loop = new VisionLoop({
      video,
      engine,
      recognizer,
      overlay,
      gloveTracker: tracker,
      gloveRuntime: runtime,
      callbacks: {
        onEvents: handleEvents,
        onDebug: (snapshot) => setVisionDebug(snapshot),
        onError: (error) => {
          setLoopRunning(false);
          setCameraRunning(false);
          setLoopError(error.message || '未知错误');
        },
      },
    });
    loopRef.current = loop;
    setLoopError(null);
    loop.start();
    setLoopRunning(true);
    setCameraRunning(true);

    return () => {
      loop.stop();
      if (loopRef.current === loop) loopRef.current = null;
      if (overlayRef.current === overlay) overlayRef.current = null;
      if (trackerRef.current === tracker) trackerRef.current = null;
      runtime.reset();
      recognizer.reset(true);
      setLoopRunning(false);
      setCameraRunning(false);
      setVisionDebug(null);
      setRuntimeDebug(null);
    };
  }, [
    cam.status,
    cam.stream,
    engineState.status,
    engineState.engine,
    recognizer,
    runtime,
    loopNonce,
    handleEvents,
  ]);

  useEffect(() => {
    overlayRef.current?.setMirror(mirrorCamera);
  }, [mirrorCamera]);

  // ---------- 独立的渲染循环：每帧读取最新拳套样本，不等下一次推理 ----------
  useEffect(() => {
    if (!cameraRunning) return;
    const trajCanvas = trajCanvasRef.current;
    const gloveCanvas = gloveCanvasRef.current;
    const painter = trajCanvas ? new GloveTrajectoryPainter(trajCanvas, mirrorCamera) : null;
    const gloveCtx = gloveCanvas ? gloveCanvas.getContext('2d') : null;
    const displays: Record<GloveSide, GloveDisplayState> = {
      left: createGloveDisplayState('left'),
      right: createGloveDisplayState('right'),
    };
    const samples: Record<GloveSide, SampleView> = {
      left: { valid: false, x: 0, y: 0 },
      right: { valid: false, x: 0, y: 0 },
    };
    const trajData: Record<
      GloveSide,
      { wrist: { x: number; y: number } | null; glove: { x: number; y: number } | null }
    > = {
      left: { wrist: null, glove: null },
      right: { wrist: null, glove: null },
    };
    let raf = 0;
    let lastAt = 0;
    let lastPush = 0;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = lastAt > 0 ? Math.min(Math.max(now - lastAt, 0), 100) : 16;
      lastAt = now;
      // 用 performance.now() 与 VisionLoop 的帧到达时刻同一时钟测量延迟（rAF 参数早于回调内的墙钟）
      const wallNow = performance.now();
      for (const side of GLOVE_SIDES) {
        const sample = runtime.sample(side, wallNow);
        samples[side].valid = sample.valid;
        samples[side].x = sample.x;
        samples[side].y = sample.y;
        stepGloveDisplay(displays[side], side, sample, dt);
      }
      runtime.noteRendered(wallNow);

      const tracker = trackerRef.current;
      const video = videoRef.current;
      if (painter) {
        for (const side of GLOVE_SIDES) {
          const reading = tracker?.getReading(side);
          trajData[side].wrist =
            reading && reading.tracking ? { x: reading.wristX, y: reading.wristY } : null;
          trajData[side].glove =
            tracker && samples[side].valid
              ? tracker.glovePointToView(side, samples[side].x, samples[side].y)
              : null;
        }
        painter.update(wallNow, trajData, video?.videoWidth ?? 0, video?.videoHeight ?? 0);
      }
      if (gloveCtx && gloveCanvas) drawGlovePreview(gloveCtx, gloveCanvas, displays);

      if (wallNow - lastPush >= PUSH_INTERVAL_MS) {
        lastPush = wallNow;
        setRuntimeDebug(runtime.getDebugSnapshot(wallNow));
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      // 清理与循环 effect 清理之间可能再跑一帧（此时 runtime 已被重置），不要把残留快照留在面板上
      setRuntimeDebug(null);
    };
  }, [cameraRunning, mirrorCamera, runtime]);

  // ---------- 操作 ----------
  const enableCamera = () => {
    void cameraSession.start();
  };
  const stopCamera = () => {
    cameraSession.stop();
  };
  const handleTogglePrediction = useCallback(() => {
    const next = !runtime.predictionEnabled;
    runtime.setPredictionEnabled(next);
    setPredictionEnabled(next);
    setRuntimeDebug(runtime.getDebugSnapshot(performance.now()));
  }, [runtime]);
  const handleResetMetrics = useCallback(() => {
    runtime.resetLatency();
    setRuntimeDebug(runtime.getDebugSnapshot(performance.now()));
  }, [runtime]);
  const handleRetryLoop = useCallback(() => {
    setLoopError(null);
    setLoopNonce((value) => value + 1);
  }, []);
  const handleReloadModel = useCallback(() => {
    loopRef.current?.stop();
    disposePoseEngine();
    loadModel();
  }, [loadModel]);
  const clearEvents = useCallback(() => setEvents([]), []);

  const supportError = support ? cameraSupportError(support) : null;
  const shownError = cam.error ?? supportError;
  const ready = cam.status === 'ready' && cam.stream !== null;
  const engineReady = engineState.status === 'ready';

  const left = runtimeDebug ? runtimeDebug.left : null;
  const right = runtimeDebug ? runtimeDebug.right : null;
  const latency = runtimeDebug?.latency;
  const frameLat = latency?.frame ?? EMPTY_LATENCY_SUMMARY;
  const strikeLat = latency?.strike ?? EMPTY_LATENCY_SUMMARY;
  const recognizeLat = latency?.recognize ?? EMPTY_LATENCY_SUMMARY;
  const attackLat = latency?.attack ?? EMPTY_LATENCY_SUMMARY;

  const p95Status: 'insufficient' | 'pass' | 'fail' =
    frameLat.count === 0 ? 'insufficient' : frameLat.p95 < SYNC_TARGET_P95_MS ? 'pass' : 'fail';
  const p95Text =
    p95Status === 'pass'
      ? `达标：P95 ${fmt(frameLat.p95)} ms < ${SYNC_TARGET_P95_MS} ms 目标（n=${frameLat.count}）`
      : p95Status === 'fail'
        ? `未达标：P95 ${fmt(frameLat.p95)} ms ≥ ${SYNC_TARGET_P95_MS} ms 目标（n=${frameLat.count}）`
        : '样本不足：开启摄像头并站到镜头前后，这里会显示真实测得的 P95';
  const predictedActive = Boolean(left?.predicted || right?.predicted);

  const perf = visionDebug?.perf ?? null;
  const currentAction = visionDebug?.currentAction ?? null;
  const lastConfidence = visionDebug ? visionDebug.lastConfidence : null;

  return (
    <ScreenShell
      testId="sync-page"
      topBar={
        <TopBar
          onBack={() => navigate('home')}
          eyebrow="SYNC LAB"
          title="拳套同步 · 延迟监测"
          right={
            <Badge tone="amber">
              <CameraIcon style={{ width: 15, height: 15 }} />
              A 跟手 / B 识别 解耦
            </Badge>
          }
        />
      }
    >
      <div className={styles.page}>
        <header className={styles.head}>
          <div>
            <span className="eyebrow">REALTIME GLOVE SYNC LAB</span>
            <h1 className={styles.title}>真实手腕 vs 虚拟拳套：延迟实测台</h1>
            <p className={styles.subtitle}>
              A 系统（拳套实时跟手）直接读取每帧手腕关键点驱动拳套；B
              系统（动作识别）独立判定拳法并输出事件。下方帧率、推理耗时、结果年龄与各通道延迟全部来自本机真实摄像头帧与
              performance.now 时钟，没有样本时显示 “—”，不做任何模拟、补零或伪造。
            </p>
          </div>
        </header>

        <div className={styles.toolbar}>
          <div className={styles.actions}>
            {!ready ? (
              <Button
                onClick={enableCamera}
                disabled={cam.status === 'starting'}
                icon={<CameraIcon />}
                data-testid="sync-enable-camera"
              >
                {cam.status === 'starting' ? '正在请求摄像头权限…' : '开启摄像头'}
              </Button>
            ) : (
              <Button variant="secondary" onClick={stopCamera} data-testid="sync-stop-camera">
                关闭摄像头
              </Button>
            )}
            <Button
              variant={predictionEnabled ? 'amber' : 'ghost'}
              onClick={handleTogglePrediction}
              data-testid="sync-prediction-toggle"
              data-enabled={predictionEnabled ? 'true' : 'false'}
            >
              预测补偿：{predictionEnabled ? '开' : '关'}
            </Button>
            <Button
              variant="ghost"
              onClick={handleResetMetrics}
              data-testid="sync-reset-metrics"
            >
              清空延迟统计
            </Button>
            {loopError ? (
              <Button variant="ghost" onClick={handleRetryLoop} data-testid="sync-retry-loop">
                重启识别循环
              </Button>
            ) : null}
          </div>
          <div className={styles.chips}>
            <span
              className={styles.chip}
              data-testid="sync-camera-status"
              data-status={cam.status}
            >
              <i aria-hidden="true" />
              摄像头：{cam.status === 'ready' ? '就绪' : cam.status === 'starting' ? '请求中…' : cam.status === 'error' ? '不可用' : '未开启'}
            </span>
            <span
              className={cn(styles.chip, engineReady && styles.chipReady)}
              data-testid="sync-engine-info"
              data-status={engineState.status}
              data-kind={engineState.kind ?? 'none'}
              data-delegate={engineState.delegate ?? 'none'}
              data-load-ms={engineState.loadMs.toFixed(0)}
            >
              <i aria-hidden="true" />
              {engineReady
                ? `推理引擎：${engineState.kind === 'worker' ? 'Web Worker' : '主线程'} · ${engineState.delegate ?? 'CPU'} · 加载 ${Math.round(engineState.loadMs)} ms`
                : engineState.status === 'error'
                  ? '推理引擎加载失败'
                  : engineState.status === 'loading'
                    ? '推理引擎加载中…'
                    : '推理引擎待命'}
            </span>
          </div>
        </div>

        {engineState.status === 'error' ? (
          <div className={styles.alert} role="alert" data-testid="sync-engine-error">
            <span>动作推理引擎加载失败：{engineState.error ?? '未知错误'}</span>
            <Button variant="ghost" size="sm" onClick={handleReloadModel}>
              重试加载
            </Button>
          </div>
        ) : null}

        {shownError && !ready ? (
          <CameraErrorNotice
            error={shownError}
            onRetry={supportError ? undefined : () => void cameraSession.start(cam.deviceId ?? undefined)}
            retryTestId="sync-camera-retry"
          />
        ) : null}

        <div className={styles.grid}>
          <section className={styles.stageCol} aria-label="摄像头与拳套可视化">
            <div className={styles.previewWrap}>
              <CameraPreview
                stream={cam.stream}
                mirrored={mirrorCamera}
                status={cam.status}
                videoRef={videoRef}
                videoTestId="sync-video"
                placeholder="点击上方「开启摄像头」，在真实镜头上观察手腕与拳套轨迹"
                overlay={
                  <>
                    {ready ? (
                      <>
                        <canvas
                          ref={skeletonCanvasRef}
                          className={styles.skeletonCanvas}
                          data-testid="sync-skeleton"
                          aria-hidden="true"
                        />
                        <canvas
                          ref={trajCanvasRef}
                          className={styles.trajCanvas}
                          data-testid="sync-trajectory"
                          aria-hidden="true"
                        />
                      </>
                    ) : null}
                    <span className={styles.previewTag} data-testid="sync-loop-state" data-running={loopRunning ? 'true' : 'false'}>
                      {cameraRunning ? '实时推理中' : ready ? '预览（未推理）' : '未开启'}
                    </span>
                  </>
                }
              />
              <div className={styles.legendRow}>
                <span className={styles.legendItem}>
                  <i className={styles.legendWrist} aria-hidden="true" />
                  真实手腕（滤波后，细轨迹）
                </span>
                <span className={styles.legendItem}>
                  <i className={styles.legendGlove} aria-hidden="true" />
                  虚拟拳套（含短时外推，粗轨迹）
                </span>
                <span className={styles.legendItem}>
                  <i className={styles.legendLink} aria-hidden="true" />
                  连线 = 当前滞后 / 超前
                </span>
              </div>
            </div>

            <div className={styles.card}>
              <div className={styles.blockHead}>
                <div>
                  <span className="eyebrow">FIRST-PERSON GLOVES</span>
                  <h2 className={styles.blockTitle}>第一人称拳套预览（A 系统输出）</h2>
                </div>
                <span className={styles.blockNote}>
                  渲染循环 {fmt(runtimeDebug?.renderFps ?? 0)} fps · 预测{' '}
                  {runtimeDebug?.predictionEnabled === false ? '已关闭' : predictedActive ? '外推中' : '待命'}
                </span>
              </div>
              <canvas
                ref={gloveCanvasRef}
                className={styles.gloveCanvas}
                data-testid="sync-glove-canvas"
                aria-label="第一人称拳套预览"
              />
            </div>
          </section>

          <section className={styles.panelCol} aria-label="延迟监测数据">
            <div className={styles.card}>
              <div className={styles.blockHead}>
                <div>
                  <span className="eyebrow">PERFORMANCE</span>
                  <h2 className={styles.blockTitle}>性能与丢帧</h2>
                </div>
              </div>
              <div className={styles.tiles}>
                <div className={styles.tile} data-testid="sync-camera-fps" data-value={perf ? perf.cameraFps.toFixed(2) : ''}>
                  <span className={styles.tileLabel}>摄像头实际帧率</span>
                  <span className={styles.tileValue}>
                    {perf ? fmt(perf.cameraFps, 1) : '—'}
                    <small>fps</small>
                  </span>
                </div>
                <div className={styles.tile} data-testid="sync-render-fps" data-value={runtimeDebug ? runtimeDebug.renderFps.toFixed(2) : ''}>
                  <span className={styles.tileLabel}>拳套渲染帧率</span>
                  <span className={styles.tileValue}>
                    {runtimeDebug ? fmt(runtimeDebug.renderFps, 1) : '—'}
                    <small>fps</small>
                  </span>
                </div>
                <div className={styles.tile} data-testid="sync-inference-ms" data-value={perf ? perf.inferenceMs.toFixed(2) : ''} data-max={perf ? perf.inferenceMaxMs.toFixed(2) : ''}>
                  <span className={styles.tileLabel}>MediaPipe 推理耗时</span>
                  <span className={styles.tileValue}>
                    {perf ? fmt(perf.inferenceMs, 1) : '—'}
                    <small>ms · 峰值 {perf ? fmt(perf.inferenceMaxMs, 1) : '—'}</small>
                  </span>
                </div>
                <div className={styles.tile} data-testid="sync-result-age" data-value={runtimeDebug ? runtimeDebug.resultAgeMs.toFixed(1) : ''}>
                  <span className={styles.tileLabel}>最新识别结果年龄</span>
                  <span className={styles.tileValue}>
                    {runtimeDebug && runtimeDebug.resultAgeMs >= 0 ? fmt(runtimeDebug.resultAgeMs, 1) : '—'}
                    <small>ms</small>
                  </span>
                </div>
                <div className={styles.tile} data-testid="sync-detection-fps" data-value={perf ? perf.detectionFps.toFixed(2) : ''}>
                  <span className={styles.tileLabel}>推理频率</span>
                  <span className={styles.tileValue}>
                    {perf ? fmt(perf.detectionFps, 1) : '—'}
                    <small>fps</small>
                  </span>
                </div>
                <div
                  className={cn(styles.tile, perf && perf.droppedFrames > 0 && styles.tileWarn)}
                  data-testid="sync-dropped-frames"
                  data-value={perf ? String(perf.droppedFrames) : ''}
                  data-dropped={perf && perf.droppedFrames > 0 ? 'true' : 'false'}
                >
                  <span className={styles.tileLabel}>识别丢帧（新帧 − 推理次数）</span>
                  <span className={styles.tileValue}>
                    {perf ? String(perf.droppedFrames) : '—'}
                    <small>帧（最新帧优先，不积压旧帧）</small>
                  </span>
                </div>
              </div>
            </div>

            <div className={styles.card}>
              <div className={styles.blockHead}>
                <div>
                  <span className="eyebrow">TRACKING STATE</span>
                  <h2 className={styles.blockTitle}>手腕 / 拳套 / 预测</h2>
                </div>
              </div>
              <div className={styles.handGrid}>
                <div
                  className={styles.handCard}
                  data-testid="sync-left-wrist"
                  data-tracking={left?.tracking ? 'true' : 'false'}
                  data-valid={left?.valid ? 'true' : 'false'}
                  data-x={left ? left.wristX.toFixed(4) : ''}
                  data-y={left ? left.wristY.toFixed(4) : ''}
                >
                  <span className={styles.handName}>左手腕实时坐标（镜像画面）</span>
                  <span className={styles.handValue}>
                    {left?.tracking ? `x ${left.wristX.toFixed(3)} · y ${left.wristY.toFixed(3)}` : '未追踪'}
                  </span>
                  <span className={styles.handMeta}>
                    速度 {left ? left.speed.toFixed(2) : '—'} /s · 肘角 {left ? left.elbowAngle.toFixed(0) : '—'}° · 置信 {left ? left.confidence.toFixed(2) : '—'}
                  </span>
                </div>
                <div
                  className={styles.handCard}
                  data-testid="sync-right-wrist"
                  data-tracking={right?.tracking ? 'true' : 'false'}
                  data-valid={right?.valid ? 'true' : 'false'}
                  data-x={right ? right.wristX.toFixed(4) : ''}
                  data-y={right ? right.wristY.toFixed(4) : ''}
                >
                  <span className={styles.handName}>右手腕实时坐标（镜像画面）</span>
                  <span className={styles.handValue}>
                    {right?.tracking ? `x ${right.wristX.toFixed(3)} · y ${right.wristY.toFixed(3)}` : '未追踪'}
                  </span>
                  <span className={styles.handMeta}>
                    速度 {right ? right.speed.toFixed(2) : '—'} /s · 肘角 {right ? right.elbowAngle.toFixed(0) : '—'}° · 置信 {right ? right.confidence.toFixed(2) : '—'}
                  </span>
                </div>
              </div>

              <div className={styles.posTable}>
                {GLOVE_SIDES.map((side) => {
                  const hand = runtimeDebug ? runtimeDebug[side] : null;
                  return (
                    <div key={side} className={styles.posRow}>
                      <span className={styles.posName}>{side === 'left' ? '左手套' : '右手套'}</span>
                      <span
                        className={styles.posChip}
                        data-testid={`sync-${side}-target`}
                        data-x={hand ? hand.targetX.toFixed(4) : ''}
                        data-y={hand ? hand.targetY.toFixed(4) : ''}
                        data-depth={hand ? hand.targetDepth.toFixed(4) : ''}
                      >
                        目标 <b>{hand ? `${hand.targetX.toFixed(3)}, ${hand.targetY.toFixed(3)}` : '—'}</b>
                      </span>
                      <span
                        className={styles.posChip}
                        data-testid={`sync-${side}-actual`}
                        data-x={hand ? hand.actualX.toFixed(4) : ''}
                        data-y={hand ? hand.actualY.toFixed(4) : ''}
                        data-depth={hand ? hand.actualDepth.toFixed(4) : ''}
                        data-predicted={hand?.predicted ? 'true' : 'false'}
                      >
                        实际 <b>{hand ? `${hand.actualX.toFixed(3)}, ${hand.actualY.toFixed(3)}` : '—'}</b>
                      </span>
                      <span className={styles.posChip}>
                        旋转 <b>{hand ? `${hand.rotation.toFixed(2)}` : '—'}</b>
                      </span>
                      <span className={styles.posChip}>
                        深度 <b>{hand ? hand.actualDepth.toFixed(2) : '—'}</b>
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className={styles.stateRow}>
                <span
                  className={cn(styles.stateChip, predictedActive && styles.stateHot)}
                  data-testid="sync-prediction"
                  data-enabled={runtimeDebug ? (runtimeDebug.predictionEnabled ? 'true' : 'false') : predictionEnabled ? 'true' : 'false'}
                  data-active={predictedActive ? 'true' : 'false'}
                >
                  预测补偿：{runtimeDebug?.predictionEnabled === false ? '关闭' : '开启'}
                  {predictedActive
                    ? ` · 外推中（左 ${left?.predicted ? `${left.predictionMs.toFixed(0)}ms / ${left.predictionDistance.toFixed(3)}` : '—'}，右 ${right?.predicted ? `${right.predictionMs.toFixed(0)}ms / ${right.predictionDistance.toFixed(3)}` : '—'}）`
                    : ' · 当前未外推'}
                </span>
              </div>

              <div className={styles.actionRow}>
                <span
                  className={styles.actionChip}
                  data-testid="sync-current-action"
                  data-action={currentAction ?? 'none'}
                >
                  当前动作分类{' '}
                  <b>{currentAction ? `${ACTION_LABELS[currentAction].zh} · ${currentAction}` : '无'}</b>
                </span>
                <span
                  className={styles.actionChip}
                  data-testid="sync-confidence"
                  data-value={lastConfidence !== null ? lastConfidence.toFixed(3) : ''}
                >
                  动作置信度 <b>{lastConfidence !== null ? `${Math.round(lastConfidence * 100)}%` : '—'}</b>
                </span>
                <span
                  className={styles.actionChip}
                  data-testid="sync-guard-level"
                  data-value={visionDebug?.guardLevel ?? 'none'}
                >
                  格挡等级 <b>{visionDebug?.guardLevel ?? 'none'}</b>
                </span>
                <span
                  className={styles.actionChip}
                  data-testid="sync-last-event"
                  data-id={lastEvent?.id ?? ''}
                  data-type={lastEvent?.type ?? 'none'}
                  data-confidence={lastEvent ? lastEvent.confidence.toFixed(3) : ''}
                >
                  最近事件 <b>{lastEvent ? `${ACTION_LABELS[lastEvent.type].zh} · #${lastEvent.id}` : '—'}</b>
                </span>
              </div>
            </div>

            <div className={styles.card}>
              <div className={styles.blockHead}>
                <div>
                  <span className="eyebrow">LATENCY · REAL MEASURED</span>
                  <h2 className={styles.blockTitle}>动作延迟监测（毫秒）</h2>
                </div>
                <span
                  className={cn(
                    styles.verdict,
                    p95Status === 'pass' && styles.verdictPass,
                    p95Status === 'fail' && styles.verdictFail,
                    p95Status === 'insufficient' && styles.verdictIdle,
                  )}
                  data-testid="sync-p95-status"
                  data-status={p95Status}
                  data-within-target={p95Status === 'pass' ? 'true' : p95Status === 'fail' ? 'false' : ''}
                  data-p95={frameLat.count > 0 ? frameLat.p95.toFixed(2) : ''}
                  data-count={frameLat.count}
                >
                  {p95Text}
                </span>
              </div>
              <div className={styles.latencyList}>
                <LatencyRow
                  testId="sync-latency-frame"
                  label="主通道 · 视频帧 → 拳套渲染"
                  desc="新视频帧到达（requestVideoFrameCallback）→ 该帧姿态驱动拳套完成渲染"
                  summary={frameLat}
                />
                <LatencyRow
                  testId="sync-latency-strike"
                  label="动作起始帧 → 拳套渲染"
                  desc="手腕开始运动的起始帧到达 → 该帧驱动拳套渲染"
                  summary={strikeLat}
                />
                <LatencyRow
                  testId="sync-latency-recognize"
                  label="动作起始帧 → 拳法识别事件"
                  desc="手腕开始运动 → ActionRecognizer 输出 PUNCH / HOOK 事件（B 系统，仅用于战斗判定）"
                  summary={recognizeLat}
                />
                <LatencyRow
                  testId="sync-latency-attack"
                  label="动作起始帧 → 攻击启动（对局）"
                  desc="手腕开始运动 → 战斗引擎发出玩家 punchStart（仅 CAMERA 对局中测量）"
                  summary={attackLat}
                />
              </div>
              <p className={styles.latencyNote}>
                说明：拳套跟手（A 系统）不等识别事件，主通道延迟与 B
                系统的识别确认延迟是两条独立链路。对局中额外记录的「攻击启动延迟」在本页不会产生样本（需要进入 CAMERA
                对战并在对战页的运行时中读取）。
              </p>
            </div>
          </section>
        </div>

        <VisionEventLog entries={events} onClear={clearEvents} />
      </div>
    </ScreenShell>
  );
}
