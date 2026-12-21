import { useCallback, useEffect, useRef, useState } from 'react';
import { cameraSession } from '../app/cameraSession';
import { triggerHaptics } from '../app/haptics';
import { useCameraState } from '../app/useCameraSession';
import { FightAudio } from '../audio/FightAudio';
import { RhythmMusic } from '../audio/RhythmMusic';
import { CameraPreview } from '../components/CameraPreview';
import { FightDebugOverlay } from '../components/fight/FightDebugOverlay';
import { FightHud } from '../components/fight/FightHud';
import { ModeHud } from '../components/fight/ModeHud';
import { PauseOverlay } from '../components/fight/PauseOverlay';
import { ResultOverlay } from '../components/fight/ResultOverlay';
import { RecognitionToast } from '../components/vision/RecognitionToast';
import type { FightRecord } from '../game/core/stats';
import type { FightSnapshot, GameModeId, InputMode } from '../game/core/types';
import { CameraInputSource } from '../game/input/CameraInputSource';
import { getModeDefinition } from '../game/modes/definitions';
import { buildModeRecord, modeOpponentName } from '../game/modes/results';
import { GameSession, type SessionStatus } from '../game/session/GameSession';
import { createFirstPersonFight } from '../render/createFirstPersonFight';
import { createPhaserGame } from '../render/createPhaserGame';
import { cn } from '../shared/cn';
import { useDelayedFlag } from '../shared/useDelayedFlag';
import { useFps } from '../shared/useFps';
import { useAppStore, type FightView } from '../store/appStore';
import { ActionRecognizer } from '../vision/ActionRecognizer';
import { loadCalibrationProfile } from '../vision/calibration';
import { configFromPreset } from '../vision/config';
import { deriveVisionGuidance } from '../vision/guidance';
import { GloveRuntime, type GloveRuntimeDebug } from '../vision/glove/GloveRuntime';
import { GloveTracker } from '../vision/glove/GloveTracker';
import { disposePoseEngine, loadPoseEngine, type PoseEngine } from '../vision/poseEngine';
import { SkeletonOverlay } from '../vision/skeletonOverlay';
import { deriveRecognitionStatus } from '../vision/status';
import type { ActionEvent, ModelStatus, RecognitionStatus } from '../vision/types';
import { VisionLoop, type VisionDebugSnapshot } from '../vision/visionLoop';
import styles from './FightPage.module.css';

const HUD_INTERVAL_MS = 66;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** 入场时一次性决定初始输入模式：只有明确选择 CAMERA 且摄像头已就绪才启用视觉输入 */
function resolveStartMode(): InputMode {
  const desired = useAppStore.getState().fightInputMode;
  const cam = cameraSession.getSnapshot();
  return desired === 'camera' && cam.status === 'ready' && cam.stream !== null
    ? 'camera'
    : 'keyboard';
}

interface CameraIssue {
  kind: 'model' | 'loop' | 'camera';
  title: string;
  detail: string;
  retryLabel: string | null;
}

/** 渲染器句柄：Phaser 2D 与 Three.js 第一人称 3D 共用同一生命周期接口 */
interface RenderHandle {
  destroy: () => void;
  sleep: () => void;
  wake: () => void;
}

