import { useState } from 'react';
import { Badge } from '../components/Badge';
import { BoxerBackdrop } from '../components/BoxerBackdrop';
import { Button } from '../components/Button';
import { InputBadge } from '../components/InputBadge';
import { RecordsModal } from '../components/RecordsModal';
import { ScreenShell } from '../components/ScreenShell';
import {
  ArrowRightIcon,
  CameraIcon,
  ClockIcon,
  GearIcon,
  GloveIcon,
  KeyboardIcon,
  MoveIcon,
  ShieldIcon,
  TrophyIcon,
} from '../components/icons';
import { BOXING_RULES } from '../game/core/rules';
import { useAppStore } from '../store/appStore';
import { cn } from '../shared/cn';
import styles from './HomePage.module.css';

const KEY_ROWS: Array<{ keys: string[]; action: string; note: string }> = [
  { keys: ['J'], action: '左直拳', note: `伤害 ${BOXING_RULES.punch.damage} · 前摇 ${BOXING_RULES.punch.playerWindupMs}ms` },
  { keys: ['K'], action: '右直拳', note: `伤害 ${BOXING_RULES.punch.damage} · 前摇 ${BOXING_RULES.punch.playerWindupMs}ms` },
  { keys: ['U'], action: '左勾拳', note: `伤害 ${BOXING_RULES.hook.damage} · 前摇 ${BOXING_RULES.hook.playerWindupMs}ms` },
  { keys: ['I'], action: '右勾拳', note: `伤害 ${BOXING_RULES.hook.damage} · 前摇 ${BOXING_RULES.hook.playerWindupMs}ms` },
  { keys: ['Space'], action: '完整格挡（按住）', note: '双手高位 · 伤害 15%' },
  { keys: ['H'], action: '半格挡（按住）', note: '单手高位 · 伤害 50%' },
  { keys: ['A'], action: '左闪', note: '无敌窗口 0.04–0.30s' },
  { keys: ['D'], action: '右闪', note: '无敌窗口 0.04–0.30s' },
  { keys: ['S'], action: '下潜闪避', note: '无敌窗口 0.04–0.30s' },
  { keys: ['Esc'], action: '暂停 / 继续', note: 'P 键同样可用' },
];

