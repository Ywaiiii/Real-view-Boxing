import { cn } from '../shared/cn';
import styles from './BoxerBackdrop.module.css';

interface BackdropBoxerProps {
  variant: 'red' | 'gold';
  /** 镜像到右侧并延后半个出拳周期，与左侧拳手交替出拳 */
  mirrored?: boolean;
}

function StarSpikes({ color }: { color: string }) {
  return (
    <>
      <polygon
        points="0,-64 10,-14 54,-26 20,4 44,40 6,20 0,66 -8,20 -46,38 -20,2 -54,-22 -10,-14"
        fill={color}
      />
      <polygon
        points="0,-34 6,-8 30,-14 10,2 22,22 4,10 0,36 -4,10 -24,20 -10,0 -28,-12 -6,-8"
        fill="#fff7ec"
      />
    </>
  );
}

function BackdropBoxer({ variant, mirrored = false }: BackdropBoxerProps) {
  const red = variant === 'red';
  const glove = red ? 'url(#rb-bd-glove-red)' : 'url(#rb-bd-glove-gold)';
  const trunks = red ? 'url(#rb-bd-trunks-red)' : 'url(#rb-bd-trunks-gold)';
  const trim = red ? '#efece5' : '#f0cc7e';
  const rim = red ? '#e3262f' : '#d9a441';
  const rearGlove = red ? '#8f1419' : '#8a6620';
  const rearHi = red ? '#ff8b83' : '#ffe3a8';
  const streak = red ? '#ff8378' : '#f6cc78';
  const delay = mirrored ? styles.delay : undefined;

  return (
    <g transform={mirrored ? 'translate(810 632) scale(-1 1)' : 'translate(470 632)'}>
      <ellipse cx="10" cy="6" rx="124" ry="16" fill="#000" opacity="0.6" />
      <g className={cn(styles.lunge, delay)}>
        {/* 远侧腿 */}
        <path
          d="M -12 -112 L -46 -56 L -58 -8"
          fill="none"
          stroke="#14161a"
          strokeWidth="32"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <ellipse cx="-58" cy="-4" rx="34" ry="12" fill="#0b0c0e" />
        {/* 近侧腿 */}
        <path
          d="M 16 -112 L 46 -54 L 56 -8"
          fill="none"
          stroke="#2b2f36"
          strokeWidth="34"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <ellipse cx="46" cy="-4" rx="38" ry="13" fill="#111317" />

        <g className={cn(styles.bob, delay)}>
          {/* 躯干 */}
          <rect x="-48" y="-262" width="98" height="122" rx="32" fill="url(#rb-bd-body)" />
          <path d="M 34 -252 L 46 -248 L 46 -158 L 34 -156 Z" fill={rim} opacity="0.5" />
          {/* 短裤 */}
          <rect x="-44" y="-150" width="88" height="66" rx="18" fill={trunks} />
          <rect x="-44" y="-152" width="88" height="13" rx="6" fill={trim} />
          <rect x="-6" y="-146" width="14" height="58" rx="4" fill="#000" opacity="0.25" />
          {/* 头部 */}
          <circle cx="14" cy="-296" r="33" fill="#3b4048" />
          <path d="M -14 -312 A 34 34 0 0 1 42 -318 L 40 -306 L -12 -300 Z" fill="#1c1f24" opacity="0.9" />
          <rect x="-12" y="-318" width="52" height="10" rx="5" fill={trim} opacity="0.92" />
          <path d="M 44 -292 L 57 -286 L 44 -279 Z" fill="#3b4048" />
          {/* 后手护在脸侧 */}
          <g className={cn(styles.guard, delay)}>
            <path
              d="M -18 -250 L -36 -206 L 4 -260"
              fill="none"
              stroke="#23272e"
              strokeWidth="25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="8" cy="-270" r="22" fill={rearGlove} />
            <circle cx="15" cy="-277" r="7" fill={rearHi} opacity="0.45" />
          </g>
          {/* 前手出拳（纯位移，不依赖 transform-origin） */}
          <g transform="translate(36 -248)">
            <g className={cn(styles.leadArm, delay)}>
              <path
                d="M 0 0 L 26 16 L 44 -16"
                fill="none"
                stroke="#31363e"
                strokeWidth="26"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="52" cy="-24" r="25" fill={glove} />
              <circle cx="61" cy="-33" r="8" fill="#fff3ee" opacity="0.45" />
            </g>
          </g>
        </g>

        {/* 出拳拖影线 */}
        <g className={cn(styles.streaks, delay)} stroke={streak} strokeLinecap="round" fill="none">
          <line x1="118" y1="-290" x2="206" y2="-286" strokeWidth="5" opacity="0.75" />
          <line x1="126" y1="-266" x2="232" y2="-260" strokeWidth="7" />
          <line x1="112" y1="-242" x2="196" y2="-240" strokeWidth="4" opacity="0.65" />
        </g>
      </g>
    </g>
  );
}

/**
 * 首页主视觉背景：两名剪影拳手在探照灯下交替出直拳，含拖影、冲击星与浮尘。
 * 纯 SVG + CSS 动画，不加载任何外部资源；reduceMotion 时由全局样式降级为静态海报。
 */
