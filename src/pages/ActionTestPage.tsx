import { useCallback, useEffect, useRef, useState } from 'react';
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import { detectCameraSupport, type CameraCapabilities } from '../app/capabilities';
import { cameraSupportError, type CameraErrorInfo } from '../app/cameraErrors';
import { cameraSession } from '../app/cameraSession';
import { useCameraState } from '../app/useCameraSession';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { CameraErrorNotice } from '../components/CameraErrorNotice';
import { CameraPreview } from '../components/CameraPreview';
import { ScreenShell } from '../components/ScreenShell';
import { TopBar } from '../components/TopBar';
import { RecognitionToast } from '../components/vision/RecognitionToast';
import { VisionDebugPanel } from '../components/vision/VisionDebugPanel';
import { VisionEventLog, type EventLogEntry } from '../components/vision/VisionEventLog';
import { ThresholdPanel } from '../components/vision/ThresholdPanel';
import {
  CameraIcon,
  GloveIcon,
  MoveIcon,
  RestartIcon,
  ShieldIcon,
  SparkIcon,
} from '../components/icons';
import { cn } from '../shared/cn';
import { useAppStore } from '../store/appStore';
import { ActionRecognizer } from '../vision/ActionRecognizer';
import { loadCalibrationProfile } from '../vision/calibration';
import {
  configFromPreset,
  type ActionRecognizerConfig,
  type RecognizerPresetId,
} from '../vision/config';
import { deriveVisionGuidance } from '../vision/guidance';
import { copyPerfSnapshot, type PerfSnapshot } from '../vision/perf';
import { disposePoseLandmarker, loadPoseLandmarker } from '../vision/poseLandmarker';
import { SkeletonOverlay } from '../vision/skeletonOverlay';
import { deriveRecognitionStatus } from '../vision/status';
import {
  cloneVisionDebug,
  RECOGNITION_STATUS_LABELS,
  type ActionEvent,
  type ActionEventType,
  type ModelStatus,
  type PoseDelegate,
} from '../vision/types';
import { VisionLoop, type VisionDebugSnapshot } from '../vision/visionLoop';
import styles from './ActionTestPage.module.css';

const MAX_EVENT_ROWS = 30;

const EMPTY_PERF: PerfSnapshot = {
  loopFps: 0,
  detectionFps: 0,
  inferenceMs: 0,
  inferenceMaxMs: 0,
  processMs: 0,
};

interface LandmarkerState {
  status: ModelStatus;
  landmarker: PoseLandmarker | null;
  delegate: PoseDelegate | null;
  loadMs: number;
  error: string | null;
}

const GUIDE: Array<{
  type: ActionEventType;
  zh: string;
  how: string;
  icon: 'glove' | 'shield' | 'move';
}> = [
  {
    type: 'PUNCH_LEFT',
    zh: '左直拳',
    how: '站到镜头前 1.5–2 米、上半身完整入镜；双拳护在胸前、屈肘预备 → 左拳朝镜头方向快速直线打出并明显收拳。只有“屈肘→伸展”的快速变化才会判定；朝镜头出拳时深度估计偏低，伸展比略低但有肘部前顶或左肩内转同样判为直拳。',
    icon: 'glove',
  },
  {
    type: 'PUNCH_RIGHT',
    zh: '右直拳',
    how: '与左拳对称：右拳从胸前预备位朝镜头方向快速前伸并收拳；左右手独立冷却、独立计数。若始终未触发：看调试面板的前向速度 / 前伸距离 / 肘部前摆 / 肩部转动，或在设置里把识别灵敏度调为「灵敏」。',
    icon: 'glove',
  },
  {
    type: 'HOOK_LEFT',
    zh: '左勾拳',
    how: '左拳抬到下巴高度、屈肘约 90° 停在身体左侧 → 以肘为轴沿水平弧线快速向右摆过中线，同时肘部前顶或左肩内转 → 收回左侧。无需伸直手臂。',
    icon: 'glove',
  },
  {
    type: 'HOOK_RIGHT',
    zh: '右勾拳',
    how: '与左勾拳对称：右拳屈肘停在身体右侧 → 沿水平弧线快速向左摆过中线，右肩内转或右肘前顶驱动 → 收回右侧。',
    icon: 'glove',
  },
  {
    type: 'GUARD',
    zh: '双手格挡',
    how: '双拳抬到脸颊 / 胸前两侧并保持约 0.2 秒。只抬一只手是半格挡，不触发 GUARD 事件。',
    icon: 'shield',
  },
  {
    type: 'DODGE_LEFT',
    zh: '左侧闪避',
    how: '保持格挡，上半身快速向画面左侧（你的左侧）横移约半个肩宽，再回到中线。',
    icon: 'move',
  },
  {
    type: 'DODGE_RIGHT',
    zh: '右侧闪避',
    how: '保持格挡，上半身快速向画面右侧（你的右侧）横移再回中；不回到中线附近不会重复触发。',
    icon: 'move',
  },
];