export function HomePage() {
  const navigate = useAppStore((state) => state.navigate);
  const records = useAppStore((state) => state.records);
  const setGameMode = useAppStore((state) => state.setGameMode);
  const setFightInputMode = useAppStore((state) => state.setFightInputMode);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const totalRecords = records.camera.length + records.keyboard.length;

  const openModeSelect = () => {
    setGameMode('classic');
    navigate('modes');
  };

  const startKeyboardQuickFight = () => {
    setGameMode('classic');
    setFightInputMode('keyboard');
    navigate('fight');
  };

  return (
    <ScreenShell testId="home-page">
      <header className={styles.nav}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true">
            RB
          </span>
          <span className={styles.wordmark}>
            <span>REAL</span>
            <span className={styles.wordmarkAccent}>BOXING</span>
          </span>
          <span className={styles.brandEdition}>ARCADE EDITION · V0.1</span>
        </div>
        <nav className={styles.navLinks} aria-label="主页导航">
          <button
            type="button"
            className={styles.navLink}
            onClick={() => navigate('sync')}
            data-testid="home-nav-sync"
          >
            <MoveIcon />
            <span>同步实验室</span>
          </button>
          <button
            type="button"
            className={styles.navLink}
            onClick={() => navigate('vision')}
            data-testid="home-nav-vision"
          >
            <CameraIcon />
            <span>动作识别测试</span>
          </button>
          <button
            type="button"
            className={styles.navLink}
            onClick={() => setRecordsOpen(true)}
            data-testid="home-nav-records"
          >
            <TrophyIcon />
            <span>战绩记录</span>
            <span className={styles.navCount}>{totalRecords}</span>
          </button>
          <button
            type="button"
            className={styles.navLink}
            onClick={() => navigate('settings')}
            data-testid="home-nav-settings"
          >
            <GearIcon />
            <span>设置</span>
          </button>
        </nav>
      </header>

      <section className={styles.hero} aria-labelledby="home-title">
        <div className={styles.heroScene}>
          <BoxerBackdrop />
        </div>
        <div className={styles.heroShade} aria-hidden="true" />

        <div className={styles.heroCopy}>
          <span className={styles.kicker}>
            <i aria-hidden="true" />
            BROWSER BOXING · 浏览器体感拳击
          </span>
          <h1 id="home-title" className={styles.logo} aria-label="REAL BOXING">
            <span className={styles.logoReal}>REAL</span>
            <span className={styles.logoBoxing}>BOXING</span>
            <span className={styles.logoTag}>用身体打一场真拳</span>
          </h1>
          <p className={styles.lede}>
            站上拳台，对着摄像头挥拳、举拳、闪身。本地姿态识别实时驱动你的拳手，直拳、勾拳、双手高位格挡与上身闪避，
            配合 60 秒一回合的规则与三档 AI 对手。
          </p>
          <div className={styles.ctaRow}>
            <Button
              size="xl"
              onClick={openModeSelect}
              trailing={<ArrowRightIcon />}
              data-testid="home-start-button"
            >
              开始游戏<span className={styles.ctaEn}>START</span>
            </Button>
            <Button
              variant="amber"
              size="lg"
              icon={<CameraIcon />}
              onClick={() => navigate('vision')}
              data-testid="home-vision-button"
            >
              动作识别测试
            </Button>
            <Button
              variant="secondary"
              size="lg"
              icon={<MoveIcon />}
              onClick={() => navigate('sync')}
              data-testid="home-sync-button"
            >
              同步实验室
            </Button>
            <Button
              variant="secondary"
              size="lg"
              icon={<TrophyIcon />}
              onClick={() => setRecordsOpen(true)}
              data-testid="home-records-button"
            >
              战绩记录
            </Button>
            <Button
              variant="ghost"
              size="lg"
              icon={<GearIcon />}
              onClick={() => navigate('settings')}
              data-testid="home-settings-button"
            >
              设置
            </Button>
          </div>
        </div>

        <div className={styles.heroStrip}>
          <div className={styles.heroStripMain}>
            <InputBadge mode="camera" compact />
            <InputBadge mode="keyboard" compact />
          </div>
          <div className={styles.heroFacts}>
            <Badge tone="outline">
              <ClockIcon className={styles.metaIcon} />
              60 秒一回合
            </Badge>
            <Badge tone="outline">3 档 AI 对手</Badge>
            <Badge tone="outline">KO / 点数判定</Badge>
          </div>
        </div>
      </section>

      <section className={styles.modes} aria-labelledby="home-modes-title">
        <div className={styles.sectionHead}>
          <div>
            <span className="eyebrow">SELECT MODE</span>
            <h2 id="home-modes-title" className={styles.sectionTitle}>
              选择模式
            </h2>
          </div>
          <p className={styles.sectionNote}>
            六种玩法：经典对战、沙袋训练、防守训练、连击挑战、生存挑战、节奏拳击。先选模式与对手强度，再决定以摄像头动作识别（CAMERA）或键盘备用（KEYBOARD ASSIST）开战。
          </p>
        </div>
        <div className={styles.modeGrid}>
          <button
            type="button"
            className={cn(styles.modeCard, styles.modeCardHot)}
            onClick={openModeSelect}
            data-testid="home-mode-quick"
          >
            <span className={styles.modeTop}>
              <span className={styles.modeNo}>01</span>
              <span className={styles.modeIcon}>
                <GloveIcon />
              </span>
            </span>
            <span className={styles.modeName}>
              快速对战<em>QUICK FIGHT</em>
            </span>
            <span className={styles.modeDesc}>
              60 秒一回合。用真实摄像头动作识别挥出左右直拳与勾拳、举手格挡、上身闪避，成绩记入 CAMERA 分榜。
            </span>
            <span className={styles.modeMeta}>
              <span>3 档 AI 对手</span>
              <span>CAMERA 主玩法</span>
              <span className={styles.modeGo} aria-hidden="true">
                <ArrowRightIcon />
              </span>
            </span>
          </button>

          <button
            type="button"
            className={styles.modeCard}
            onClick={startKeyboardQuickFight}
            data-testid="home-mode-keyboard"
          >
            <span className={styles.modeTop}>
              <span className={styles.modeNo}>02</span>
              <span className={styles.modeIcon}>
                <KeyboardIcon />
              </span>
            </span>
            <span className={styles.modeName}>
              键盘快速开战<em>KEYBOARD ASSIST</em>
            </span>
            <span className={styles.modeDesc}>
              没有摄像头或想直接开打？用键盘
              <kbd>J</kbd>
              <kbd>K</kbd> 直拳、<kbd>U</kbd>
              <kbd>I</kbd> 勾拳。成绩标记 KEYBOARD ASSIST，与 CAMERA 分榜分开存储、分别排名。
            </span>
            <span className={styles.modeMeta}>
              <span>跳过摄像头</span>
              <span>独立分榜</span>
              <span className={styles.modeGo} aria-hidden="true">
                <ArrowRightIcon />
              </span>
            </span>
          </button>

          <button
            type="button"
            className={styles.modeCard}
            onClick={() => navigate('vision')}
            data-testid="home-mode-vision"
          >
            <span className={styles.modeTop}>
              <span className={styles.modeNo}>03</span>
              <span className={styles.modeIcon}>
                <CameraIcon />
              </span>
            </span>
            <span className={styles.modeName}>
              动作识别测试<em>VISION LAB</em>
            </span>
            <span className={styles.modeDesc}>
              站在摄像头前挥拳、举手、闪身，实时查看姿态骨骼、识别状态、关键点坐标与动作触发次数。
            </span>
            <span className={styles.modeMeta}>
              <span>Pose Landmarker</span>
              <span>本地推理</span>
              <span className={styles.modeGo} aria-hidden="true">
                <ArrowRightIcon />
              </span>
            </span>
          </button>
        </div>
      </section>

      <section className={styles.moves} aria-labelledby="home-moves-title">
        <div className={styles.sectionHead}>
          <div>
            <span className="eyebrow">THREE WEAPONS</span>
            <h2 id="home-moves-title" className={styles.sectionTitle}>
              三招打好一场拳
            </h2>
          </div>
          <p className={styles.sectionNote}>
            动作识别、键盘输入与 AI 共用同一套确定性战斗引擎：出拳有前摇与冷却，一帧识别波动不会重复触发。
          </p>
        </div>
        <div className={styles.moveGrid}>
          <article className={styles.moveCard}>
            <div className={styles.moveTop}>
              <span className={styles.moveIndex}>01</span>
              <span className={styles.moveIcon}>
                <GloveIcon />
              </span>
            </div>
            <h3 className={styles.moveTitle}>左右直拳与勾拳</h3>
            <p className={styles.moveDesc}>
              对着摄像头挥出左手 / 右手直拳（键盘 <kbd>J</kbd> / <kbd>K</kbd>），或屈肘沿水平弧线横摆打出勾拳（键盘{' '}
              <kbd>U</kbd> / <kbd>I</kbd>，伤害 {BOXING_RULES.hook.damage}）。左右手交替命中形成连击，每段伤害
              +5%，封顶 +15%；打断对手前摇触发反击，伤害 ×1.3。
            </p>
            <div className={styles.moveTags}>
              <Badge tone="muted">直拳 {BOXING_RULES.punch.damage}</Badge>
              <Badge tone="muted">勾拳 {BOXING_RULES.hook.damage}</Badge>
              <Badge tone="muted">体力 {BOXING_RULES.punch.staminaCost}</Badge>
              <Badge tone="muted">连击 +15%</Badge>
            </div>
          </article>
          <article className={styles.moveCard}>
            <div className={styles.moveTop}>
              <span className={styles.moveIndex}>02</span>
              <span className={styles.moveIcon}>
                <ShieldIcon />
              </span>
            </div>
            <h3 className={styles.moveTitle}>高位防守</h3>
            <p className={styles.moveDesc}>
              双手举高到脸颊两侧为完整格挡（键盘按住 <kbd>Space</kbd>），伤害降到 15%；单手举高为半格挡（按住{' '}
              <kbd>H</kbd>），伤害减半。体力不足以支付格挡时会被破防眩晕。
            </p>
            <div className={styles.moveTags}>
              <Badge tone="muted">完整格挡 ×0.15</Badge>
              <Badge tone="muted">半格挡 ×0.5</Badge>
              <Badge tone="muted">破防 0.9s</Badge>
            </div>
          </article>
          <article className={styles.moveCard}>
            <div className={styles.moveTop}>
              <span className={styles.moveIndex}>03</span>
              <span className={styles.moveIcon}>
                <MoveIcon />
              </span>
            </div>
            <h3 className={styles.moveTitle}>移动闪避</h3>
            <p className={styles.moveDesc}>
              上身快速向画面左 / 右侧横移再回中（键盘 <kbd>A</kbd> / <kbd>D</kbd>，<kbd>S</kbd>{' '}
              下潜）。出招后 0.04–0.30 秒为无敌窗口，成功躲过攻击额外 +8 分，并让对手露出空档。
            </p>
            <div className={styles.moveTags}>
              <Badge tone="muted">无敌 0.26s</Badge>
              <Badge tone="muted">体力 {BOXING_RULES.dodge.staminaCost}</Badge>
              <Badge tone="muted">闪避 +8</Badge>
            </div>
          </article>
        </div>
      </section>

      <section className={styles.infoGrid}>
        <div className={styles.infoCard}>
          <div className={styles.infoHead}>
            <span className="eyebrow">CONTROLS</span>
            <h3 className={styles.infoTitle}>键盘键位速查</h3>
          </div>
          <ul className={styles.keyList}>
            {KEY_ROWS.map((row) => (
              <li key={row.action} className={styles.keyRow}>
                <span className={styles.keys}>
                  {row.keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </span>
                <span className={styles.keyAction}>{row.action}</span>
                <span className={styles.keyNote}>{row.note}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className={styles.infoSide}>
          <div className={styles.infoCard}>
            <div className={styles.infoHead}>
              <span className="eyebrow">LEADERBOARDS</span>
              <h3 className={styles.infoTitle}>两个分榜，永不混榜</h3>
            </div>
            <div className={styles.boardExplain}>
              <div className={styles.boardRow}>
                <InputBadge mode="camera" compact />
                <p>真实摄像头动作识别完成的对局：出拳、格挡、闪避全部由本地姿态识别驱动，对局中一旦使用键盘就改记键盘分榜。</p>
              </div>
              <div className={styles.boardRow}>
                <InputBadge mode="keyboard" compact />
                <p>键盘对战与键盘备用模式成绩（KEYBOARD ASSIST），按分数独立排名，绝不与 CAMERA 成绩混合。</p>
              </div>
            </div>
          </div>
          <div className={styles.infoCard}>
            <div className={styles.infoHead}>
              <span className="eyebrow">LOCAL FIRST</span>
              <h3 className={styles.infoTitle}>本地识别，隐私留在本机</h3>
            </div>
            <ul className={styles.bulletList}>
              <li>MediaPipe WASM 与动作模型随站点本地部署，运行时只请求本地资源，不依赖境外 CDN。</li>
              <li>摄像头画面仅在本机浏览器中处理，不上传服务器；权限与设备错误都有中文指引。</li>
              <li>动作识别与战斗逻辑解耦：识别事件去抖、冷却后兑换成与键盘同构的输入帧。</li>
            </ul>
          </div>
        </div>
      </section>

      <footer className={styles.footer}>
        <span>REAL BOXING · 视觉对战版 MVP</span>
        <span>推荐 Chrome / Edge 最新稳定版 · 360 极速模式 · 本地开发 localhost / 部署 HTTPS</span>
      </footer>

      {recordsOpen ? <RecordsModal onClose={() => setRecordsOpen(false)} /> : null}
    </ScreenShell>
  );
}
