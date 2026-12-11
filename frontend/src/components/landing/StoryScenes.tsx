import { useId } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { MONO_PALETTE, type StorySceneKey } from './storySceneData'

const M = MONO_PALETTE
const VIEW_CONFIG = { once: true, amount: 0.35 } as const

function useCutoutFilterId(suffix: string): string {
  const reactId = useId().replace(/:/g, '')
  return `mono-cutout-${suffix}-${reactId}`
}

function CutoutShadowFilter({ id }: { id: string }) {
  return (
    <defs>
      <filter id={id} x="-15%" y="-15%" width="140%" height="145%">
        <feDropShadow
          dx="2.5"
          dy="4.5"
          stdDeviation="3"
          floodColor={M.ink}
          floodOpacity="0.14"
        />
      </filter>
    </defs>
  )
}

/** Shared neighborhood house silhouette reused between Scene 1 (outage) and Scene 6 (restored). */
function StreetHouse({
  x,
  y,
  w,
  h,
  roofFill,
  wallFill,
  windowLit,
  tilt,
  filterId,
  doorLit = false,
  animateWindow = false,
}: {
  x: number
  y: number
  w: number
  h: number
  roofFill: string
  wallFill: string
  windowLit: boolean
  tilt: number
  filterId: string
  doorLit?: boolean
  animateWindow?: boolean
}) {
  const reduceMotion = useReducedMotion()
  const cx = x + w / 2
  const roofH = Math.round(h * 0.44)
  const bodyTop = y + roofH
  const bodyH = h - roofH
  const winW = Math.round(w * 0.36)
  const winH = Math.round(bodyH * 0.38)
  const winX = x + Math.round((w - winW) / 2)
  const winY = bodyTop + Math.round(bodyH * 0.16)

  return (
    <g transform={`rotate(${tilt} ${cx} ${y + h / 2})`} filter={`url(#${filterId})`}>
      <rect
        x={x}
        y={bodyTop}
        width={w}
        height={bodyH}
        rx="4"
        fill={wallFill}
        stroke={M.ink}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <polygon
        points={`${x - 6},${bodyTop + 2} ${cx},${y} ${x + w + 6},${bodyTop + 2}`}
        fill={roofFill}
        stroke={M.ink}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {animateWindow && windowLit && !reduceMotion ? (
        <motion.rect
          x={winX}
          y={winY}
          width={winW}
          height={winH}
          rx="3"
          fill={M.paper}
          stroke={M.ink}
          strokeWidth="2.2"
          initial={{ fill: M.hairline, opacity: 0.4 }}
          whileInView={{ fill: M.paper, opacity: 1 }}
          viewport={VIEW_CONFIG}
          transition={{ duration: 0.45, delay: 0.12 }}
        />
      ) : (
        <rect
          x={winX}
          y={winY}
          width={winW}
          height={winH}
          rx="3"
          fill={windowLit ? M.paper : M.muted}
          fillOpacity={windowLit ? 1 : 0.4}
          stroke={M.ink}
          strokeWidth="2.2"
        />
      )}
      {windowLit && (
        <>
          <line x1={cx - 8} y1={winY - 6} x2={cx - 12} y2={winY - 11} stroke={M.ink} strokeWidth="1.6" strokeLinecap="round" />
          <line x1={cx} y1={winY - 7} x2={cx} y2={winY - 13} stroke={M.ink} strokeWidth="1.6" strokeLinecap="round" />
          <line x1={cx + 8} y1={winY - 6} x2={cx + 12} y2={winY - 11} stroke={M.ink} strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}
      <line x1={cx} y1={winY} x2={cx} y2={winY + winH} stroke={M.ink} strokeWidth="1.6" />
      <line x1={winX} y1={winY + winH / 2} x2={winX + winW} y2={winY + winH / 2} stroke={M.ink} strokeWidth="1.6" />
      <rect
        x={cx - 7}
        y={y + h - 18}
        width={14}
        height={18}
        rx="2"
        fill={doorLit ? M.paper : M.hairline}
        stroke={M.ink}
        strokeWidth="1.8"
      />
    </g>
  )
}

/** Shared monochrome hand-drawn round character with antenna, ear, tray, and ink face. */
function DrawnCharacter({
  cx,
  cy,
  lookDx = 3,
  lookDy = 0,
  tilt = 0,
  trayItem,
  filterId,
  holdingCard = false,
}: {
  cx: number
  cy: number
  lookDx?: number
  lookDy?: number
  tilt?: number
  trayItem?: React.ReactNode
  filterId: string
  holdingCard?: boolean
}) {
  return (
    <g transform={`translate(${cx} ${cy}) rotate(${tilt})`} filter={`url(#${filterId})`}>
      <line x1="0" y1="-34" x2="-3" y2="-54" stroke={M.ink} strokeWidth="3" strokeLinecap="round" />
      <circle cx="-4" cy="-58" r="7" fill={M.paper} stroke={M.ink} strokeWidth="2.4" />

      {/* Curved ear cutout catching spoken words */}
      <path
        d="M -32 -12 C -46 -18, -48 10, -32 8 Z"
        fill={M.wash}
        stroke={M.ink}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M -34 -5 C -40 -7, -40 4, -34 3"
        fill="none"
        stroke={M.ink}
        strokeWidth="1.8"
        strokeLinecap="round"
      />

      {/* Round ink body */}
      <circle cx="0" cy="0" r="35" fill={M.ink} stroke={M.ink} strokeWidth="2.5" />

      {/* Paper pocket badge */}
      <path
        d="M -13 15 L 13 15 L 11 26 Q 0 30 -11 26 Z"
        fill={M.wash}
        stroke={M.paper}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />

      {/* Hand-drawn eyes & smile */}
      <circle cx={-10 + lookDx * 0.4} cy={-9 + lookDy * 0.4} r="6.5" fill={M.paper} />
      <circle cx={11 + lookDx * 0.4} cy={-9 + lookDy * 0.4} r="6.5" fill={M.paper} />
      <circle cx={-10 + lookDx} cy={-9 + lookDy} r="3" fill={M.ink} />
      <circle cx={11 + lookDx} cy={-9 + lookDy} r="3" fill={M.ink} />
      <path
        d="M -7 4 Q 0.5 10 8 4"
        fill="none"
        stroke={M.paper}
        strokeWidth="2.6"
        strokeLinecap="round"
      />

      {/* Serving tray arm */}
      <path
        d={holdingCard ? 'M 28 2 L 50 -10' : 'M 28 6 L 52 10'}
        stroke={M.ink}
        strokeWidth="4"
        strokeLinecap="round"
      />
      <g transform={holdingCard ? 'translate(54, -12) rotate(-6)' : 'translate(54, 10) rotate(2)'}>
        <ellipse cx="0" cy="0" rx="18" ry="5" fill={M.paper} stroke={M.ink} strokeWidth="2.2" />
        {trayItem}
      </g>
    </g>
  )
}

/**
 * Beat 1: Lights go out.
 * Neighbours glow crisp white while your middle house stays dark under an off bulb.
 */
export function SceneBlackout({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s1')
  const reduceMotion = useReducedMotion()

  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of one dark house between four lit neighbours, with a bulb switched off above."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      <rect x="8" y="8" width="404" height="254" rx="22" fill={M.paper} stroke={M.ink} strokeWidth="2.4" />

      <g transform="rotate(-2 92 48)" filter={`url(#${fId})`}>
        <rect x="44" y="34" width="84" height="24" rx="12" fill={M.wash} stroke={M.ink} strokeWidth="2" />
      </g>
      <g transform="rotate(3 330 56)" filter={`url(#${fId})`}>
        <rect x="292" y="42" width="76" height="22" rx="11" fill={M.wash} stroke={M.ink} strokeWidth="2" />
      </g>

      <g transform="rotate(-0.8 210 228)" filter={`url(#${fId})`}>
        <rect x="24" y="216" width="372" height="22" rx="8" fill={M.wash} stroke={M.ink} strokeWidth="2.2" />
      </g>

      <StreetHouse x={34} y={136} w={60} h={82} roofFill={M.ink} wallFill={M.wash} windowLit={true} tilt={-2} filterId={fId} animateWindow />
      <StreetHouse x={102} y={140} w={58} h={78} roofFill={M.hairline} wallFill={M.wash} windowLit={true} tilt={1.5} filterId={fId} animateWindow />
      <StreetHouse x={260} y={138} w={58} h={80} roofFill={M.hairline} wallFill={M.wash} windowLit={true} tilt={-1.5} filterId={fId} animateWindow />
      <StreetHouse x={326} y={134} w={60} h={84} roofFill={M.ink} wallFill={M.wash} windowLit={true} tilt={2} filterId={fId} animateWindow />

      {/* Center house without power */}
      <StreetHouse x={170} y={124} w={78} h={96} roofFill={M.ink} wallFill={M.muted} windowLit={false} tilt={-1} filterId={fId} />

      {/* Bulb clicked off above center house */}
      <g transform="translate(209 68)" filter={`url(#${fId})`}>
        <motion.g
          initial={reduceMotion ? { rotate: 7 } : { rotate: 0, y: -6 }}
          whileInView={{ rotate: 7, y: 0 }}
          viewport={VIEW_CONFIG}
          transition={{ duration: 0.45 }}
        >
          <circle cx="0" cy="0" r="24" fill={M.wash} stroke={M.ink} strokeWidth="2.5" />
          <rect x="-9" y="19" width="18" height="12" rx="3" fill={M.ink} />
          <path d="M -6 17 L -6 2 L -2 -2 M 6 17 L 6 2 L 3 5" fill="none" stroke={M.ink} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="17" cy="-16" r="8" fill={M.ink} />
          <line x1="14" y1="-19" x2="20" y2="-13" stroke={M.paper} strokeWidth="2" strokeLinecap="round" />
          <line x1="20" y1="-19" x2="14" y2="-13" stroke={M.paper} strokeWidth="2" strokeLinecap="round" />
        </motion.g>
      </g>

      <circle cx="209" cy="24" r="5" fill={M.ink} />
    </svg>
  )
}

/**
 * Beat 2: Asking around.
 * Group chat half-answers and a torn paper scrap with no proof of work.
 */
export function SceneGroupChat({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s2')
  const reduceMotion = useReducedMotion()

  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of a phone with unanswered group messages and a torn paper scrap holding a scribbled phone number."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      <rect x="8" y="8" width="404" height="254" rx="22" fill={M.paper} stroke={M.ink} strokeWidth="2.4" />

      <g transform="translate(152 135) rotate(-3.5)" filter={`url(#${fId})`}>
        <rect x="-78" y="-108" width="156" height="216" rx="22" fill={M.paper} stroke={M.ink} strokeWidth="2.8" />
        <line x1="-22" y1="-94" x2="22" y2="-94" stroke={M.ink} strokeWidth="3" strokeLinecap="round" />
        <rect x="-64" y="-82" width="128" height="172" rx="12" fill={M.wash} stroke={M.ink} strokeWidth="2" />

        <g transform="translate(8 -58) rotate(1.5)">
          <rect x="-42" y="-16" width="84" height="30" rx="10" fill={M.ink} />
          <line x1="-28" y1="-5" x2="26" y2="-5" stroke={M.paper} strokeWidth="2.5" strokeLinecap="round" />
          <line x1="-28" y1="4" x2="10" y2="4" stroke={M.hairline} strokeWidth="2.5" strokeLinecap="round" />
        </g>

        <g transform="translate(-8 -12) rotate(-2)">
          <rect x="-46" y="-16" width="92" height="32" rx="10" fill={M.paper} stroke={M.ink} strokeWidth="2" />
          <circle cx="-30" cy="0" r="8" fill={M.hairline} stroke={M.ink} strokeWidth="1.8" />
          <line x1="-15" y1="-4" x2="34" y2="-4" stroke={M.ink} strokeWidth="2.3" strokeLinecap="round" />
          <line x1="-15" y1="5" x2="14" y2="5" stroke={M.muted} strokeWidth="2.3" strokeLinecap="round" />
        </g>

        <g transform="translate(-4 36) rotate(1)">
          <motion.g
            initial={reduceMotion ? undefined : { opacity: 0.25 }}
            whileInView={reduceMotion ? undefined : { opacity: 1 }}
            viewport={VIEW_CONFIG}
            transition={{ duration: 0.4, delay: 0.12 }}
          >
            <rect x="-48" y="-18" width="96" height="38" rx="10" fill={M.paper} stroke={M.ink} strokeWidth="2" />
            <circle cx="-28" cy="1" r="10" fill={M.wash} stroke={M.ink} strokeWidth="1.8" strokeDasharray="3 3" />
            <line x1="-10" y1="-4" x2="36" y2="-4" stroke={M.muted} strokeWidth="2.3" strokeLinecap="round" />
            <text x="-10" y="10" fill={M.ink} fontSize="11" fontWeight="700" fontFamily="monospace">
              ? ? ?
            </text>
          </motion.g>
        </g>
      </g>

      <g transform="translate(292 152) rotate(6)" filter={`url(#${fId})`}>
        <motion.g
          initial={reduceMotion ? undefined : { y: 12, opacity: 0.4 }}
          whileInView={reduceMotion ? undefined : { y: 0, opacity: 1 }}
          viewport={VIEW_CONFIG}
          transition={{ duration: 0.48 }}
        >
          <path
            d="M -72 -58 L 72 -58 L 72 48 L 52 38 L 32 50 L 12 38 L -8 50 L -28 38 L -48 50 L -72 40 Z"
            fill={M.paper}
            stroke={M.ink}
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <rect x="-24" y="-68" width="48" height="16" rx="2" fill={M.hairline} stroke={M.ink} strokeWidth="2" transform="rotate(-5)" />

          <rect x="-54" y="-38" width="38" height="38" rx="6" fill={M.wash} stroke={M.ink} strokeWidth="2" strokeDasharray="4 3" />
          <line x1="-42" y1="-26" x2="-28" y2="-12" stroke={M.ink} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="-28" y1="-26" x2="-42" y2="-12" stroke={M.ink} strokeWidth="2.4" strokeLinecap="round" />

          <text x="-6" y="-22" fill={M.ink} fontSize="12" fontWeight="800" fontFamily="monospace">
            EMEKA?
          </text>
          <text x="-6" y="-5" fill={M.ink} fontSize="11" fontWeight="700" fontFamily="monospace">
            0803-???
          </text>
          <line x1="-54" y1="16" x2="54" y2="16" stroke={M.muted} strokeWidth="2.2" strokeDasharray="5 4" strokeLinecap="round" />
          <text x="-54" y="32" fill={M.muted} fontSize="10" fontWeight="700">
            NO PROOF OF WORK
          </text>
        </motion.g>
      </g>
    </svg>
  )
}

/**
 * Beat 3: Say what happened.
 * Spoken words type into a speech bubble as Gigr turns toward your street map.
 */
export function SceneSpeakToAgent({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s3')
  const reduceMotion = useReducedMotion()

  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of a person speaking into the round monochrome Gigr helper as it turns toward a folded street map."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      <rect x="8" y="8" width="404" height="254" rx="22" fill={M.paper} stroke={M.ink} strokeWidth="2.4" />

      <g transform="rotate(0.6 210 226)" filter={`url(#${fId})`}>
        <rect x="30" y="216" width="360" height="16" rx="8" fill={M.wash} stroke={M.ink} strokeWidth="2" />
      </g>

      <g transform="translate(68 158) rotate(-2)" filter={`url(#${fId})`}>
        <path
          d="M -28 58 C -28 18, 28 18, 28 58 Z"
          fill={M.ink}
          stroke={M.ink}
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        <circle cx="0" cy="-2" r="22" fill={M.paper} stroke={M.ink} strokeWidth="2.5" />
        <path d="M -20 -8 C -18 -28, 18 -26, 20 -6 C 10 -14, -8 -14, -20 -8 Z" fill={M.ink} />
        <circle cx="9" cy="-2" r="2.5" fill={M.ink} />
        <ellipse cx="11" cy="9" rx="4" ry="3" fill={M.ink} />
      </g>

      {/* Speech bubble with lines drawing themselves */}
      <g transform="translate(132 76) rotate(-2.5)" filter={`url(#${fId})`}>
        <motion.g
          initial={reduceMotion ? undefined : { scale: 0.9, opacity: 0.35 }}
          whileInView={reduceMotion ? undefined : { scale: 1, opacity: 1 }}
          viewport={VIEW_CONFIG}
          transition={{ duration: 0.42 }}
        >
          <path
            d="M -56 -26 L 46 -26 Q 56 -26 56 -16 L 56 16 Q 56 26 46 26 L -18 26 L -34 40 L -32 26 L -56 26 Q -66 26 -66 16 L -66 -16 Q -66 -26 -56 -26 Z"
            fill={M.paper}
            stroke={M.ink}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <line x1="-46" y1="0" x2="-46" y2="0" stroke={M.ink} strokeWidth="4" strokeLinecap="round" />
          <line x1="-38" y1="-8" x2="-38" y2="8" stroke={M.ink} strokeWidth="3.5" strokeLinecap="round" />
          <line x1="-29" y1="-13" x2="-29" y2="13" stroke={M.ink} strokeWidth="3.5" strokeLinecap="round" />
          <line x1="-20" y1="-6" x2="-20" y2="6" stroke={M.ink} strokeWidth="3.5" strokeLinecap="round" />
          <motion.path
            d="M -6 -4 L 36 -4"
            stroke={M.ink}
            strokeWidth="2.6"
            strokeLinecap="round"
            initial={reduceMotion ? undefined : { pathLength: 0 }}
            whileInView={reduceMotion ? undefined : { pathLength: 1 }}
            viewport={VIEW_CONFIG}
            transition={{ duration: 0.42, delay: 0.12 }}
          />
          <motion.path
            d="M -6 6 L 22 6"
            stroke={M.muted}
            strokeWidth="2.6"
            strokeLinecap="round"
            initial={reduceMotion ? undefined : { pathLength: 0 }}
            whileInView={reduceMotion ? undefined : { pathLength: 1 }}
            viewport={VIEW_CONFIG}
            transition={{ duration: 0.35, delay: 0.25 }}
          />
        </motion.g>
      </g>

      <path
        d="M 148 124 Q 166 138 182 142"
        fill="none"
        stroke={M.ink}
        strokeWidth="2.4"
        strokeDasharray="5 5"
        strokeLinecap="round"
      />

      <motion.g
        initial={reduceMotion ? undefined : { rotate: -3 }}
        whileInView={reduceMotion ? undefined : { rotate: 0 }}
        viewport={VIEW_CONFIG}
        transition={{ duration: 0.45 }}
      >
        <DrawnCharacter
          cx={224}
          cy={170}
          lookDx={4.5}
          lookDy={-1}
          tilt={2}
          filterId={fId}
          trayItem={<circle cx="0" cy="-4" r="3" fill={M.ink} />}
        />
      </motion.g>

      <g transform="translate(346 142) rotate(4)" filter={`url(#${fId})`}>
        <polygon points="-44,-54 -14,-62 16,-54 46,-62 46,50 16,58 -14,50 -44,58" fill={M.wash} stroke={M.ink} strokeWidth="2.5" strokeLinejoin="round" />
        <line x1="-14" y1="-62" x2="-14" y2="50" stroke={M.ink} strokeWidth="1.8" strokeDasharray="4 3" />
        <line x1="16" y1="-54" x2="16" y2="58" stroke={M.ink} strokeWidth="1.8" strokeDasharray="4 3" />
        <path d="M -32 28 Q 0 12 10 -12 T 34 -28" fill="none" stroke={M.ink} strokeWidth="3" strokeLinecap="round" />
        <circle cx="14" cy="-16" r="8" fill={M.ink} />
        <circle cx="14" cy="-16" r="3" fill={M.paper} />
      </g>
    </svg>
  )
}

/**
 * Beat 4: Checking your street.
 * Area ring and nearby pin pulse cleanly while distant pins stay dimmed.
 */
export function SceneLooksAround({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s4')
  const reduceMotion = useReducedMotion()

  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of Gigr searching inside a circular neighbourhood map where one nearby pin pulses while outside pins stay dim."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      <rect x="8" y="8" width="404" height="254" rx="22" fill={M.paper} stroke={M.ink} strokeWidth="2.4" />

      <g transform="translate(216 154) rotate(-1.8)" filter={`url(#${fId})`}>
        <rect x="-162" y="-82" width="324" height="168" rx="14" fill={M.paper} stroke={M.ink} strokeWidth="2.5" />
        <path d="M -150 28 L 150 -24" stroke={M.wash} strokeWidth="12" strokeLinecap="round" />
        <path d="M -42 -74 L -12 78" stroke={M.wash} strokeWidth="10" strokeLinecap="round" />
        <path d="M 64 -74 L 94 78" stroke={M.wash} strokeWidth="8" strokeLinecap="round" />

        <motion.circle
          cx="-10"
          cy="6"
          r="66"
          fill={M.ink}
          fillOpacity="0.04"
          stroke={M.ink}
          strokeWidth="2.2"
          strokeDasharray="7 5"
          initial={reduceMotion ? undefined : { scale: 0.85, opacity: 0.2 }}
          whileInView={reduceMotion ? undefined : { scale: 1, opacity: 1 }}
          viewport={VIEW_CONFIG}
          transition={{ duration: 0.5 }}
        />

        {/* Viewer's center dot pulsing */}
        <circle cx="-10" cy="6" r="10" fill={M.ink} />
        <motion.circle
          cx="-10"
          cy="6"
          r="4"
          fill={M.paper}
          initial={reduceMotion ? undefined : { scale: 0.6 }}
          whileInView={reduceMotion ? undefined : { scale: 1 }}
          viewport={VIEW_CONFIG}
          transition={{ duration: 0.45 }}
        />

        {[
          { x: -124, y: -38 },
          { x: -116, y: 48 },
          { x: 118, y: -44 },
          { x: 122, y: 46 },
        ].map((p, idx) => (
          <g key={idx} transform={`translate(${p.x} ${p.y})`} opacity="0.45">
            <path
              d="M 0 0 C -9 -10, -10 -22, 0 -22 C 10 -22, 9 -10, 0 0 Z"
              fill={M.hairline}
              stroke={M.muted}
              strokeWidth="1.8"
            />
          </g>
        ))}

        {/* Nearby chosen pin */}
        <g transform="translate(26 -14)">
          <motion.g
            initial={reduceMotion ? undefined : { scale: 0.8, y: -6 }}
            whileInView={reduceMotion ? undefined : { scale: 1, y: 0 }}
            viewport={VIEW_CONFIG}
            transition={{ duration: 0.48, delay: 0.1 }}
          >
            <circle cx="0" cy="-14" r="22" fill={M.wash} stroke={M.ink} strokeWidth="1.5" strokeDasharray="3 3" />
            <path
              d="M 0 4 C -13 -12, -14 -30, 0 -30 C 14 -30, 13 -12, 0 4 Z"
              fill={M.ink}
            />
            <circle cx="0" cy="-17" r="5" fill={M.paper} />
          </motion.g>
        </g>
      </g>

      <g transform="translate(116 94)">
        <DrawnCharacter
          cx={0}
          cy={0}
          lookDx={4}
          lookDy={3}
          tilt={5}
          filterId={fId}
          trayItem={<rect x="-6" y="-6" width="12" height="5" rx="2" fill={M.ink} />}
        />
        <line x1="38" y1="18" x2="112" y2="32" stroke={M.ink} strokeWidth="2" strokeDasharray="4 4" strokeLinecap="round" />
      </g>
    </svg>
  )
}

/**
 * Beat 5: Asking you first.
 * Hand slides in to press Yes, and the checkmark draws in.
 */
export function SceneAsksPermission({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s5')
  const reduceMotion = useReducedMotion()

  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of Gigr holding up an approval card while a human hand presses Yes."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      <rect x="8" y="8" width="404" height="254" rx="22" fill={M.paper} stroke={M.ink} strokeWidth="2.4" />

      <DrawnCharacter cx={96} cy={158} lookDx={4} lookDy={-2} tilt={-2} holdingCard filterId={fId} />

      <g transform="translate(226 122) rotate(-2.5)" filter={`url(#${fId})`}>
        <rect x="-74" y="-82" width="148" height="164" rx="14" fill={M.paper} stroke={M.ink} strokeWidth="2.8" />
        <circle cx="-54" cy="-62" r="7" fill={M.ink} />
        <line x1="-36" y1="-62" x2="48" y2="-62" stroke={M.ink} strokeWidth="3.2" strokeLinecap="round" />
        <line x1="-54" y1="-40" x2="36" y2="-40" stroke={M.muted} strokeWidth="2.6" strokeLinecap="round" />
        <line x1="-54" y1="-22" x2="54" y2="-22" stroke={M.muted} strokeWidth="2.6" strokeLinecap="round" />

        <rect x="-54" y="-4" width="108" height="26" rx="8" fill={M.wash} stroke={M.ink} strokeWidth="2" />
        <line x1="-40" y1="9" x2="26" y2="9" stroke={M.ink} strokeWidth="2.8" strokeLinecap="round" />

        {/* Monochrome Yes button with animated checkmark */}
        <rect x="-54" y="34" width="66" height="32" rx="9" fill={M.ink} />
        <motion.path
          d="M -31 50 L -23 57 L -9 43"
          fill="none"
          stroke={M.paper}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={reduceMotion ? undefined : { pathLength: 0 }}
          whileInView={reduceMotion ? undefined : { pathLength: 1 }}
          viewport={VIEW_CONFIG}
          transition={{ duration: 0.42, delay: 0.18 }}
        />
        <rect x="20" y="34" width="34" height="32" rx="9" fill={M.wash} stroke={M.ink} strokeWidth="2" />
        <line x1="31" y1="44" x2="43" y2="56" stroke={M.ink} strokeWidth="2.2" strokeLinecap="round" />
        <line x1="43" y1="44" x2="31" y2="56" stroke={M.ink} strokeWidth="2.2" strokeLinecap="round" />
      </g>

      {/* Human hand sliding inward to tap Yes */}
      <g transform="translate(324 198) rotate(-8)" filter={`url(#${fId})`}>
        <motion.g
          initial={reduceMotion ? undefined : { x: 24, opacity: 0.35 }}
          whileInView={reduceMotion ? undefined : { x: 0, opacity: 1 }}
          viewport={VIEW_CONFIG}
          transition={{ duration: 0.45 }}
        >
          <rect x="18" y="8" width="68" height="44" rx="10" fill={M.ink} />
          <path
            d="M 24 10 L -14 -8 L -80 -28 C -88 -31, -91 -19, -82 -15 L -24 7 L -26 24 C -26 36, -12 44, 24 42 Z"
            fill={M.paper}
            stroke={M.ink}
            strokeWidth="2.6"
            strokeLinejoin="round"
          />
          <line x1="-88" y1="-2" x2="-98" y2="5" stroke={M.ink} strokeWidth="2.6" strokeLinecap="round" />
          <line x1="-74" y1="6" x2="-78" y2="16" stroke={M.ink} strokeWidth="2.6" strokeLinecap="round" />
          <line x1="-94" y1="-28" x2="-104" y2="-33" stroke={M.ink} strokeWidth="2.6" strokeLinecap="round" />
        </motion.g>
      </g>
    </svg>
  )
}

/**
 * Beat 6: Lights back on.
 * Restored house windows glow bright alongside the electrician van and receipt tick.
 */
export function SceneLightsOnPaid({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s6')
  const reduceMotion = useReducedMotion()

  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of the restored house lit up, with a service van outside and a ticked receipt."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      <rect x="8" y="8" width="404" height="254" rx="22" fill={M.paper} stroke={M.ink} strokeWidth="2.4" />

      <circle cx="118" cy="146" r="76" fill={M.wash} />

      <g transform="rotate(-0.6 210 226)" filter={`url(#${fId})`}>
        <rect x="24" y="216" width="372" height="22" rx="8" fill={M.wash} stroke={M.ink} strokeWidth="2.2" />
      </g>

      <StreetHouse
        x={68}
        y={104}
        w={96}
        h={114}
        roofFill={M.ink}
        wallFill={M.paper}
        windowLit={true}
        tilt={-1.2}
        filterId={fId}
        doorLit={true}
        animateWindow
      />

      {/* Service van pulling up outside */}
      <g transform="translate(232 184) rotate(1.5)" filter={`url(#${fId})`}>
        <motion.g
          initial={reduceMotion ? undefined : { x: 18, opacity: 0.45 }}
          whileInView={reduceMotion ? undefined : { x: 0, opacity: 1 }}
          viewport={VIEW_CONFIG}
          transition={{ duration: 0.48 }}
        >
          <line x1="-42" y1="-34" x2="22" y2="-34" stroke={M.ink} strokeWidth="2.8" strokeLinecap="round" />
          <line x1="-30" y1="-38" x2="-30" y2="-30" stroke={M.ink} strokeWidth="2" />
          <line x1="-10" y1="-38" x2="-10" y2="-30" stroke={M.ink} strokeWidth="2" />
          <line x1="10" y1="-38" x2="10" y2="-30" stroke={M.ink} strokeWidth="2" />
          <path
            d="M -52 24 L -52 -24 Q -52 -30 -46 -30 L 18 -30 L 38 -8 L 54 -4 Q 58 -2 58 6 L 58 24 Z"
            fill={M.ink}
            stroke={M.ink}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <polygon points="16,-24 34,-8 16,-8" fill={M.paper} stroke={M.ink} strokeWidth="2" strokeLinejoin="round" />
          <polygon points="-18,-18 -26,-2 -16,-2 -20,12 -8,-6 -18,-6" fill={M.paper} />
          <circle cx="-28" cy="24" r="11" fill={M.ink} stroke={M.paper} strokeWidth="2" />
          <circle cx="-28" cy="24" r="4.5" fill={M.paper} />
          <circle cx="34" cy="24" r="11" fill={M.ink} stroke={M.paper} strokeWidth="2" />
          <circle cx="34" cy="24" r="4.5" fill={M.paper} />
        </motion.g>
      </g>

      {/* Receipt with animated checkmark */}
      <g transform="translate(332 88) rotate(5)" filter={`url(#${fId})`}>
        <path
          d="M -46 -58 L -34 -50 L -22 -58 L -10 -50 L 2 -58 L 14 -50 L 26 -58 L 38 -50 L 46 -58 L 46 56 L 34 48 L 22 56 L 10 48 L -2 56 L -14 48 L -26 56 L -38 48 L -46 56 Z"
          fill={M.paper}
          stroke={M.ink}
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        <line x1="-30" y1="-32" x2="28" y2="-32" stroke={M.ink} strokeWidth="2.5" strokeLinecap="round" />
        <line x1="-30" y1="-18" x2="18" y2="-18" stroke={M.muted} strokeWidth="2.2" strokeLinecap="round" />
        <line x1="-30" y1="-4" x2="26" y2="-4" stroke={M.muted} strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="0" cy="24" r="18" fill={M.ink} />
        <motion.path
          d="M -8 24 L -2 30 L 10 18"
          fill="none"
          stroke={M.paper}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={reduceMotion ? undefined : { pathLength: 0 }}
          whileInView={reduceMotion ? undefined : { pathLength: 1 }}
          viewport={VIEW_CONFIG}
          transition={{ duration: 0.42, delay: 0.18 }}
        />
      </g>
    </svg>
  )
}

/** Renders one of the six illustrated story beats by key. */
export function StorySceneIllustration({
  sceneKey,
  className = 'w-full h-auto',
}: {
  sceneKey: StorySceneKey
  className?: string
}) {
  switch (sceneKey) {
    case 'blackout':
      return <SceneBlackout className={className} />
    case 'group-chat':
      return <SceneGroupChat className={className} />
    case 'speak':
      return <SceneSpeakToAgent className={className} />
    case 'looks-around':
      return <SceneLooksAround className={className} />
    case 'asks-permission':
      return <SceneAsksPermission className={className} />
    case 'lights-on':
      return <SceneLightsOnPaid className={className} />
  }
}
