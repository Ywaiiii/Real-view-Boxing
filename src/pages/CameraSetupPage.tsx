import { useCallback, useEffect, useRef, useState } from 'react';
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { CameraErrorNotice } from '../components/CameraErrorNotice';
import { CameraPreview } from '../components/CameraPreview';
import { InputBadge } from '../components/InputBadge';
import { ScreenShell } from '../components/ScreenShell';
import { TopBar } from '../components/TopBar';
import { ArrowRightIcon, CameraIcon, PlayIcon } from '../components/icons';
import { detectCameraSupport, type CameraCapabilities } from '../app/capabilities';
import { cameraSupportError, type CameraErrorInfo } from '../app/cameraErrors';
import { cameraSession } from '../app/cameraSession';
import { useCameraState } from '../app/useCameraSession';
import { DIFFICULTY_PROFILES } from '../game/core/rules';
import type { InputMode } from '../game/core/types';
import { getModeDefinition } from '../game/modes/definitions';
import { modeOpponentName } from '../game/modes/results';
import { cn } from '../shared/cn';
import { useAppStore } from '../store/appStore';
import { disposePoseLandmarker, loadPoseLandmarker } from '../vision/poseLandmarker';
import {
  clearCalibrationProfile,
  loadCalibrationProfile,
  saveCalibrationProfile,
  StanceCalibrator,
  type CalibrationProfile,
  type CalibrationStatus,
} from '../vision/calibration';
import { SkeletonOverlay } from '../vision/skeletonOverlay';
import type { ModelStatus, PoseDelegate } from '../vision/types';
import { VisionLoop } from '../vision/visionLoop';
import styles from './CameraSetupPage.module.css';

const CALIB_FIRST_FRAME_TIMEOUT_MS = 8000;

interface CalibUiState {
  phase: 'idle' | 'collecting' | 'done' | 'failed';
  progress: number;
  hint: string;
}