export function BoxerBackdrop({ className }: { className?: string }) {
  return (
    <div className={cn(styles.scene, className)} aria-hidden="true">
      <svg
        className={styles.svg}
        viewBox="0 0 1280 720"
        preserveAspectRatio="xMidYMid slice"
        focusable="false"
      >
        <defs>
          <radialGradient id="rb-bd-spot" cx="50%" cy="42%" r="58%">
            <stop offset="0%" stopColor="#4a1216" stopOpacity="0.95" />
            <stop offset="46%" stopColor="#1c0c0f" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#060607" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="rb-bd-mat" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1a1c20" />
            <stop offset="55%" stopColor="#101114" />
            <stop offset="100%" stopColor="#070708" />
          </linearGradient>
          <linearGradient id="rb-bd-body" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#20242a" />
            <stop offset="62%" stopColor="#3c424b" />
            <stop offset="100%" stopColor="#565d68" />
          </linearGradient>
          <linearGradient id="rb-bd-glove-red" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ff5a52" />
            <stop offset="55%" stopColor="#d5222b" />
            <stop offset="100%" stopColor="#8a1318" />
          </linearGradient>
          <linearGradient id="rb-bd-glove-gold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#f8d48c" />
            <stop offset="55%" stopColor="#d3a041" />
            <stop offset="100%" stopColor="#8d6a22" />
          </linearGradient>
          <linearGradient id="rb-bd-trunks-red" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#7e1318" />
            <stop offset="100%" stopColor="#d5222b" />
          </linearGradient>
          <linearGradient id="rb-bd-trunks-gold" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#7d5d1f" />
            <stop offset="100%" stopColor="#d3a041" />
          </linearGradient>
        </defs>

        {/* 场馆底色与探照灯光池 */}
        <rect x="0" y="0" width="1280" height="720" fill="#08090b" />
        <ellipse className={styles.spot} cx="640" cy="356" rx="600" ry="330" fill="url(#rb-bd-spot)" />

        {/* 背景围绳 */}
        <g fill="none" strokeLinecap="round">
          <path d="M -20 292 Q 640 322 1300 292" stroke="#e3262f" strokeWidth="6" opacity="0.42" />
          <path d="M -20 330 Q 640 360 1300 330" stroke="#9ba1ab" strokeWidth="5" opacity="0.26" />
          <path d="M -20 368 Q 640 398 1300 368" stroke="#e3262f" strokeWidth="6" opacity="0.34" />
        </g>
        {/* 角柱 */}
        <g>
          <rect x="86" y="238" width="16" height="390" rx="4" fill="#1d2025" />
          <rect x="89" y="238" width="4" height="390" fill="#3a3f47" />
          <rect x="78" y="270" width="32" height="128" rx="8" fill="#a91c22" />
          <rect x="82" y="270" width="8" height="128" rx="4" fill="#ff7b72" opacity="0.4" />
          <rect x="1178" y="238" width="16" height="390" rx="4" fill="#1d2025" />
          <rect x="1181" y="238" width="4" height="390" fill="#3a3f47" />
          <rect x="1170" y="270" width="32" height="128" rx="8" fill="#a57c2b" />
          <rect x="1174" y="270" width="8" height="128" rx="4" fill="#f6cc78" opacity="0.4" />
        </g>

        {/* 拳台地台 */}
        <polygon points="150,446 1130,446 1300,720 0,720" fill="url(#rb-bd-mat)" />
        <line x1="150" y1="446" x2="1130" y2="446" stroke="#3a3f47" strokeWidth="2" opacity="0.7" />
        <ellipse cx="640" cy="636" rx="330" ry="56" fill="#f4f2ed" opacity="0.05" />
        <g opacity="0.13" fill="none" stroke="#f4f2ed">
          <ellipse cx="640" cy="640" rx="176" ry="30" strokeWidth="3" />
          <ellipse cx="640" cy="640" rx="152" ry="25" strokeWidth="2" />
        </g>
        <text
          x="640"
          y="656"
          textAnchor="middle"
          fontFamily="Anton, Impact, sans-serif"
          fontSize="64"
          fill="#f4f2ed"
          opacity="0.08"
        >
          REAL BOXING
        </text>

        <BackdropBoxer variant="red" />
        <BackdropBoxer variant="gold" mirrored />

        {/* 命中冲击星：与各自拳手的出拳周期同步 */}
        <g transform="translate(664 372)">
          <g className={styles.impact}>
            <StarSpikes color="#ff6a5e" />
          </g>
        </g>
        <g transform="translate(616 372)">
          <g className={cn(styles.impact, styles.delay)}>
            <StarSpikes color="#f6cc78" />
          </g>
        </g>

        {/* 空气浮尘 */}
        <g fill="#f4f2ed">
          {[
            [210, 520, 2.4],
            [320, 470, 1.8],
            [420, 560, 2.8],
            [560, 300, 2],
            [640, 520, 1.6],
            [760, 320, 2.6],
            [900, 540, 2.2],
            [1010, 430, 1.8],
            [1090, 560, 2.6],
            [700, 250, 1.5],
          ].map(([x, y, r], index) => (
            <circle
              key={`${x}-${y}`}
              className={styles.dust}
              cx={x}
              cy={y}
              r={r}
              style={{ animationDelay: `${(index * 0.85) % 6}s` }}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}