export function FightPage() {
  const navigate = useAppStore((state) => state.navigate);
  const difficulty = useAppStore((state) => state.difficulty);
  const reduceMotion = useAppStore((state) => state.settings.reduceMotion);
  const mirrorCamera = useAppStore((state) => state.settings.mirrorCamera);
  const showHints = useAppStore((state) => state.settings.showHints);
  const sensitivity = useAppStore((state) => state.settings.recognitionSensitivity);
  const addRecord = useAppStore((state) => state.addRecord);
  const setLastResult = useAppStore((state) => state.setLastResult);
  const fightViewPref = useAppStore((state) => state.fightView);
  const setFightView = useAppStore((state) => state.setFightView);

  const [mode] = useState<GameModeId>(() => useAppStore.getState().gameMode);
  const modeDefinition = getModeDefinition(mode);
  const [startMode] = useState<InputMode>(resolveStartMode);
  const startInCamera = startMode === 'camera';

  const hostRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<GameSession | null>(null);
  const renderHandleRef = useRef<RenderHandle | null>(null);
  const recordedRef = useRef(false);
  const audioRef = useRef<FightAudio | null>(null);
  const musicRef = useRef<RhythmMusic | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const skeletonCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recognizerRef = useRef<ActionRecognizer | null>(null);
  const cameraSourceRef = useRef<CameraInputSource | null>(null);
  const loopRef = useRef<VisionLoop | null>(null);
  const loopRunningRef = useRef(false);
  const gloveRuntimeRef = useRef<GloveRuntime | null>(null);
  const gloveTrackerRef = useRef<GloveTracker | null>(null);

  const [snapshot, setSnapshot] = useState<FightSnapshot | null>(null);
  const [session, setSession] = useState<GameSession | null>(null);
  const [status, setStatus] = useState<SessionStatus>('running');
  const [inputMode, setInputMode] = useState<InputMode>(startMode);
  const [result, setResult] = useState<FightRecord | null>(null);
  const [sceneReady, setSceneReady] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  const [modelStatus, setModelStatus] = useState<ModelStatus>(startInCamera ? 'loading' : 'idle');
  const [modelAttempt, setModelAttempt] = useState(0);
  const [engine, setEngine] = useState<PoseEngine | null>(null);
  const [loopRunning, setLoopRunning] = useState(false);
  const [loopError, setLoopError] = useState<string | null>(null);
  const [loopNonce, setLoopNonce] = useState(0);
  const [visionDebug, setVisionDebug] = useState<VisionDebugSnapshot | null>(null);
  const [gloveDebug, setGloveDebug] = useState<GloveRuntimeDebug | null>(null);
  const [recognizeToast, setRecognizeToast] = useState<ActionEvent | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const cam = useCameraState();
  const cameraActive = startInCamera && inputMode === 'camera';
  // 镜头模式默认 3D 第一人称，可随时切换 2D 侧视；键盘模式（含中途按 J 降级）始终 2D 侧视
  const renderView: FightView = cameraActive && fightViewPref === 'fp3d' ? 'fp3d' : 'side2d';
  const fps = useFps();

  // ---------- 本地动作推理引擎加载（Worker 优先；CAMERA 模式才需要；CameraSetupPage 已预热，通常瞬时完成） ----------
  useEffect(() => {
    if (!startInCamera) return;
    let cancelled = false;
    setModelStatus('loading');
    loadPoseEngine()
      .then((loaded) => {
        if (cancelled) return;
        setEngine(loaded.engine);
        setModelStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setEngine(null);
        setModelStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [startInCamera, modelAttempt]);

  // ---------- 对局会话：引擎 + 输入路由 + 音效 + 震动 ----------
  useEffect(() => {
    let cameraSource: CameraInputSource | null = null;
    // A 系统：拳套实时跟手的渲染侧数据源；Phaser 每帧读取它，完全不依赖识别事件何时产出
    const gloveRuntime = startInCamera ? new GloveRuntime() : null;
    gloveRuntimeRef.current = gloveRuntime;
    if (import.meta.env.DEV && gloveRuntime) window.__rbGloveRuntime = gloveRuntime;
    if (startInCamera) {
      const cfg = configFromPreset(sensitivity);
      const recognizer = recognizerRef.current ?? new ActionRecognizer(cfg);
      recognizerRef.current = recognizer;
      const calibration = loadCalibrationProfile();
      if (calibration) recognizer.applyCalibration(calibration);
      cameraSource = new CameraInputSource({
        // 格挡是持续状态：直接读取识别器实时等级；识别循环未运行时视为未防御
        guardProvider: () =>
          loopRunningRef.current ? recognizer.getDebugState().guardLevel : 'none',
        punchCooldownMs: cfg.punchCooldownMs,
        dodgeCooldownMs: cfg.dodgeCooldownMs,
      });
      cameraSourceRef.current = cameraSource;
    }

    const session = new GameSession({
      mode,
      difficulty,
      inputMode: startInCamera ? 'camera' : 'keyboard',
      cameraSource: cameraSource ?? undefined,
    });
    sessionRef.current = session;
    recordedRef.current = false;
    setSnapshot(session.getSnapshot());
    setSession(session);
    setStatus(session.getStatus());
    setInputMode(session.getInputMode());
    setResult(null);

    // 音效与震动：只订阅引擎事件流，不反向影响战斗逻辑
    const audio = new FightAudio();
    audioRef.current = audio;
    audio.unlock();
    // 节奏模式：程序化节拍伴奏，与引擎共用暂停 / 重开 / 销毁生命周期
    const music = mode === 'rhythm' ? new RhythmMusic() : null;
    musicRef.current = music;
    music?.unlock();
    const unlockAudio = () => {
      audio.unlock();
      music?.unlock();
    };
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    // HUD 刷新节流到约 15Hz；终局、暂停、重开时立即推送
    let lastPush = 0;
    let trailingId: number | null = null;
    let latest = session.getSnapshot();

    const clearTrailing = () => {
      if (trailingId !== null) {
        window.clearTimeout(trailingId);
        trailingId = null;
      }
    };
    const push = (next: FightSnapshot) => {
      latest = next;
      lastPush = performance.now();
      setSnapshot(next);
    };
    const flush = () => {
      clearTrailing();
      push(latest);
    };

    const unsubscribeSnapshot = session.subscribe((next) => {
      const urgent =
        next.phase === 'finished' ||
        next.elapsedMs === 0 ||
        next.elapsedMs + 200 < latest.elapsedMs ||
        session.getStatus() !== 'running';
      if (urgent) {
        clearTrailing();
        push(next);
        return;
      }
      latest = next;
      if (session.getStatus() === 'paused') return;
      const since = performance.now() - lastPush;
      if (since >= HUD_INTERVAL_MS) {
        push(next);
      } else if (trailingId === null) {
        trailingId = window.setTimeout(() => {
          trailingId = null;
          push(latest);
        }, HUD_INTERVAL_MS - since);
      }
    });

    // HTML 层震屏：与 Phaser 相机震动叠加，让 HUD 也一起轻颤；reduceMotion 时跳过
    let shakeTimer: number | null = null;
    const shakeFrame = (heavy: boolean) => {
      const frame = frameRef.current;
      if (!frame || reduceMotion) return;
      frame.classList.remove(styles.frameShake, styles.frameShakeHeavy);
      void frame.offsetWidth;
      frame.classList.add(heavy ? styles.frameShakeHeavy : styles.frameShake);
      if (shakeTimer !== null) window.clearTimeout(shakeTimer);
      shakeTimer = window.setTimeout(() => {
        shakeTimer = null;
        frame.classList.remove(styles.frameShake, styles.frameShakeHeavy);
      }, heavy ? 420 : 260);
    };

    const unsubscribeEvents = session.onEvent((event) => {
      audio.play(event);
      triggerHaptics(event);
      // 攻击启动延迟（真实测量）：动作起始帧 → 战斗引擎发出玩家 punchStart
      if (event.type === 'punchStart' && event.by === 'player' && event.actionId !== undefined) {
        if (gloveRuntime) {
          const onsetAt =
            gloveTrackerRef.current?.getReading(event.hand).onsetAt ??
            gloveRuntime.getLastOnsetAt(event.hand);
          if (onsetAt !== null) gloveRuntime.recordAttackLatency(performance.now() - onsetAt);
        }
      }
      if (event.type === 'hit') {
        shakeFrame(event.counter || event.lethal);
      } else if (event.type === 'ko') {
        shakeFrame(true);
      } else if (event.type === 'block' || event.type === 'guardBreak') {
        shakeFrame(false);
      }
      if (event.type !== 'fightEnd' || recordedRef.current) return;
      recordedRef.current = true;
      const record = buildModeRecord(session.getSnapshot(), session.getInputMode());
      if (!record) return;
      addRecord(record);
      setLastResult(record);
      setResult(record);
    });

    const unsubscribeStatus = session.onStatusChange((next) => {
      setStatus(next);
      flush();
      // 暂停时让渲染循环与音频同步休眠，避免后台空转与 BGM 继续播放
      if (next === 'paused') {
        renderHandleRef.current?.sleep();
        audio.suspend();
        music?.suspend();
      } else if (next === 'finished') {
        music?.stop();
        audio.resume();
      } else {
        renderHandleRef.current?.wake();
        audio.resume();
        music?.resume();
      }
    });

    const unsubscribeInputMode = session.onInputModeChange((mode) => {
      setInputMode(mode);
    });

    session.start();
    music?.start();

    return () => {
      clearTrailing();
      if (shakeTimer !== null) window.clearTimeout(shakeTimer);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      frameRef.current?.classList.remove(styles.frameShake, styles.frameShakeHeavy);
      unsubscribeSnapshot();
      unsubscribeEvents();
      unsubscribeStatus();
      unsubscribeInputMode();
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
      session.destroy();
      sessionRef.current = null;
      setSession((current) => (current === session ? null : current));
      cameraSourceRef.current = null;
      if (gloveRuntimeRef.current === gloveRuntime) gloveRuntimeRef.current = null;
      gloveRuntime?.reset();
      if (import.meta.env.DEV && window.__rbGloveRuntime === gloveRuntime) {
        delete window.__rbGloveRuntime;
      }
      audioRef.current = null;
      audio.dispose();
      if (musicRef.current === music) musicRef.current = null;
      music?.dispose();
    };
  }, [mode, difficulty, reduceMotion, sensitivity, addRecord, setLastResult, startInCamera]);

  // ---------- 渲染器：镜头模式默认 Three.js 第一人称 3D，可切换 2D 侧视；键盘模式始终 2D ----------
  useEffect(() => {
    const host = hostRef.current;
    if (!session || !host) return;
    if (sessionRef.current !== session) return;

    let disposed = false;
    let handle: RenderHandle | null = null;
    setSceneReady(false);
    setRenderError(null);
    // StrictMode 双挂载或视角切换时清掉可能残留的画布
    host.replaceChildren();

    const create = renderView === 'fp3d' ? createFirstPersonFight : createPhaserGame;
    create(host, session, { reduceMotion, gloveRuntime: gloveRuntimeRef.current })
      .then((created) => {
        if (disposed) {
          created.destroy();
          return;
        }
        handle = created;
        renderHandleRef.current = created;
        if (session.getStatus() === 'paused') created.sleep();
        setSceneReady(true);
      })
      .catch((error: unknown) => {
        if (disposed) return;
        setRenderError(error instanceof Error ? error.message : '未知渲染错误');
      });

    return () => {
      disposed = true;
      handle?.destroy();
      handle = null;
      if (renderHandleRef.current) renderHandleRef.current = null;
      if (host.isConnected) host.replaceChildren();
    };
  }, [session, renderView, reduceMotion]);

  // ---------- 视觉识别循环：只在 CAMERA 模式、对局进行中、摄像头与模型都就绪时运行 ----------
  useEffect(() => {
    if (!cameraActive) return;
    if (status !== 'running') return;
    if (cam.status !== 'ready' || !cam.stream) return;
    if (modelStatus !== 'ready' || !engine) return;
    const video = videoRef.current;
    const canvas = skeletonCanvasRef.current;
    const recognizer = recognizerRef.current;
    const cameraSource = cameraSourceRef.current;
    if (!video || !canvas || !recognizer || !cameraSource) return;

    // A 系统：拳套实时跟手——每帧姿态都更新跟踪器并发布到运行时，不等识别结论
    const gloveTracker = new GloveTracker();
    const calibration = loadCalibrationProfile();
    if (calibration) gloveTracker.applyCalibration(calibration);
    gloveTrackerRef.current = gloveTracker;
    const gloveRuntime = gloveRuntimeRef.current;
    gloveRuntime?.reset();

    const overlay = new SkeletonOverlay(canvas, mirrorCamera);
    const loop = new VisionLoop({
      video,
      engine,
      recognizer,
      overlay,
      gloveTracker,
      gloveRuntime,
      callbacks: {
        // 识别事件只喂给 CameraInputSource，由它兑换成 InputFrame；识别层不直接触碰引擎
        onEvents: (events) => {
          cameraSource.ingestEvents(events);
          if (events.length > 0) {
            setRecognizeToast(events[events.length - 1]!);
            if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
            toastTimerRef.current = window.setTimeout(() => {
              toastTimerRef.current = null;
              setRecognizeToast(null);
            }, 1400);
          }
        },
        onDebug: (next) => {
          setVisionDebug(next);
          // 调试面板的拳套位置取自渲染端同一套采样逻辑（含外推预测），在快照时刻求值
          setGloveDebug(gloveRuntime ? gloveRuntime.getDebugSnapshot(performance.now()) : null);
        },
        onError: (error) => {
          loopRunningRef.current = false;
          setLoopRunning(false);
          setLoopError(error.message || '未知错误');
        },
      },
    });
    loopRef.current = loop;
    loopRunningRef.current = true;
    setLoopError(null);
    setLoopRunning(true);
    loop.start();

    return () => {
      loopRunningRef.current = false;
      loop.stop();
      if (loopRef.current === loop) loopRef.current = null;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      setRecognizeToast(null);
      recognizer.reset(true);
      if (gloveTrackerRef.current === gloveTracker) gloveTrackerRef.current = null;
      gloveRuntime?.reset();
      setLoopRunning(false);
      setVisionDebug(null);
      setGloveDebug(null);
    };
  }, [
    cameraActive,
    status,
    cam.status,
    cam.stream,
    modelStatus,
    engine,
    mirrorCamera,
    loopNonce,
  ]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code !== 'Escape' && event.code !== 'KeyP') return;
      if (isEditableTarget(event.target)) return;
      const session = sessionRef.current;
      if (!session) return;
      const current = session.getStatus();
      if (current === 'running') {
        event.preventDefault();
        session.pause();
      } else if (current === 'paused') {
        event.preventDefault();
        session.resume();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handlePause = useCallback(() => {
    sessionRef.current?.pause();
  }, []);

  const handleResume = useCallback(() => {
    sessionRef.current?.resume();
  }, []);

  const handleRestart = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    recordedRef.current = false;
    setResult(null);
    setLastResult(null);
    session.restart();
    musicRef.current?.start();
  }, [setLastResult]);

  const handleExit = useCallback(() => {
    const session = sessionRef.current;
    if (session && session.getStatus() === 'running') session.pause();
    navigate('home');
  }, [navigate]);

  const handleCameraRetry = useCallback(() => {
    if (modelStatus === 'error') {
      disposePoseEngine();
      setEngine(null);
      setModelStatus('loading');
      setModelAttempt((value) => value + 1);
      return;
    }
    setLoopError(null);
    setLoopNonce((value) => value + 1);
  }, [modelStatus]);

  const handleToggleView = useCallback(() => {
    const current = useAppStore.getState().fightView;
    setFightView(current === 'fp3d' ? 'side2d' : 'fp3d');
  }, [setFightView]);

  const pipVisible = cam.status === 'ready' && cam.stream !== null;

  const visionStatus: RecognitionStatus | null = cameraActive
    ? deriveRecognitionStatus({
        cameraStatus: cam.status,
        modelStatus,
        loopRunning,
        loopError: loopError !== null,
        hasProcessedFrame: (visionDebug?.timestamp ?? 0) > 0,
        poseVisible: visionDebug?.poseVisible ?? false,
        bodyValid: visionDebug?.bodyValid ?? false,
      })
    : null;

  let cameraIssue: CameraIssue | null = null;
  if (cameraActive) {
    if (modelStatus === 'error') {
      cameraIssue = {
        kind: 'model',
        title: '动作识别模型加载失败',
        detail: '摄像头动作暂不可用：可重试加载，或直接按 J / K / U / I 等键盘战斗键切换为 KEYBOARD ASSIST。',
        retryLabel: '重试加载模型',
      };
    } else if (loopError) {
      cameraIssue = {
        kind: 'loop',
        title: '动作识别循环出错',
        detail: `${loopError}。可重启识别，或直接按键盘战斗键切换为 KEYBOARD ASSIST。`,
        retryLabel: '重启识别',
      };
    } else if (cam.status !== 'ready' || !cam.stream) {
      cameraIssue = {
        kind: 'camera',
        title: '摄像头画面不可用',
        detail: '动作识别已暂停：可按 J / K / U / I 等键盘战斗键切换为 KEYBOARD ASSIST，或返回首页重新连接摄像头。',
        retryLabel: null,
      };
    }
  }

  const guidance =
    cameraActive && visionStatus && !cameraIssue
      ? deriveVisionGuidance({
          status: visionStatus,
          leftValid: visionDebug?.left.valid ?? false,
          rightValid: visionDebug?.right.valid ?? false,
          bodyConfidence: visionDebug?.bodyConfidence ?? 0,
        })
      : null;
  const showVisionGuide = useDelayedFlag(guidance?.tone === 'warn', 1600);
  const guideVisible = guidance !== null && showVisionGuide;

  return (
    <div className={styles.root} data-testid="fight-page">
      <div ref={frameRef} className={styles.frame}>
        <div
          ref={hostRef}
          className={styles.canvasHost}
          data-testid="fight-canvas-host"
          data-view={renderView}
          aria-label="拳击对战场景"
        />

        {snapshot ? (
          mode === 'classic' ? (
            <FightHud
              snapshot={snapshot}
              inputMode={inputMode}
              visionStatus={visionStatus}
              fps={fps}
              visionFps={cameraActive && visionDebug ? Math.round(visionDebug.perf.detectionFps) : null}
              showHints={showHints}
              withPip={pipVisible}
              canPause={status === 'running' && result === null}
              onPause={handlePause}
            />
          ) : (
            <ModeHud
              snapshot={snapshot}
              definition={modeDefinition}
              inputMode={inputMode}
              visionStatus={visionStatus}
              fps={fps}
              visionFps={cameraActive && visionDebug ? Math.round(visionDebug.perf.detectionFps) : null}
              showHints={showHints}
              withPip={pipVisible}
              canPause={status === 'running' && result === null}
              onPause={handlePause}
            />
          )
        ) : null}

        {cameraActive ? (
          <FightDebugOverlay gameFps={fps} visionDebug={visionDebug} gloveDebug={gloveDebug} />
        ) : null}

        {cameraActive ? (
          <button
            type="button"
            className={styles.viewToggle}
            data-testid="fight-view-toggle"
            data-view={renderView}
            onClick={handleToggleView}
            title={renderView === 'fp3d' ? '切换到 2D 侧视画面' : '切换到 3D 第一人称画面'}
          >
            <span className={styles.viewToggleLabel}>
              {renderView === 'fp3d' ? '3D 第一人称' : '2D 侧视'}
            </span>
            <span className={styles.viewToggleAction}>
              {renderView === 'fp3d' ? '切到 2D' : '切到 3D'}
            </span>
          </button>
        ) : null}

        {pipVisible && cam.stream ? (
          <div
            className={cn(styles.pip, cameraActive && styles.pipCamera)}
            data-testid="fight-pip"
            data-camera-active={cameraActive ? 'true' : 'false'}
          >
            <CameraPreview
              stream={cam.stream}
              mirrored={mirrorCamera}
              status="ready"
              variant="pip"
              videoTestId="fight-pip-video"
              videoRef={cameraActive ? videoRef : undefined}
              overlay={
                <>
                  {cameraActive ? (
                    <canvas
                      ref={skeletonCanvasRef}
                      className={styles.pipSkeleton}
                      data-testid="fight-pip-skeleton"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className={styles.pipTag}>
                    {cameraActive ? 'CAMERA · 实时识别' : 'CAMERA · 仅预览'}
                  </span>
                </>
              }
            />
          </div>
        ) : null}

        {cameraIssue ? (
          <div
            className={styles.cameraAlert}
            role="alert"
            data-testid="fight-camera-alert"
            data-issue={cameraIssue.kind}
          >
            <div className={styles.cameraAlertBody}>
              <strong>{cameraIssue.title}</strong>
              <span>{cameraIssue.detail}</span>
            </div>
            {cameraIssue.retryLabel ? (
              <button
                type="button"
                className={styles.cameraAlertBtn}
                onClick={handleCameraRetry}
                data-testid="fight-camera-retry"
              >
                {cameraIssue.retryLabel}
              </button>
            ) : null}
          </div>
        ) : null}

        {guidance && guideVisible ? (
          <div
            className={styles.visionGuide}
            role="status"
            data-testid="fight-vision-guide"
            data-code={guidance.code}
          >
            <strong>{guidance.title}</strong>
            <span>{guidance.detail}</span>
          </div>
        ) : null}

        {cameraActive && recognizeToast && !cameraIssue ? (
          <RecognitionToast
            event={recognizeToast}
            testId="fight-recognize-toast"
            className={cn(styles.recognizeToast, guideVisible && styles.recognizeToastBelow)}
          />
        ) : null}

        {!sceneReady || renderError ? (
          <div className={styles.loading} role="status" data-testid="fight-loading">
            {renderError ? `拳台渲染失败：${renderError}` : '正在搭建拳台…'}
          </div>
        ) : null}
      </div>

      {status === 'paused' && snapshot && !result ? (
        <PauseOverlay
          snapshot={snapshot}
          onResume={handleResume}
          onRestart={handleRestart}
          onExit={handleExit}
        />
      ) : null}

      {result ? (
        <ResultOverlay
          record={result}
          opponentName={modeOpponentName(result.mode, result.difficulty)}
          onRestart={handleRestart}
          onExit={handleExit}
        />
      ) : null}
    </div>
  );
}