export function CameraSetupPage() {
  const navigate = useAppStore((state) => state.navigate);
  const gameMode = useAppStore((state) => state.gameMode);
  const difficulty = useAppStore((state) => state.difficulty);
  const mirrorCamera = useAppStore((state) => state.settings.mirrorCamera);
  const setFightInputMode = useAppStore((state) => state.setFightInputMode);
  const modeDef = getModeDefinition(gameMode);
  const cam = useCameraState();
  const [support, setSupport] = useState<CameraCapabilities | null>(null);

  // 进入本页即预热本地动作识别模型（纯本站静态资源），开战时可以立刻运行识别
  const [modelState, setModelState] = useState<{
    status: ModelStatus;
    delegate: PoseDelegate | null;
    landmarker: PoseLandmarker | null;
  }>({ status: 'loading', delegate: null, landmarker: null });
  const [modelAttempt, setModelAttempt] = useState(0);

  // 站姿校准：真实推理循环 + 校准器采样，结果持久化到本机浏览器
  const [savedProfile, setSavedProfile] = useState<CalibrationProfile | null>(() =>
    loadCalibrationProfile(),
  );
  const [calibActive, setCalibActive] = useState(false);
  const [calibUi, setCalibUi] = useState<CalibUiState>({ phase: 'idle', progress: 0, hint: '' });
  const calibratorRef = useRef<StanceCalibrator | null>(null);
  const calibVideoRef = useRef<HTMLVideoElement | null>(null);
  const calibCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    setSupport(detectCameraSupport());
  }, []);

  useEffect(() => {
    let cancelled = false;
    setModelState((prev) =>
      prev.status === 'ready' ? prev : { status: 'loading', delegate: null, landmarker: null },
    );
    loadPoseLandmarker()
      .then((loaded) => {
        if (cancelled) return;
        setModelState({ status: 'ready', delegate: loaded.delegate, landmarker: loaded.landmarker });
      })
      .catch(() => {
        if (cancelled) return;
        setModelState({ status: 'error', delegate: null, landmarker: null });
      });
    return () => {
      cancelled = true;
    };
  }, [modelAttempt]);

  const finishCalibration = useCallback((status: CalibrationStatus) => {
    calibratorRef.current = null;
    setCalibActive(false);
    if (status.phase === 'done' && status.profile) {
      saveCalibrationProfile(status.profile);
      setSavedProfile(status.profile);
      setCalibUi({
        phase: 'done',
        progress: 1,
        hint: `校准完成：稳定度 ${Math.round(status.profile.quality * 100)}% · 采集 ${status.profile.samples} 帧有效姿态`,
      });
    } else {
      setCalibUi({
        phase: 'failed',
        progress: 0,
        hint: status.hint || '校准失败，请保持站姿稳定后重试。',
      });
    }
  }, []);

  // 校准识别循环：仅在点击“开始校准”、摄像头与模型都就绪时运行
  useEffect(() => {
    if (!calibActive) return;
    const video = calibVideoRef.current;
    const canvas = calibCanvasRef.current;
    const landmarker = modelState.landmarker;
    if (cam.status !== 'ready' || !cam.stream || !video || !canvas || !landmarker) return;
    const calibrator = calibratorRef.current ?? new StanceCalibrator();
    calibratorRef.current = calibrator;
    const waitStart = performance.now();
    // 采集计时从第一帧真实推理完成时开始：冷启动首帧再慢也不会吞掉校准窗口
    let begun = false;
    const overlay = new SkeletonOverlay(canvas, mirrorCamera);
    const loop = new VisionLoop({
      video,
      landmarker,
      recognizer: null,
      overlay,
      callbacks: {
        onEvents: () => {},
        onDebug: () => {},
        onError: (error) => {
          calibratorRef.current = null;
          setCalibActive(false);
          setCalibUi({
            phase: 'failed',
            progress: 0,
            hint: `识别循环异常，校准已中止：${error.message || '未知错误'}`,
          });
        },
        onPose: (landmarks, worldLandmarks) => {
          const active = calibratorRef.current;
          if (!active) return;
          // 校准计时统一用 performance.now()：rAF 回调时间戳在后台/无头环境可能滞后数秒
          const now = performance.now();
          if (!begun) {
            begun = true;
            active.begin(now);
          }
          if (landmarks && worldLandmarks) {
            active.setAspect(video.videoWidth / video.videoHeight);
          }
          const status = active.addFrame(
            landmarks && worldLandmarks ? landmarks : null,
            landmarks && worldLandmarks ? worldLandmarks : null,
            now,
          );
          if (status.phase === 'done' || status.phase === 'failed') finishCalibration(status);
        },
      },
    });
    loop.start();
    const timer = window.setInterval(() => {
      const active = calibratorRef.current;
      if (!active) return;
      const now = performance.now();
      if (!begun) {
        // 兜底：迟迟拿不到任何识别帧（如画面被占用 / 标签页在后台）时如实失败，不让面板卡在"采集中"
        if (now - waitStart >= CALIB_FIRST_FRAME_TIMEOUT_MS) {
          window.clearInterval(timer);
          finishCalibration({
            phase: 'failed',
            progress: 0,
            hint: '长时间获取不到摄像头画面：请确认摄像头未被其他程序占用、标签页在前台后重试。',
            validFrames: 0,
            profile: null,
            failReason: null,
          });
        }
        return;
      }
      const status = active.tick(now);
      if (status.phase === 'done' || status.phase === 'failed') {
        finishCalibration(status);
        return;
      }
      setCalibUi({ phase: 'collecting', progress: status.progress, hint: status.hint });
    }, 100);
    return () => {
      window.clearInterval(timer);
      loop.stop();
    };
  }, [
    calibActive,
    cam.status,
    cam.stream,
    modelState.landmarker,
    mirrorCamera,
    finishCalibration,
  ]);

  // 校准过程中摄像头断开 / 切换设备：立即取消，绝不保留半截校准数据
  useEffect(() => {
    if (!calibActive) return;
    if (cam.status === 'ready' && cam.stream) return;
    calibratorRef.current = null;
    setCalibActive(false);
    setCalibUi({ phase: 'failed', progress: 0, hint: '摄像头已断开，校准已取消，请重新连接后重试。' });
  }, [calibActive, cam.status, cam.stream]);

  const profile = DIFFICULTY_PROFILES[difficulty];
  const ready = cam.status === 'ready' && cam.stream !== null;
  const starting = cam.status === 'starting';
  const supportError = support ? cameraSupportError(support) : null;
  const shownError: CameraErrorInfo | null = cam.error ?? supportError;
  const blocked = shownError !== null;

  const modelReady = modelState.status === 'ready';
  const modelStatusText = modelReady
    ? `动作模型就绪 · ${modelState.delegate ?? 'CPU'}`
    : modelState.status === 'error'
      ? '动作模型加载失败'
      : '动作模型加载中…';
  const modelStatusClass = modelReady
    ? styles.statusReady
    : modelState.status === 'error'
      ? styles.statusError
      : styles.statusStarting;
  const modelStatusAttr = modelReady
    ? 'ready'
    : modelState.status === 'error'
      ? 'error'
      : 'loading';

  const statusText = starting
    ? '请求权限中…'
    : ready
      ? '摄像头就绪'
      : cam.status === 'error' || supportError
        ? '不可用'
        : '未开启';
  const statusClass = starting
    ? styles.statusStarting
    : ready
      ? styles.statusReady
      : blocked
        ? styles.statusError
        : '';
  const statusAttr = starting ? 'starting' : ready ? 'ready' : blocked ? 'error' : 'idle';

  const enableCamera = () => {
    void cameraSession.start();
  };

  const retryCamera = () => {
    void cameraSession.start(cam.deviceId ?? undefined);
  };

  const startFight = (mode: InputMode) => {
    setFightInputMode(mode);
    navigate('fight');
  };

  const reloadModel = () => {
    disposePoseLandmarker();
    setModelState({ status: 'loading', delegate: null, landmarker: null });
    setModelAttempt((value) => value + 1);
  };

  const startCalibration = () => {
    if (!ready || !modelReady || calibActive) return;
    calibratorRef.current = new StanceCalibrator();
    setCalibUi({ phase: 'collecting', progress: 0, hint: '正在采集站姿… 请保持不动' });
    setCalibActive(true);
  };

  const cancelCalibration = () => {
    calibratorRef.current?.cancel();
    calibratorRef.current = null;
    setCalibActive(false);
    setCalibUi({ phase: 'idle', progress: 0, hint: '' });
  };

  const clearCalibration = () => {
    clearCalibrationProfile();
    setSavedProfile(null);
    setCalibUi({ phase: 'idle', progress: 0, hint: '' });
  };

  const openVisionLab = () => {
    navigate('vision');
  };

  const handleDeviceChange = (deviceId: string) => {
    void cameraSession.switchDevice(deviceId);
  };

  const hasCurrentDeviceOption =
    cam.deviceId !== null && !cam.devices.some((device) => device.deviceId === cam.deviceId);

  return (
    <ScreenShell
      testId="camera-setup-page"
      topBar={
        <TopBar
          onBack={() => navigate('modes')}
          eyebrow="CAMERA CHECK"
          title="摄像头启动"
          right={
            <Badge tone="amber">
              <CameraIcon className={styles.stageTitle} style={{ width: 15, height: 15 }} />
              CAMERA PREVIEW
            </Badge>
          }
        />
      }
    >
      <div className={styles.page}>
        <header className={styles.head}>
          <span className="eyebrow">STEP 02 · CAMERA CHECK</span>
          <h1 className={styles.title}>开启摄像头，检查拳台机位</h1>
          <p className={styles.subtitle}>
            本页会真实调用浏览器摄像头权限并显示实时预览，画面只在本机浏览器中处理，不上传也不录制。摄像头与动作模型都就绪后，点击
            <strong> CAMERA </strong>
            开战：挥拳、举拳格挡、上身闪避都会被本地 MediaPipe Pose Landmarker
            实时识别并驱动角色，成绩写入 <strong>CAMERA</strong> 分榜；也可随时改用键盘备用模式（
            <strong>KEYBOARD ASSIST</strong> 分榜，两者分开存储、分别排名）。
          </p>
        </header>

        <div className={styles.grid}>
          <section className={styles.stage} aria-label="摄像头预览与控制">
            <div className={styles.stageHead}>
              <span className={styles.stageTitle}>实时预览</span>
              <span className={styles.stageStatus}>
                <span
                  className={cn(styles.status, styles.modelChip, modelStatusClass)}
                  data-testid="camera-model-status"
                  data-status={modelStatusAttr}
                >
                  <i aria-hidden="true" />
                  {modelStatusText}
                </span>
                <span
                  className={cn(styles.status, statusClass)}
                  data-testid="camera-status"
                  data-status={statusAttr}
                >
                  <i aria-hidden="true" />
                  {statusText}
                </span>
              </span>
            </div>

            <CameraPreview
              stream={cam.stream}
              mirrored={mirrorCamera}
              status={cam.status}
              videoRef={calibVideoRef}
              videoTestId="camera-video"
              placeholder={
                supportError ? '当前环境无法使用摄像头' : '点击下方按钮开启摄像头，检查画面与机位'
              }
              overlay={
                <>
                  {ready ? (
                    <div className={styles.liveOverlay}>
                      <Badge tone="dark">LIVE · 仅预览</Badge>
                      <span className={styles.mirrorNote}>
                        {mirrorCamera ? '镜像画面' : '原始画面'}
                      </span>
                    </div>
                  ) : null}
                  {ready && calibActive ? (
                    <>
                      <canvas
                        ref={calibCanvasRef}
                        className={styles.calibSkeleton}
                        data-testid="calibration-skeleton"
                        aria-hidden="true"
                      />
                      <div className={styles.calibOverlay} aria-hidden="true">
                        <span className={styles.calibOverlayTitle}>站姿校准中</span>
                        <span className={styles.calibOverlayHint}>{calibUi.hint}</span>
                        <span className={styles.calibOverlayBar}>
                          <i style={{ width: `${Math.round(calibUi.progress * 100)}%` }} />
                        </span>
                      </div>
                    </>
                  ) : null}
                </>
              }
            />

            {ready ? (
              <div className={styles.deviceRow}>
                <label className={styles.selectWrap}>
                  <span>摄像头设备</span>
                  <select
                    data-testid="camera-device-select"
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
                  variant="ghost"
                  size="sm"
                  onClick={() => cameraSession.stop()}
                  disabled={starting}
                  data-testid="camera-stop-button"
                >
                  关闭摄像头
                </Button>
              </div>
            ) : null}

            {ready ? (
              <div
                className={styles.calibBox}
                data-testid="calibration-panel"
                data-phase={
                  calibActive ? 'collecting' : calibUi.phase === 'failed' ? 'failed' : savedProfile ? 'saved' : 'none'
                }
              >
                <div className={styles.calibHead}>
                  <div>
                    <span className={styles.calibTitle}>站姿校准（可选）</span>
                    <p className={styles.calibDesc}>
                      站在画面中央，双拳护在下巴两侧并保持约 2 秒。校准会记录你的肩宽、躯干长度与站姿中线，让闪避基线和出拳尺度更贴合你本人，减少误判。
                    </p>
                  </div>
                  <span
                    className={cn(
                      styles.status,
                      calibActive
                        ? styles.statusStarting
                        : calibUi.phase === 'failed'
                          ? styles.statusError
                          : savedProfile
                            ? styles.statusReady
                            : '',
                    )}
                    data-testid="calibration-status"
                    data-status={
                      calibActive ? 'collecting' : calibUi.phase === 'failed' ? 'failed' : savedProfile ? 'saved' : 'none'
                    }
                  >
                    <i aria-hidden="true" />
                    {calibActive
                      ? '校准中…'
                      : calibUi.phase === 'failed'
                        ? '校准失败'
                        : savedProfile
                          ? `已校准 · 质量 ${Math.round(savedProfile.quality * 100)}%`
                          : '未校准'}
                  </span>
                </div>

                {calibActive ? (
                  <div className={styles.calibProgressWrap}>
                    <span className={styles.calibBar}>
                      <i
                        data-testid="calibration-progress"
                        data-progress={calibUi.progress.toFixed(2)}
                        style={{ width: `${Math.round(calibUi.progress * 100)}%` }}
                      />
                    </span>
                    <span className={styles.calibHint} data-testid="calibration-hint">
                      {calibUi.hint}
                    </span>
                  </div>
                ) : null}

                {!calibActive && calibUi.phase === 'failed' ? (
                  <span className={styles.calibHintError} data-testid="calibration-hint" role="status">
                    {calibUi.hint}
                  </span>
                ) : null}

                {!calibActive && calibUi.phase !== 'failed' && savedProfile ? (
                  <span className={styles.calibHint}>
                    {calibUi.phase === 'done' ? `${calibUi.hint}。` : ''}
                    已保存到本机浏览器，CAMERA 对战与动作识别测试会自动应用；重新校准可覆盖当前数据。
                  </span>
                ) : null}

                {!calibActive && calibUi.phase !== 'failed' && !savedProfile ? (
                  <span className={styles.calibHint}>
                    未校准也可以直接开战，识别器会自动适应当前站姿；校准后闪避与出拳尺度会更稳定。
                  </span>
                ) : null}

                <div className={styles.calibActions}>
                  {calibActive ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={cancelCalibration}
                      data-testid="calibration-cancel-button"
                    >
                      取消校准
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={startCalibration}
                      disabled={!modelReady}
                      data-testid="calibration-start-button"
                    >
                      {savedProfile ? '重新校准' : '开始校准站姿'}
                    </Button>
                  )}
                  {!calibActive && savedProfile ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={clearCalibration}
                      data-testid="calibration-clear-button"
                    >
                      清除校准数据
                    </Button>
                  ) : null}
                  {!modelReady && !calibActive ? (
                    <span className={styles.calibNote}>动作模型就绪后即可校准</span>
                  ) : null}
                </div>
              </div>
            ) : null}

            {blocked && shownError ? (
              <CameraErrorNotice
                error={shownError}
                onRetry={supportError ? undefined : retryCamera}
                retryTestId="camera-retry-button"
              >
                <Button
                  variant="amber"
                  onClick={() => startFight('keyboard')}
                  data-testid="camera-fallback-button"
                >
                  使用键盘备用模式开战
                </Button>
              </CameraErrorNotice>
            ) : null}

            <div className={styles.primaryActions}>
              {!ready && !blocked ? (
                <>
                  <Button
                    size="lg"
                    fullWidth
                    icon={<CameraIcon />}
                    onClick={enableCamera}
                    disabled={starting}
                    data-testid="camera-enable-button"
                  >
                    {starting ? '正在请求摄像头权限…' : '开启摄像头'}
                  </Button>
                  <Button
                    variant="secondary"
                    fullWidth
                    onClick={() => startFight('keyboard')}
                    data-testid="camera-fallback-button"
                  >
                    暂不开启摄像头，使用键盘备用模式开战
                  </Button>
                  <Button
                    variant="ghost"
                    fullWidth
                    onClick={openVisionLab}
                    data-testid="camera-vision-button"
                  >
                    前往动作识别测试页（可现场开启摄像头）
                  </Button>
                </>
              ) : null}

              {ready ? (
                <>
                  <Button
                    size="lg"
                    fullWidth
                    icon={<PlayIcon />}
                    trailing={<ArrowRightIcon />}
                    onClick={() => startFight('camera')}
                    disabled={!modelReady}
                    data-testid="camera-start-fight-button"
                  >
                    {modelReady
                      ? `开始${modeDef.name}（摄像头动作识别 · CAMERA）`
                      : modelState.status === 'error'
                        ? '动作识别模型加载失败'
                        : '动作识别模型加载中…'}
                  </Button>
                  {modelState.status === 'error' ? (
                    <Button
                      variant="secondary"
                      fullWidth
                      onClick={reloadModel}
                      data-testid="camera-reload-model"
                    >
                      重试加载动作模型
                    </Button>
                  ) : null}
                  <Button
                    variant="secondary"
                    fullWidth
                    onClick={() => startFight('keyboard')}
                    data-testid="camera-keyboard-fallback-button"
                  >
                    先用键盘备用模式开战（KEYBOARD ASSIST）
                  </Button>
                  <Button
                    variant="ghost"
                    fullWidth
                    onClick={openVisionLab}
                    data-testid="camera-vision-button"
                  >
                    进入动作识别测试（真实 Pose Landmarker 推理）
                  </Button>
                </>
              ) : null}
            </div>

            <p className={styles.stageFootNote}>
              提示：CAMERA 对战中可随时按 J / K / U / I 等键盘战斗键即时切换为 KEYBOARD
              ASSIST（本局成绩随之按键盘分榜记录）。返回模式选择、回到主页或设置时会自动释放摄像头，避免设备被持续占用。
            </p>
          </section>

          <aside className={styles.side}>
            <div className={styles.card}>
              <div className={styles.cardHead}>
                <div>
                  <span className="eyebrow">BEFORE YOU FIGHT</span>
                  <h2 className={styles.cardTitle}>开拍前检查</h2>
                </div>
              </div>
              <div className={styles.tipList}>
                <div className={styles.tip}>
                  <span className={styles.tipNo}>01</span>
                  <div>
                    <div className={styles.tipTitle}>站位</div>
                    <p className={styles.tipDesc}>
                      与摄像头保持约 1.5–2.5 米，上半身和双拳完整入镜，并为左右闪避留出画面空间。
                    </p>
                  </div>
                </div>
                <div className={styles.tip}>
                  <span className={styles.tipNo}>02</span>
                  <div>
                    <div className={styles.tipTitle}>光线</div>
                    <p className={styles.tipDesc}>
                      让光源从正面或斜前方照向自己，避免窗户或强灯在身后形成逆光剪影。
                    </p>
                  </div>
                </div>
                <div className={styles.tip}>
                  <span className={styles.tipNo}>03</span>
                  <div>
                    <div className={styles.tipTitle}>背景</div>
                    <p className={styles.tipDesc}>
                      选择简洁、少杂物的背景，并确保画面中只有你一个人，减少姿态识别干扰。
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className={styles.card}>
              <div className={styles.cardHead}>
                <div>
                  <span className="eyebrow">CAMERA FIGHT</span>
                  <h2 className={styles.cardTitle}>视觉对战已上线</h2>
                </div>
              </div>
              <ul className={styles.noteList}>
                <li>
                  <strong>摄像头动作识别对战</strong>已接入本地 MediaPipe Pose
                  Landmarker（WASM 与模型随站点本地加载，不依赖境外 CDN）：左手 / 右手出拳、双手高位完整格挡、单手高位半格挡、上身左右闪避都会实时驱动角色。
                </li>
                <li>
                  开启摄像头会请求真实权限并显示本机预览，画面<strong>不会上传或录制</strong>；对局中左下角画中画叠加人体骨骼，方便确认识别状态。
                </li>
                <li>
                  CAMERA 对局成绩写入 <strong>CAMERA</strong> 分榜；对局中一旦使用键盘就会被标记为{' '}
                  <strong>KEYBOARD ASSIST</strong> 并写入键盘分榜，两个分榜分开存储、分别排名，绝不混合。
                </li>
                <li>
                  识别不到人体时不会伪造任何动作，也不产生分数；权限被拒绝、无设备、模型加载失败或浏览器不支持时，都可直接使用键盘备用模式开战。
                </li>
              </ul>
            </div>

            <div className={cn(styles.card, styles.summary)}>
              <div>
                <span className="eyebrow">SESSION SETUP</span>
                <h2 className={styles.cardTitle}>本局配置</h2>
              </div>
              <div className={styles.summaryRow}>
                <span className={styles.summaryKey}>MODE</span>
                <span className={styles.summaryVal}>
                  {modeDef.name} · {modeDef.durationLabel}
                  <small>{modeDef.englishName}</small>
                </span>
              </div>
              <div className={styles.summaryRow}>
                <span className={styles.summaryKey}>OPPONENT</span>
                <span className={styles.summaryVal}>
                  {modeDef.usesDifficulty
                    ? `${profile.label}难度 · ${profile.opponentName}`
                    : modeOpponentName(gameMode, difficulty)}
                  <small>
                    {modeDef.usesDifficulty ? profile.opponentTagline : modeDef.tagline}
                  </small>
                </span>
              </div>
              <div className={styles.summaryRow}>
                <span className={styles.summaryKey}>INPUT</span>
                <InputBadge mode={ready && modelReady ? 'camera' : 'keyboard'} compact />
              </div>
            </div>
          </aside>
        </div>
      </div>
    </ScreenShell>
  );
}
