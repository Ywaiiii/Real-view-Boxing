import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { InputBadge } from '../components/InputBadge';
import { ScreenShell } from '../components/ScreenShell';
import { TopBar } from '../components/TopBar';
import {
  ArrowRightIcon,
  CameraIcon,
  CheckIcon,
  ClockIcon,
  KeyboardIcon,
  ModeGlyph,
} from '../components/icons';
import { DIFFICULTY_ORDER, DIFFICULTY_PROFILES } from '../game/core/rules';
import type { Difficulty } from '../game/core/types';
import { GAME_MODES, getModeDefinition } from '../game/modes/definitions';
import { cn } from '../shared/cn';
import { useAppStore } from '../store/appStore';
import styles from './ModeSelectPage.module.css';

const DIFFICULTY_TAG: Record<Difficulty, string> = {
  rookie: '入门首选',
  contender: '均衡推荐',
  champion: '极限挑战',
};

export function ModeSelectPage() {
  const navigate = useAppStore((state) => state.navigate);
  const gameMode = useAppStore((state) => state.gameMode);
  const setGameMode = useAppStore((state) => state.setGameMode);
  const difficulty = useAppStore((state) => state.difficulty);
  const setDifficulty = useAppStore((state) => state.setDifficulty);
  const setFightInputMode = useAppStore((state) => state.setFightInputMode);

  const definition = getModeDefinition(gameMode);

  const startWithKeyboard = () => {
    setFightInputMode('keyboard');
    navigate('fight');
  };

  return (
    <ScreenShell
      testId="modes-page"
      topBar={
        <TopBar
          onBack={() => navigate('home')}
          eyebrow="SELECT MODE"
          title="模式选择"
          right={<Badge tone="outline">6 种玩法 · CAMERA + KEYBOARD</Badge>}
        />
      }
    >
      <div className={styles.page}>
        <header className={styles.head}>
          <span className="eyebrow">SELECT YOUR FIGHT</span>
          <h1 className={styles.title}>选择游戏模式</h1>
          <p className={styles.subtitle}>
            六种模式覆盖对战、训练、防守、连击、生存与节奏：点击卡片查看玩法介绍与计分规则，再决定以哪种方式开战。开启摄像头后，挥拳、举拳格挡、上身闪避由本地动作识别实时驱动，成绩记入{' '}
            <strong>CAMERA</strong> 分榜；跳过摄像头或在对局中按键盘则标记为{' '}
            <strong>KEYBOARD ASSIST</strong>，两个分榜分开存储、分别排名。
          </p>
        </header>

        <section className={styles.cardsGrid} aria-label="游戏模式卡片">
          {GAME_MODES.map((mode) => {
            const selected = mode.id === definition.id;
            return (
              <button
                key={mode.id}
                type="button"
                className={cn(styles.card, selected && styles.cardSelected)}
                data-testid={`mode-card-${mode.id}`}
                data-accent={mode.accent}
                data-selected={selected ? 'true' : 'false'}
                aria-pressed={selected}
                onClick={() => setGameMode(mode.id)}
              >
                <span className={styles.cardTop}>
                  <span className={styles.cardIcon} aria-hidden="true">
                    <ModeGlyph icon={mode.icon} />
                  </span>
                  <span className={styles.cardBadge} data-tier={mode.badge}>
                    {mode.badge}
                  </span>
                  <span className={styles.cardNo}>{String(mode.order).padStart(2, '0')}</span>
                </span>
                <span className={styles.cardNameRow}>
                  <span className={styles.cardName}>{mode.name}</span>
                  <span className={styles.cardEn}>{mode.englishName}</span>
                </span>
                <span className={styles.cardTagline}>{mode.tagline}</span>
                <span className={styles.cardFacts}>
                  {mode.facts.map((fact) => (
                    <span key={fact} className={styles.cardFact}>
                      {fact}
                    </span>
                  ))}
                </span>
                <span className={styles.cardFoot}>
                  <span className={styles.cardDuration}>
                    <ClockIcon />
                    {mode.durationLabel}
                  </span>
                  <span className={styles.cardCheck} aria-hidden="true">
                    <CheckIcon />
                  </span>
                </span>
              </button>
            );
          })}
        </section>

        <article
          className={styles.detail}
          data-testid="mode-detail"
          data-mode={definition.id}
          data-accent={definition.accent}
          aria-label={`${definition.name} 玩法介绍`}
        >
          <div className={styles.detailHead}>
            <span className={styles.detailIcon} aria-hidden="true">
              <ModeGlyph icon={definition.icon} />
            </span>
            <div className={styles.detailTitles}>
              <span className={styles.detailKicker}>
                MODE {String(definition.order).padStart(2, '0')} · {definition.englishName}
              </span>
              <h2 className={styles.detailName}>
                {definition.name}
                <span>{definition.englishName}</span>
              </h2>
            </div>
            <div className={styles.detailMeta}>
              <span
                className={styles.detailBadge}
                data-tier={definition.badge}
                data-testid="mode-detail-badge"
              >
                {definition.badge === 'CORE' ? 'CORE · 核心玩法' : 'EXTENDED · 扩展玩法'}
              </span>
              <span className={styles.detailDuration}>
                <ClockIcon />
                {definition.durationLabel}
              </span>
            </div>
          </div>

          <p className={styles.detailDesc}>{definition.description}</p>

          <dl className={styles.ruleGrid} data-testid="mode-detail-rules">
            {definition.rules.map((rule) => (
              <div key={rule.label} className={styles.ruleItem}>
                <dt>{rule.label}</dt>
                <dd>{rule.value}</dd>
              </div>
            ))}
          </dl>

          {definition.usesDifficulty ? (
            <section className={styles.diffBlock} aria-label="对手难度">
              <div className={styles.blockHead}>
                <span className={styles.blockTitle}>选择对手强度</span>
                <span className={styles.blockNote}>
                  AI 前摇、进攻节奏与防守倾向随难度变化
                </span>
              </div>
              <div className={styles.diffList} role="radiogroup" aria-label="对手难度">
                {DIFFICULTY_ORDER.map((id) => {
                  const profile = DIFFICULTY_PROFILES[id];
                  const selected = difficulty === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-testid={`difficulty-${id}`}
                      className={cn(styles.diffCard, selected && styles.diffSelected)}
                      onClick={() => setDifficulty(id)}
                    >
                      <span className={styles.diffTop}>
                        <span className={styles.diffLabel}>{profile.label}</span>
                        <span className={styles.diffEn}>{profile.englishLabel}</span>
                        <span className={styles.diffTag}>{DIFFICULTY_TAG[id]}</span>
                        <span className={styles.diffCheck} aria-hidden="true">
                          <CheckIcon />
                        </span>
                      </span>
                      <span className={styles.diffOpponent}>
                        <span className={styles.opponentName}>{profile.opponentName}</span>
                        <span className={styles.opponentTagline}>{profile.opponentTagline}</span>
                      </span>
                      <span className={styles.diffStats}>
                        <span>
                          <small>攻击前摇</small>
                          <b>{profile.windupMs}ms</b>
                        </span>
                        <span>
                          <small>进攻间隔</small>
                          <b>
                            {(profile.attackIntervalMs[0] / 1000).toFixed(1)}–
                            {(profile.attackIntervalMs[1] / 1000).toFixed(1)}s
                          </b>
                        </span>
                        <span>
                          <small>连击上限</small>
                          <b>{profile.maxCombo} 拳</b>
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : (
            <p className={styles.fixedNote} data-testid="mode-difficulty-note">
              本模式使用固定计时与判定规则，不受 AI 难度影响；成绩照常计入当前输入模式的分榜。
            </p>
          )}

          <div className={styles.hintCols}>
            <div className={styles.hintCol}>
              <span className={styles.hintHead}>
                <InputBadge mode="camera" compact />
                <span>动作识别提示</span>
              </span>
              <div className={styles.hintList}>
                {definition.cameraHints.map((hint) => (
                  <span key={hint.label} className={styles.hintChip}>
                    {hint.keys ? (
                      <span className={styles.hintKeys}>
                        {hint.keys.map((key) => (
                          <kbd key={key}>{key}</kbd>
                        ))}
                      </span>
                    ) : null}
                    {hint.label}
                  </span>
                ))}
              </div>
            </div>
            <div className={styles.hintCol}>
              <span className={styles.hintHead}>
                <InputBadge mode="keyboard" compact />
                <span>键盘备用提示</span>
              </span>
              <div className={styles.hintList}>
                {definition.keyboardHints.map((hint) => (
                  <span key={hint.label} className={styles.hintChip}>
                    {hint.keys ? (
                      <span className={styles.hintKeys}>
                        {hint.keys.map((key) => (
                          <kbd key={key}>{key}</kbd>
                        ))}
                      </span>
                    ) : null}
                    {hint.label}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </article>

        <div className={styles.actionBar}>
          <div className={styles.actionInfo}>
            <span className={styles.actionBadges}>
              <span className={styles.actionMode}>
                当前模式
                <strong>
                  {definition.name} · {definition.englishName}
                </strong>
              </span>
            </span>
            <p>
              选择“配置摄像头并继续”：开启摄像头、加载本地动作模型后，以真实视觉动作识别（
              <strong>CAMERA</strong>{' '}
              分榜）开始「{definition.name}」，无法使用摄像头时页面会提供键盘备用入口。选择“跳过摄像头，键盘开战”或在对局中按任意键盘战斗键，本局成绩标记为{' '}
              <strong>KEYBOARD ASSIST</strong>，与 CAMERA 分榜分开存储、分别排名。
            </p>
          </div>
          <div className={styles.actionButtons}>
            <Button
              variant="secondary"
              size="lg"
              icon={<KeyboardIcon />}
              onClick={startWithKeyboard}
              data-testid="mode-keyboard-button"
            >
              跳过摄像头，键盘开战
            </Button>
            <Button
              size="lg"
              icon={<CameraIcon />}
              trailing={<ArrowRightIcon />}
              onClick={() => navigate('cameraSetup')}
              data-testid="mode-camera-button"
            >
              配置摄像头并继续
            </Button>
          </div>
        </div>
      </div>
    </ScreenShell>
  );
}