function guideIcon(kind: 'glove' | 'shield' | 'move') {
  if (kind === 'glove') return <GloveIcon />;
  if (kind === 'shield') return <ShieldIcon />;
  return <MoveIcon />;
}

export function ActionTestPage() {
  const navigate = useAppStore((state) => state.navigate);
  const mirrorCamera = useAppStore((state) => state.settings.mirrorCamera);
  const cam = useCameraState();

  const [initialSensitivity] = useState<RecognizerPresetId>(
    () => useAppStore.getState().settings.recognitionSensitivity,
  );
  const [recognizer] = useState(() => {
    const created = new ActionRecognizer(
      configFromPreset(useAppStore.getState().settings.recognitionSensitivity),
    );
    const calibration = loadCalibrationProfile();
    if (calibration) created.applyCalibration(calibration);
    return created;
  });
  const [config, setConfig] = useState<ActionRecognizerConfig>(() =>
    configFromPreset(initialSensitivity),
  );
  const [preset, setPreset] = useState<RecognizerPresetId | 'custom'>(initialSensitivity);

  const [landmarkerState, setLandmarkerState] = useState<LandmarkerState>({
    status: 'idle',
    landmarker: null,
    delegate: null,
    loadMs: 0,
    error: null,
  });
  const loadTokenRef = useRef(0);

  const [debug, setDebug] = useState<VisionDebugSnapshot>(() => ({
    ...cloneVisionDebug(recognizer.getDebugState()),
    perf: copyPerfSnapshot(EMPTY_PERF),
  }));
  const [events, setEvents] = useState<EventLogEntry[]>([]);
  const nextEventIdRef = useRef(1);
  const [toast, setToast] = useState<ActionEvent | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const clearToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);
  useEffect(() => clearToast, [clearToast]);
  const [loopRunning, setLoopRunning] = useState(false);
  const [loopError, setLoopError] = useState<string | null>(null);
  const [loopNonce, setLoopNonce] = useState(0);

  const [support, setSupport] = useState<CameraCapabilities | null>(null);
  useEffect(() => {
    setSupport(detectCameraSupport());
  }, []);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<SkeletonOverlay | null>(null);
  const loopRef = useRef<VisionLoop | null>(null);
  const mirrorRef = useRef(mirrorCamera);
  mirrorRef.current = mirrorCamera;

  // ---------- 本地模型加载（PoseLandmarker：WASM + 模型均来自站点静态目录） ----------
  const loadModel = useCallback(() => {
    const token = ++loadTokenRef.current;
    setLandmarkerState((prev) => ({ ...prev, status: 'loading', error: null }));
    loadPoseLandmarker()
      .then((loaded) => {
        if (token !== loadTokenRef.current) return;
        setLandmarkerState({
          status: 'ready',
          landmarker: loaded.landmarker,
          delegate: loaded.delegate,
          loadMs: loaded.loadMs,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (token !== loadTokenRef.current) return;
        setLandmarkerState({
          status: 'error',
          landmarker: null,
          delegate: null,
          loadMs: 0,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }, []);

  useEffect(() => {
    loadModel();
    return () => {
      // 卸载后忽略仍在进行的加载回调；已加载的模型实例保留在模块缓存中供下次进入复用
      loadTokenRef.current += 1;
    };
  }, [loadModel]);

  const reloadModel = useCallback(() => {
    loopRef.current?.stop();
    disposePoseLandmarker();
    loadModel();
  }, [loadModel]);

  // ---------- 识别事件与调试快照回调（供 VisionLoop 调用） ----------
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
    if (incoming.length > 0) {
      setToast(incoming[incoming.length - 1]!);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, 1600);
    }
  }, []);

  const handleDebug = useCallback((snapshot: VisionDebugSnapshot) => {
    setDebug(snapshot);
  }, []);

  const handleLoopError = useCallback((error: Error) => {
    setLoopRunning(false);
    setLoopError(error.message || '未知错误');
  }, []);

  // ---------- 识别循环：仅当摄像头就绪 + 视频元素挂载 + 模型就绪时运行 ----------
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const landmarker = landmarkerState.landmarker;
    if (cam.status !== 'ready' || !cam.stream || !video || !canvas || !landmarker) {
      return;
    }
    const overlay = new SkeletonOverlay(canvas, mirrorRef.current);
    overlayRef.current = overlay;
    const loop = new VisionLoop({
      video,
      landmarker,
      recognizer,
      overlay,
      callbacks: {
        onEvents: handleEvents,
        onDebug: handleDebug,
        onError: handleLoopError,
      },
    });
    loopRef.current = loop;
    setLoopError(null);
    loop.start();
    setLoopRunning(true);
    return () => {
      loop.stop();
      if (loopRef.current === loop) loopRef.current = null;
      if (overlayRef.current === overlay) overlayRef.current = null;
      setLoopRunning(false);
    };
  }, [
    cam.status,
    cam.stream,
    landmarkerState.status,
    landmarkerState.landmarker,
    recognizer,
    loopNonce,
    handleEvents,
    handleDebug,
    handleLoopError,
  ]);

  // 摄像头关闭 / 出错时：停止追踪状态，但保留累计触发次数
  useEffect(() => {
    if (cam.status === 'ready') return;
    recognizer.reset(true);
    clearToast();
    setDebug({
      ...cloneVisionDebug(recognizer.getDebugState()),
      perf: copyPerfSnapshot(EMPTY_PERF),
    });
  }, [cam.status, recognizer, clearToast]);

  useEffect(() => {
    overlayRef.current?.setMirror(mirrorCamera);
  }, [mirrorCamera]);

  // ---------- 摄像头操作 ----------
  const enableCamera = () => {
    void cameraSession.start();
  };
  const stopCamera = () => {
    cameraSession.stop();
  };
  const retryCamera = () => {
    void cameraSession.start(cam.deviceId ?? undefined);
  };
  const reconnectCamera = () => {
    void cameraSession.start(cam.deviceId ?? undefined);
  };
  const handleDeviceChange = (deviceId: string) => {
    void cameraSession.switchDevice(deviceId);
  };

  // ---------- 计数、事件日志与阈值 ----------
  const resetCounts = () => {
    recognizer.resetCounts();
    setDebug((prev) => ({
      ...cloneVisionDebug(recognizer.getDebugState()),
      perf: prev.perf,
    }));
  };

  const clearEvents = () => {
    setEvents([]);
  };

  const applyPreset = (id: RecognizerPresetId) => {
    const next = configFromPreset(id);
    recognizer.updateConfig(next);
    setConfig(next);
    setPreset(id);
  };

  const changeThreshold = (key: keyof ActionRecognizerConfig, value: number) => {
    if (config[key] === value) return;
    const next = { ...config, [key]: value };
    recognizer.updateConfig(next);
    setConfig(next);
    setPreset('custom');
  };

  const restartLoop = () => {
    setLoopError(null);
    setLoopNonce((value) => value + 1);
  };

  // ---------- 派生展示状态 ----------
  const supportError = support ? cameraSupportError(support) : null;
  const shownError: CameraErrorInfo | null = cam.error ?? supportError;
  const cameraReady = cam.status === 'ready' && cam.stream !== null;
  const starting = cam.status === 'starting';
  const cameraStatusAttr: 'idle' | 'starting' | 'ready' | 'error' = starting
    ? 'starting'
    : cameraReady
      ? 'ready'
      : shownError
        ? 'error'
        : 'idle';
  const cameraStatusText = starting
    ? '请求权限中…'
    : cameraReady
      ? '运行中'
      : shownError
        ? '不可用'
        : '未开启';

  const currentDeviceLabel = cam.devices.find((device) => device.deviceId === cam.deviceId)?.label;
  const cameraDetail = cameraReady
    ? `${currentDeviceLabel ?? (cam.deviceId ? '当前摄像头' : '默认摄像头')} · ${mirrorCamera ? '镜像画面' : '原始画面'}`
    : starting
      ? '等待用户授权摄像头权限'
      : shownError
        ? '请查看下方错误提示与排查建议'
        : '点击“开启摄像头”开始真实识别';

  const recognitionStatus = deriveRecognitionStatus({
    cameraStatus: cameraStatusAttr,
    modelStatus: landmarkerState.status,
    loopRunning,
    loopError: loopError !== null,
    hasProcessedFrame: debug.timestamp > 0,
    poseVisible: debug.poseVisible,
    bodyValid: debug.bodyValid,
  });

  const modelChipText =
    landmarkerState.status === 'ready'
      ? `模型就绪 · ${landmarkerState.delegate ?? 'CPU'}`
      : landmarkerState.status === 'loading'
        ? '模型加载中…'
        : landmarkerState.status === 'error'
          ? '模型加载失败'
          : '模型未加载';
  const modelChipAttr = landmarkerState.status;

  const guidance =
    cameraReady && loopRunning
      ? deriveVisionGuidance({
          status: recognitionStatus,
          leftValid: debug.left.valid,
          rightValid: debug.right.valid,
          bodyConfidence: debug.bodyConfidence,
        })
      : null;

  let stageHint: string | null = null;
  if (cameraReady) {
    if (loopError) {
      stageHint = `识别循环异常：${loopError}`;
    } else if (landmarkerState.status === 'loading') {
      stageHint = '正在加载本地 MediaPipe Pose 模型（WASM + pose_landmarker_lite）…';
    } else if (landmarkerState.status === 'error') {
      stageHint = '模型加载失败 · 请点击下方“重新加载模型”重试';
    } else if (loopRunning) {
      if (recognitionStatus === 'no-person') {
        stageHint = `${guidance?.title ?? '未检测到人体'} · ${guidance?.detail ?? '请站到镜头前，让头部、肩膀和双手完整入镜'}（不会用任何模拟数据代替）`;
      } else if (recognitionStatus === 'low-confidence') {
        stageHint = guidance
          ? `${guidance.title} · ${guidance.detail}`
          : '已检测到人体，但关键点置信度偏低 · 请改善正面光线或调整站位';
      } else if (recognitionStatus === 'ready') {
        stageHint = '识别循环已启动，等待首帧姿态结果…';
      } else if (guidance) {
        stageHint = `${guidance.title} · ${guidance.detail}`;
      }
    } else {
      stageHint = '识别循环正在准备…';
    }
  }

  const hasCurrentDeviceOption =
    cam.deviceId !== null && !cam.devices.some((device) => device.deviceId === cam.deviceId);

  return (
    <ScreenShell
      testId="action-test-page"
      topBar={
        <TopBar
          onBack={() => navigate('home')}
          backLabel="返回主页"
          eyebrow="VISION LAB"
          title="动作识别测试"
          right={
            <Badge tone="amber">
              <SparkIcon style={{ width: 14, height: 14 }} />
              MEDIAPIPE POSE · 本地推理
            </Badge>
          }
        />
      }
    >
      <div className={styles.page}>
        <header className={styles.head}>
          <span className="eyebrow">STANDALONE ACTION TEST · 真实摄像头驱动</span>
          <h1 className={styles.title}>站到镜头前，挥出你的第一拳</h1>
          <p className={styles.subtitle}>
            本页是独立的动作识别测试场：浏览器调用本机摄像头，MediaPipe Pose Landmarker 在本地 WASM
            中实时提取 33 个骨骼关键点，识别器综合手腕 / 手肘 / 肩膀位置与关节自由度（肩部转动、肘部前摆、腕部横摆弧线）、手腕速度、伸展幅度、动作前后变化与关键点置信度，输出
            <code> PUNCH_LEFT</code>、<code> PUNCH_RIGHT</code>、<code> HOOK_LEFT</code>、
            <code> HOOK_RIGHT</code>、<code> GUARD</code>、<code> DODGE_LEFT</code>、
            <code> DODGE_RIGHT</code>。没有检测到人体时不会生成任何模拟或随机动作。
          </p>
          <div className={styles.facts}>
            <Badge tone="outline">本地 WASM + 模型 · 不请求境外 CDN</Badge>
            <Badge tone="outline">镜像画面 + 骨骼叠加</Badge>
            <Badge tone="outline">requestAnimationFrame 识别循环</Badge>
            <Badge tone="outline">阈值 / 冷却 / 平滑实时可调</Badge>
          </div>
        </header>

        <section className={styles.guide} aria-label="动作测试指南" data-testid="vision-guide">
          {GUIDE.map((item, index) => (
            <article key={item.type} className={styles.guideCard}>
              <div className={styles.guideTop}>
                <span className={styles.guideNo}>{String(index + 1).padStart(2, '0')}</span>
                <span className={styles.guideIcon} aria-hidden="true">
                  {guideIcon(item.icon)}
                </span>
              </div>
              <h2 className={styles.guideTitle}>{item.zh}</h2>
              <span className={styles.guideEvent}>{item.type}</span>
              <p className={styles.guideHow}>{item.how}</p>
            </article>
          ))}
        </section>

        <div className={styles.grid}>
          <section className={styles.stage} aria-label="摄像头画面与识别叠加">
            <div className={styles.stageHead}>
              <div>
                <span className={styles.stageTitle}>实时画面 · 骨骼关键点</span>
                <span className={styles.stageSub}>距离摄像头约 1.5–2.5 米，上半身与双拳完整入镜</span>
              </div>
              <div className={styles.stageChips}>
                <span
                  className={cn(
                    styles.chip,
                    cameraStatusAttr === 'ready' && styles.chipGreen,
                    cameraStatusAttr === 'starting' && styles.chipAmber,
                    cameraStatusAttr === 'error' && styles.chipRed,
                  )}
                  data-testid="vision-status"
                  data-status={cameraStatusAttr}
                >
                  <i aria-hidden="true" />
                  摄像头 · {cameraStatusText}
                </span>
                <span
                  className={cn(
                    styles.chip,
                    modelChipAttr === 'ready' && styles.chipGreen,
                    modelChipAttr === 'loading' && styles.chipAmber,
                    modelChipAttr === 'error' && styles.chipRed,
                  )}
                  data-testid="vision-model-chip"
                  data-status={modelChipAttr}
                >
                  <i aria-hidden="true" />
                  {modelChipText}
                </span>
              </div>
            </div>

            <CameraPreview
              stream={cam.stream}
              mirrored={mirrorCamera}
              status={cam.status}
              videoRef={videoRef}
              videoTestId="vision-video"
              placeholder={
                supportError
                  ? '当前环境无法使用摄像头，请查看下方说明'
                  : '点击下方“开启摄像头”，授权后即可在画面中看到骨骼关键点与识别结果'
              }
              overlay={
                <>
                  <canvas
                    ref={canvasRef}
                    className={styles.skeletonCanvas}
                    data-testid="vision-skeleton-canvas"
                    aria-hidden="true"
                  />
                  {cameraReady ? (
                    <div className={styles.liveOverlay} aria-hidden="true">
                      <span className={cn(styles.liveBadge, loopRunning && styles.liveBadgeOn)}>
                        <i />
                        LIVE · 本地推理
                      </span>
                      <span className={styles.mirrorChip}>
                        {mirrorCamera ? '镜像画面' : '原始画面'} · {RECOGNITION_STATUS_LABELS[recognitionStatus]}
                      </span>
                    </div>
                  ) : null}
                  {cameraReady && toast ? (
                    <RecognitionToast
                      event={toast}
                      testId="vision-recognize-toast"
                      className={styles.recognizeToast}
                    />
                  ) : null}
                  {stageHint ? (
                    <div
                      className={styles.stageHint}
                      data-testid="vision-stage-hint"
                      data-status={recognitionStatus}
                    >
                      {stageHint}
                    </div>
                  ) : null}
                </>
              }
            />

            {cameraReady ? (
              <div className={styles.deviceRow}>
                <label className={styles.selectWrap}>
                  <span>摄像头设备</span>
                  <select
                    data-testid="vision-device-select"
                    value={cam.deviceId ?? ''}
                    disabled={starting}
                    onChange={(event) => handleDeviceChange(event.target.value)}
                  >
                    {cam.devices.length === 0 ? (
                      <option value={cam.deviceId ?? ''}>
                        {cam.deviceId ? '当前摄像头' : '默认摄像头'}
                      </option>
                    ) : null}
                    {hasCurrentDeviceOption ? (
                      <option value={cam.deviceId ?? ''}>当前摄像头</option>
                    ) : null}
                    {cam.devices.map((device, index) => (
                      <option key={device.deviceId || `device-${index}`} value={device.deviceId}>
                        {device.label}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void cameraSession.refreshDevices()}
                  disabled={starting}
                >
                  刷新设备
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<RestartIcon />}
                  onClick={reconnectCamera}
                  disabled={starting}
                  data-testid="vision-reconnect-camera"
                >
                  重新连接
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={stopCamera}
                  disabled={starting}
                  data-testid="vision-stop-camera"
                >
                  关闭摄像头
                </Button>
              </div>
            ) : null}

            {shownError ? (
              <CameraErrorNotice
                error={shownError}
                onRetry={supportError ? undefined : retryCamera}
                retryTestId="vision-retry-camera"
                retryLabel="重新尝试连接摄像头"
              />
            ) : null}

            {landmarkerState.status === 'error' ? (
              <div className={styles.alert} role="alert" data-testid="vision-model-error">
                <div>
                  <strong>姿态模型加载失败</strong>
                  <p>
                    未能从本地静态资源加载 MediaPipe Pose Landmarker（WASM / 模型）。请确认站点{' '}
                    <code>public/mediapipe</code> 目录完整，然后重试。
                    {landmarkerState.error ? (
                      <span className={styles.alertDetail}>错误信息：{landmarkerState.error}</span>
                    ) : null}
                  </p>
                </div>
                <div className={styles.alertActions}>
                  <Button
                    variant="amber"
                    size="sm"
                    icon={<RestartIcon />}
                    onClick={reloadModel}
                    data-testid="vision-reload-model"
                  >
                    重新加载模型
                  </Button>
                </div>
              </div>
            ) : null}

            {loopError ? (
              <div className={styles.alert} role="alert" data-testid="vision-loop-error">
                <div>
                  <strong>识别循环异常</strong>
                  <p>
                    姿态推理或识别循环运行失败：{loopError}。摄像头画面仍保持预览，可尝试重新开始识别。
                  </p>
                </div>
                <div className={styles.alertActions}>
                  <Button
                    variant="amber"
                    size="sm"
                    icon={<RestartIcon />}
                    onClick={restartLoop}
                    data-testid="vision-restart-loop"
                  >
                    重新开始识别
                  </Button>
                </div>
              </div>
            ) : null}

            {!cameraReady && !shownError ? (
              <div className={styles.primaryActions}>
                <Button
                  size="lg"
                  fullWidth
                  icon={<CameraIcon />}
                  onClick={enableCamera}
                  disabled={starting}
                  data-testid="vision-enable-camera"
                >
                  {starting ? '正在请求摄像头权限…' : '开启摄像头，开始真实识别'}
                </Button>
                <p className={styles.stageFootNote}>
                  浏览器会弹出摄像头权限请求；视频与关键点只在本机浏览器内处理，不上传、不录制。没有摄像头或拒绝权限时会显示原因与重试入口。
                </p>
              </div>
            ) : null}

            {cameraReady ? (
              <p className={styles.stageFootNote}>
                识别在独立循环中运行：仅在摄像头出现新帧时推理一次，识别器每帧零对象分配，不参与任何游戏渲染；可随时“关闭摄像头”释放设备，或“重新连接”重新申请视频流。
              </p>
            ) : null}
          </section>

          <VisionDebugPanel
            debug={debug}
            recognitionStatus={recognitionStatus}
            cameraStatus={cameraStatusAttr}
            cameraStatusText={cameraStatusText}
            cameraDetail={cameraDetail}
            modelStatus={landmarkerState.status}
            delegate={landmarkerState.delegate}
            loadMs={landmarkerState.loadMs}
            loopRunning={loopRunning}
            onResetCounts={resetCounts}
          />
        </div>

        <div className={styles.bottomGrid}>
          <ThresholdPanel
            config={config}
            preset={preset}
            onSelectPreset={applyPreset}
            onChange={changeThreshold}
            onReset={() => applyPreset('standard')}
          />
          <VisionEventLog entries={events} onClear={clearEvents} />
        </div>

        <footer className={styles.footNote}>
          <span>REAL BOXING · VISION LAB</span>
          <span>
            本页用于动作识别实测与调参，不产生成绩也不影响任何分榜；想用这套识别真实对战，请在“摄像头启动”页开启摄像头后选择 CAMERA 模式开战（成绩记入 CAMERA 分榜）。
          </span>
        </footer>
      </div>
    </ScreenShell>
  );
}
