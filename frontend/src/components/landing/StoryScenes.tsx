import { useId } from 'react'
import { CUTOUT_PALETTE, type StorySceneKey } from './storySceneData'

const C = CUTOUT_PALETTE

function useCutoutFilterId(suffix: string): string {
  const reactId = useId().replace(/:/g, '')
  return `cutout-${suffix}-${reactId}`
}

function CutoutShadowFilter({ id }: { id: string }) {
  return (
    <defs>
      <filter id={id} x="-15%" y="-15%" width="140%" height="145%">
        <feDropShadow
          dx="2.5"
          dy="4.5"
          stdDeviation="3"
          floodColor={C.ink}
          floodOpacity="0.16"
        />
      </filter>
    </defs>
  )
}

/** Shared neighborhood silhouette geometry reused in Scene 1 (blackout) and Scene 6 (lights back on). */
function StreetHouse({
  x,
  y,
  w,
  h,
  roofColor,
  wallColor,
  windowLit,
  tilt,
  filterId,
  doorLight = false,
}: {
  x: number
  y: number
  w: number
  h: number
  roofColor: string
  wallColor: string
  windowLit: boolean
  tilt: number
  filterId: string
  doorLight?: boolean
}) {
  const cx = x + w / 2
  const roofH = Math.round(h * 0.44)
  const bodyTop = y + roofH
  const bodyH = h - roofH
  const winW = Math.round(w * 0.34)
  const winH = Math.round(bodyH * 0.36)
  const winX = x + Math.round((w - winW) / 2)
  const winY = bodyTop + Math.round(bodyH * 0.18)

  return (
    <g transform={`rotate(${tilt} ${cx} ${y + h / 2})`} filter={`url(#${filterId})`}>
      {/* House wall cutout */}
      <rect
        x={x}
        y={bodyTop}
        width={w}
        height={bodyH}
        rx="4"
        fill={wallColor}
        stroke={C.ink}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Pitched roof cutout */}
      <polygon
        points={`${x - 6},${bodyTop + 2} ${cx},${y} ${x + w + 6},${bodyTop + 2}`}
        fill={roofColor}
        stroke={C.ink}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Window cutout */}
      <rect
        x={winX}
        y={winY}
        width={winW}
        height={winH}
        rx="3"
        fill={windowLit ? C.amber : C.slate}
        fillOpacity={windowLit ? 1 : 0.32}
        stroke={C.ink}
        strokeWidth="2"
      />
      <line
        x1={cx}
        y1={winY}
        x2={cx}
        y2={winY + winH}
        stroke={C.ink}
        strokeWidth="1.6"
      />
      <line
        x1={winX}
        y1={winY + winH / 2}
        x2={winX + winW}
        y2={winY + winH / 2}
        stroke={C.ink}
        strokeWidth="1.6"
      />
      {/* Door cutout */}
      <rect
        x={cx - 7}
        y={y + h - 18}
        width={14}
        height={18}
        rx="2"
        fill={doorLight ? C.emerald : C.slate}
        fillOpacity={doorLight ? 0.9 : 0.45}
        stroke={C.ink}
        strokeWidth="1.8"
      />
    </g>
  )
}

/** Shared hand-drawn round Gigr agent cutout with antenna, ear, tray, and ink face. */
function DrawnAgent({
  cx,
  cy,
  lookDx = 3,
  lookDy = 0,
  tilt = 0,
  trayContent,
  filterId,
  holdingCard = false,
}: {
  cx: number
  cy: number
  lookDx?: number
  lookDy?: number
  tilt?: number
  trayContent?: React.ReactNode
  filterId: string
  holdingCard?: boolean
}) {
  return (
    <g transform={`translate(${cx} ${cy}) rotate(${tilt})`} filter={`url(#${filterId})`}>
      {/* Antenna stem + amber bulb */}
      <line x1="0" y1="-34" x2="-3" y2="-54" stroke={C.ink} strokeWidth="3" strokeLinecap="round" />
      <circle cx="-4" cy="-58" r="7" fill={C.amber} stroke={C.ink} strokeWidth="2.4" />

      {/* Left ear cutout catching voice/events */}
      <path
        d="M -32 -12 C -46 -18, -48 10, -32 8 Z"
        fill={C.indigoDeep}
        stroke={C.ink}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M -33 -5 C -39 -7, -40 4, -33 3"
        fill="none"
        stroke={C.paper}
        strokeWidth="2"
        strokeLinecap="round"
      />

      {/* Round cardboard body */}
      <circle cx="0" cy="0" r="35" fill={C.indigo} stroke={C.ink} strokeWidth="2.8" />

      {/* Drawn pocket apron on belly */}
      <path
        d="M -13 15 L 13 15 L 11 26 Q 0 30 -11 26 Z"
        fill={C.indigoDeep}
        stroke={C.ink}
        strokeWidth="2"
        strokeLinejoin="round"
      />

      {/* Drawn expressive eyes & smile */}
      <circle cx={-10 + lookDx * 0.4} cy={-9 + lookDy * 0.4} r="6.5" fill={C.paper} stroke={C.ink} strokeWidth="2" />
      <circle cx={11 + lookDx * 0.4} cy={-9 + lookDy * 0.4} r="6.5" fill={C.paper} stroke={C.ink} strokeWidth="2" />
      <circle cx={-10 + lookDx} cy={-9 + lookDy} r="3" fill={C.ink} />
      <circle cx={11 + lookDx} cy={-9 + lookDy} r="3" fill={C.ink} />
      <path
        d="M -7 4 Q 0.5 10 8 4"
        fill="none"
        stroke={C.paper}
        strokeWidth="2.6"
        strokeLinecap="round"
      />

      {/* Serving tray arm on the right */}
      <path
        d={holdingCard ? 'M 28 2 L 50 -10' : 'M 28 6 L 52 10'}
        stroke={C.ink}
        strokeWidth="4"
        strokeLinecap="round"
      />
      <g transform={holdingCard ? 'translate(54, -12) rotate(-6)' : 'translate(54, 10) rotate(2)'}>
        <ellipse cx="0" cy="0" rx="18" ry="5" fill={C.paper} stroke={C.ink} strokeWidth="2.2" />
        {trayContent}
      </g>
    </g>
  )
}

/**
 * Scene 1: The blackout.
 * One house dark among four lit. A bulb clicked off.
 */
export function SceneBlackout({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s1')
  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of one unlit house among four brightly lit neighbouring houses with a clicked-off bulb above."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      {/* Paper backdrop board */}
      <rect x="8" y="8" width="404" height="254" rx="22" fill={C.paper} stroke={C.ink} strokeWidth="2.5" />

      {/* Pinned evening cutout clouds */}
      <g transform="rotate(-2 92 48)" filter={`url(#${fId})`}>
        <rect x="44" y="34" width="84" height="24" rx="12" fill={C.slate} fillOpacity="0.2" stroke={C.ink} strokeWidth="2" />
      </g>
      <g transform="rotate(3 330 56)" filter={`url(#${fId})`}>
        <rect x="292" y="42" width="76" height="22" rx="11" fill={C.slate} fillOpacity="0.2" stroke={C.ink} strokeWidth="2" />
      </g>

      {/* Tilted street ground strip */}
      <g transform="rotate(-0.8 210 228)" filter={`url(#${fId})`}>
        <rect x="24" y="216" width="372" height="22" rx="8" fill={C.slate} fillOpacity="0.22" stroke={C.ink} strokeWidth="2.2" />
      </g>

      {/* Four warmly lit neighbour houses */}
      <StreetHouse x={34} y={136} w={60} h={82} roofColor={C.indigoDeep} wallColor={C.paper} windowLit={true} tilt={-2} filterId={fId} />
      <StreetHouse x={102} y={140} w={58} h={78} roofColor={C.indigo} wallColor={C.paper} windowLit={true} tilt={1.5} filterId={fId} />
      <StreetHouse x={260} y={138} w={58} h={80} roofColor={C.indigo} wallColor={C.paper} windowLit={true} tilt={-1.5} filterId={fId} />
      <StreetHouse x={326} y={134} w={60} h={84} roofColor={C.indigoDeep} wallColor={C.paper} windowLit={true} tilt={2} filterId={fId} />

      {/* Center unlit house (the outage) */}
      <StreetHouse
        x={170}
        y={124}
        w={78}
        h={96}
        roofColor={C.slate}
        wallColor={C.slate}
        windowLit={false}
        tilt={-1}
        filterId={fId}
      />

      {/* Clicked-off bulb paper cutout above center house */}
      <g transform="translate(209 68) rotate(7)" filter={`url(#${fId})`}>
        <circle cx="0" cy="0" r="24" fill={C.paper} stroke={C.ink} strokeWidth="2.5" />
        <rect x="-9" y="19" width="18" height="12" rx="3" fill={C.slate} stroke={C.ink} strokeWidth="2.2" />
        {/* Snapped U-filament */}
        <path d="M -6 17 L -6 2 L -2 -2 M 6 17 L 6 2 L 3 5" fill="none" stroke={C.ink} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="17" cy="-16" r="8" fill={C.amber} stroke={C.ink} strokeWidth="2" />
        <line x1="14" y1="-19" x2="20" y2="-13" stroke={C.ink} strokeWidth="2" strokeLinecap="round" />
        <line x1="20" y1="-19" x2="14" y2="-13" stroke={C.ink} strokeWidth="2" strokeLinecap="round" />
      </g>

      {/* Pinned indigo pushpin at top center */}
      <circle cx="209" cy="24" r="5" fill={C.indigo} stroke={C.ink} strokeWidth="2" />
    </svg>
  )
}

/**
 * Scene 2: The group chat.
 * A phone with half-answers and a name scribbled on a scrap of paper.
 */
export function SceneGroupChat({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s2')
  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of a phone showing unanswered group chat replies alongside a torn paper scrap with an unverified phone number."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      <rect x="8" y="8" width="404" height="254" rx="22" fill={C.paper} stroke={C.ink} strokeWidth="2.5" />

      {/* Background tilted phone paper cutout */}
      <g transform="translate(152 135) rotate(-3.5)" filter={`url(#${fId})`}>
        <rect x="-78" y="-108" width="156" height="216" rx="22" fill={C.paper} stroke={C.ink} strokeWidth="2.8" />
        <line x1="-22" y1="-94" x2="22" y2="-94" stroke={C.ink} strokeWidth="3" strokeLinecap="round" />

        {/* Screen cutout frame */}
        <rect x="-64" y="-82" width="128" height="172" rx="12" fill={C.slate} fillOpacity="0.12" stroke={C.ink} strokeWidth="2" />

        {/* Chat bubble 1: Question sent */}
        <g transform="translate(8 -58) rotate(1.5)">
          <rect x="-42" y="-16" width="84" height="30" rx="10" fill={C.indigoDeep} stroke={C.ink} strokeWidth="2" />
          <line x1="-28" y1="-5" x2="26" y2="-5" stroke={C.paper} strokeWidth="2.5" strokeLinecap="round" />
          <line x1="-28" y1="4" x2="10" y2="4" stroke={C.paper} strokeWidth="2.5" strokeLinecap="round" />
        </g>

        {/* Chat bubble 2: Half answer */}
        <g transform="translate(-8 -12) rotate(-2)">
          <rect x="-46" y="-16" width="92" height="32" rx="10" fill={C.paper} stroke={C.ink} strokeWidth="2" />
          <circle cx="-30" cy="0" r="8" fill={C.amber} stroke={C.ink} strokeWidth="1.8" />
          <line x1="-15" y1="-4" x2="34" y2="-4" stroke={C.ink} strokeWidth="2.3" strokeLinecap="round" />
          <line x1="-15" y1="5" x2="14" y2="5" stroke={C.ink} strokeWidth="2.3" strokeLinecap="round" />
        </g>

        {/* Chat bubble 3: Empty silhouette / uncertainty */}
        <g transform="translate(-4 36) rotate(1)">
          <rect x="-48" y="-18" width="96" height="38" rx="10" fill={C.paper} stroke={C.ink} strokeWidth="2" />
          <circle cx="-28" cy="1" r="10" fill={C.slate} fillOpacity="0.25" stroke={C.ink} strokeWidth="1.8" strokeDasharray="3 3" />
          <line x1="-10" y1="-4" x2="36" y2="-4" stroke={C.slate} strokeWidth="2.3" strokeLinecap="round" />
          <text x="-10" y="10" fill={C.ink} fontSize="11" fontWeight="700" fontFamily="monospace">
            ? ? ?
          </text>
        </g>
      </g>

      {/* Torn paper scrap taped overlapping phone */}
      <g transform="translate(292 152) rotate(6)" filter={`url(#${fId})`}>
        <path
          d="M -72 -58 L 72 -58 L 72 48 L 52 38 L 32 50 L 12 38 L -8 50 L -28 38 L -48 50 L -72 40 Z"
          fill={C.paper}
          stroke={C.ink}
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        {/* Amber masking tape cutout holding scrap */}
        <rect x="-24" y="-68" width="48" height="16" rx="2" fill={C.amber} stroke={C.ink} strokeWidth="2" transform="rotate(-5)" />

        {/* Missing photo box cutout */}
        <rect x="-54" y="-38" width="38" height="38" rx="6" fill={C.slate} fillOpacity="0.16" stroke={C.ink} strokeWidth="2" strokeDasharray="4 3" />
        <line x1="-42" y1="-26" x2="-28" y2="-12" stroke={C.ink} strokeWidth="2.4" strokeLinecap="round" />
        <line x1="-28" y1="-26" x2="-42" y2="-12" stroke={C.ink} strokeWidth="2.4" strokeLinecap="round" />

        {/* Scribbled phone number */}
        <text x="-6" y="-22" fill={C.ink} fontSize="12" fontWeight="800" fontFamily="monospace">
          EMEKA?
        </text>
        <text x="-6" y="-5" fill={C.ink} fontSize="11" fontWeight="700" fontFamily="monospace">
          0803-???
        </text>
        <line x1="-54" y1="16" x2="54" y2="16" stroke={C.slate} strokeWidth="2.2" strokeDasharray="5 4" strokeLinecap="round" />
        <text x="-54" y="32" fill={C.slate} fontSize="10" fontWeight="700">
          NO PROOF OF WORK
        </text>
      </g>
    </svg>
  )
}

/**
 * Scene 3: Speak to it.
 * Person speaking into the round indigo drawn agent object, turning to look at a map.
 */
export function SceneSpeakToAgent({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s3')
  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of a person speaking words into the round indigo Gigr agent with antenna, ear, and tray as it turns to look at a map."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      <rect x="8" y="8" width="404" height="254" rx="22" fill={C.paper} stroke={C.ink} strokeWidth="2.5" />

      {/* Ground strip */}
      <g transform="rotate(0.6 210 226)" filter={`url(#${fId})`}>
        <rect x="30" y="216" width="360" height="16" rx="8" fill={C.slate} fillOpacity="0.16" stroke={C.ink} strokeWidth="2" />
      </g>

      {/* Left: Person cutout speaking */}
      <g transform="translate(68 158) rotate(-2)" filter={`url(#${fId})`}>
        <path
          d="M -28 58 C -28 18, 28 18, 28 58 Z"
          fill={C.indigoDeep}
          stroke={C.ink}
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <circle cx="0" cy="-2" r="22" fill={C.paper} stroke={C.ink} strokeWidth="2.5" />
        <path d="M -20 -8 C -18 -28, 18 -26, 20 -6 C 10 -14, -8 -14, -20 -8 Z" fill={C.ink} />
        <circle cx="9" cy="-2" r="2.5" fill={C.ink} />
        <ellipse cx="11" cy="9" rx="4" ry="3" fill={C.ink} />
      </g>

      {/* Speech bubble + arriving word waves */}
      <g transform="translate(132 76) rotate(-2.5)" filter={`url(#${fId})`}>
        <path
          d="M -56 -26 L 46 -26 Q 56 -26 56 -16 L 56 16 Q 56 26 46 26 L -18 26 L -34 40 L -32 26 L -56 26 Q -66 26 -66 16 L -66 -16 Q -66 -26 -56 -26 Z"
          fill={C.paper}
          stroke={C.ink}
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        {/* Voice waveform bars inside bubble */}
        <line x1="-46" y1="0" x2="-46" y2="0" stroke={C.indigo} strokeWidth="4" strokeLinecap="round" />
        <line x1="-38" y1="-8" x2="-38" y2="8" stroke={C.indigo} strokeWidth="3.5" strokeLinecap="round" />
        <line x1="-29" y1="-13" x2="-29" y2="13" stroke={C.indigo} strokeWidth="3.5" strokeLinecap="round" />
        <line x1="-20" y1="-6" x2="-20" y2="6" stroke={C.indigo} strokeWidth="3.5" strokeLinecap="round" />
        <line x1="-6" y1="-4" x2="36" y2="-4" stroke={C.ink} strokeWidth="2.4" strokeLinecap="round" />
        <line x1="-6" y1="6" x2="22" y2="6" stroke={C.slate} strokeWidth="2.4" strokeLinecap="round" />
      </g>

      {/* Dotted motion / sound arc into agent ear */}
      <path
        d="M 148 124 Q 166 138 182 142"
        fill="none"
        stroke={C.indigo}
        strokeWidth="2.6"
        strokeDasharray="5 5"
        strokeLinecap="round"
      />

      {/* Center: Drawn Agent Object sitting on paper, turning right toward the map */}
      <DrawnAgent
        cx={224}
        cy={170}
        lookDx={4.5}
        lookDy={-1}
        tilt={2}
        filterId={fId}
        trayContent={<circle cx="0" cy="-4" r="3" fill={C.amber} stroke={C.ink} strokeWidth="1.5" />}
      />

      {/* Right: Folded street map paper cutout */}
      <g transform="translate(346 142) rotate(4)" filter={`url(#${fId})`}>
        <polygon points="-44,-54 -14,-62 16,-54 46,-62 46,50 16,58 -14,50 -44,58" fill={C.paper} stroke={C.ink} strokeWidth="2.5" strokeLinejoin="round" />
        <line x1="-14" y1="-62" x2="-14" y2="50" stroke={C.ink} strokeWidth="1.8" strokeDasharray="4 3" />
        <line x1="16" y1="-54" x2="16" y2="58" stroke={C.ink} strokeWidth="1.8" strokeDasharray="4 3" />
        <path d="M -32 28 Q 0 12 10 -12 T 34 -28" fill="none" stroke={C.indigoDeep} strokeWidth="3" strokeLinecap="round" />
        <circle cx="14" cy="-16" r="8" fill={C.emerald} stroke={C.ink} strokeWidth="2" />
      </g>
    </svg>
  )
}

/**
 * Scene 4: It looks around you.
 * Agent hovering over a small drawn map with pins, radius ring, and your own dot.
 */
export function SceneLooksAround({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s4')
  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of the Gigr agent hovering above a neighborhood map with a radius ring where one nearby pin lights up while distant pins dim."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      <rect x="8" y="8" width="404" height="254" rx="22" fill={C.paper} stroke={C.ink} strokeWidth="2.5" />

      {/* Large tilted cutout map board */}
      <g transform="translate(216 154) rotate(-1.8)" filter={`url(#${fId})`}>
        <rect x="-162" y="-82" width="324" height="168" rx="14" fill={C.paper} stroke={C.ink} strokeWidth="2.5" />
        {/* Drawn neighborhood blocks & road */}
        <path d="M -150 28 L 150 -24" stroke={C.slate} strokeOpacity="0.32" strokeWidth="10" strokeLinecap="round" />
        <path d="M -42 -74 L -12 78" stroke={C.slate} strokeOpacity="0.28" strokeWidth="8" strokeLinecap="round" />
        <path d="M 64 -74 L 94 78" stroke={C.slate} strokeOpacity="0.24" strokeWidth="6" strokeLinecap="round" />

        {/* Radius ring */}
        <circle
          cx="-10"
          cy="6"
          r="66"
          fill={C.indigo}
          fillOpacity="0.08"
          stroke={C.indigo}
          strokeWidth="2.4"
          strokeDasharray="7 5"
        />

        {/* Viewer's own dot at center */}
        <circle cx="-10" cy="6" r="10" fill={C.indigoDeep} stroke={C.ink} strokeWidth="2.2" />
        <circle cx="-10" cy="6" r="3.5" fill={C.paper} />

        {/* Dimmed distant pins */}
        {[
          { x: -124, y: -38 },
          { x: -116, y: 48 },
          { x: 118, y: -44 },
          { x: 122, y: 46 },
        ].map((p, idx) => (
          <g key={idx} transform={`translate(${p.x} ${p.y})`} opacity="0.45">
            <path
              d="M 0 0 C -9 -10, -10 -22, 0 -22 C 10 -22, 9 -10, 0 0 Z"
              fill={C.slate}
              stroke={C.ink}
              strokeWidth="1.8"
            />
          </g>
        ))}

        {/* Highlighted lit pin inside radius */}
        <g transform="translate(26 -14)">
          <circle cx="0" cy="-14" r="24" fill={C.amber} fillOpacity="0.34" />
          <path
            d="M 0 4 C -13 -12, -14 -30, 0 -30 C 14 -30, 13 -12, 0 4 Z"
            fill={C.emerald}
            stroke={C.ink}
            strokeWidth="2.4"
          />
          <circle cx="0" cy="-17" r="5" fill={C.paper} stroke={C.ink} strokeWidth="1.8" />
        </g>
      </g>

      {/* Hovering agent inspecting the lit pin */}
      <g transform="translate(116 94)">
        <DrawnAgent
          cx={0}
          cy={0}
          lookDx={4}
          lookDy={3}
          tilt={5}
          filterId={fId}
          trayContent={<rect x="-6" y="-6" width="12" height="5" rx="2" fill={C.emerald} stroke={C.ink} strokeWidth="1.4" />}
        />
        {/* Search beam lines toward highlighted pin */}
        <line x1="38" y1="18" x2="112" y2="32" stroke={C.indigo} strokeWidth="2" strokeDasharray="4 4" strokeLinecap="round" />
      </g>
    </svg>
  )
}

/**
 * Scene 5: It asks permission.
 * The agent holding up a card, and a human hand approving it.
 */
export function SceneAsksPermission({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s5')
  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of the Gigr agent holding up an approval card while a human hand presses the green approve button."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      <rect x="8" y="8" width="404" height="254" rx="22" fill={C.paper} stroke={C.ink} strokeWidth="2.5" />

      {/* Agent presenting the consent card */}
      <DrawnAgent
        cx={96}
        cy={158}
        lookDx={4}
        lookDy={-2}
        tilt={-2}
        holdingCard={true}
        filterId={fId}
      />

      {/* Center consent card cutout */}
      <g transform="translate(226 122) rotate(-2.5)" filter={`url(#${fId})`}>
        <rect x="-74" y="-82" width="148" height="164" rx="14" fill={C.paper} stroke={C.ink} strokeWidth="2.8" />
        {/* Indigo corner pin */}
        <circle cx="-54" cy="-62" r="7" fill={C.indigo} stroke={C.ink} strokeWidth="2" />
        <line x1="-36" y1="-62" x2="48" y2="-62" stroke={C.ink} strokeWidth="3.2" strokeLinecap="round" />
        <line x1="-54" y1="-40" x2="36" y2="-40" stroke={C.slate} strokeWidth="2.6" strokeLinecap="round" />
        <line x1="-54" y1="-22" x2="54" y2="-22" stroke={C.slate} strokeWidth="2.6" strokeLinecap="round" />

        {/* Quoted price badge cutout */}
        <rect x="-54" y="-4" width="108" height="26" rx="8" fill={C.amber} fillOpacity="0.35" stroke={C.ink} strokeWidth="2" />
        <line x1="-40" y1="9" x2="26" y2="9" stroke={C.ink} strokeWidth="2.8" strokeLinecap="round" />

        {/* Approve button (emerald) + decline tab (slate) */}
        <rect x="-54" y="34" width="66" height="32" rx="9" fill={C.emerald} stroke={C.ink} strokeWidth="2.4" />
        <path d="M -31 50 L -23 57 L -9 43" fill="none" stroke={C.ink} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="20" y="34" width="34" height="32" rx="9" fill={C.slate} fillOpacity="0.22" stroke={C.ink} strokeWidth="2" />
        <line x1="31" y1="44" x2="43" y2="56" stroke={C.ink} strokeWidth="2.2" strokeLinecap="round" />
        <line x1="43" y1="44" x2="31" y2="56" stroke={C.ink} strokeWidth="2.2" strokeLinecap="round" />
      </g>

      {/* Drawn human hand approving the emerald button */}
      <g transform="translate(324 198) rotate(-8)" filter={`url(#${fId})`}>
        {/* Sleeve cuff */}
        <rect x="18" y="8" width="68" height="44" rx="10" fill={C.indigoDeep} stroke={C.ink} strokeWidth="2.6" />
        {/* Palm + extended pointing index finger reaching Approve */}
        <path
          d="M 24 10 L -14 -8 L -80 -28 C -88 -31, -91 -19, -82 -15 L -24 7 L -26 24 C -26 36, -12 44, 24 42 Z"
          fill={C.paper}
          stroke={C.ink}
          strokeWidth="2.6"
          strokeLinejoin="round"
        />
        {/* Approval tap starburst cleanly below/beside fingertip */}
        <line x1="-88" y1="-2" x2="-98" y2="5" stroke={C.amber} strokeWidth="3" strokeLinecap="round" />
        <line x1="-74" y1="6" x2="-78" y2="16" stroke={C.emerald} strokeWidth="3" strokeLinecap="round" />
        <line x1="-94" y1="-28" x2="-104" y2="-33" stroke={C.amber} strokeWidth="3" strokeLinecap="round" />
      </g>
    </svg>
  )
}

/**
 * Scene 6: Lights on, money moved.
 * Same house now lit, provider's van outside, and receipt with tick.
 */
export function SceneLightsOnPaid({ className = 'w-full h-auto' }: { className?: string }) {
  const fId = useCutoutFilterId('s6')
  return (
    <svg
      viewBox="0 0 420 270"
      role="img"
      aria-label="Illustration of the previously dark house now warmly lit with a technician van parked outside and a checked payment receipt."
      className={className}
    >
      <CutoutShadowFilter id={fId} />
      <rect x="8" y="8" width="404" height="254" rx="22" fill={C.paper} stroke={C.ink} strokeWidth="2.5" />

      {/* Warm glow rays around the restored home */}
      <circle cx="118" cy="146" r="76" fill={C.amber} fillOpacity="0.16" />

      {/* Tilted street strip */}
      <g transform="rotate(-0.6 210 226)" filter={`url(#${fId})`}>
        <rect x="24" y="216" width="372" height="22" rx="8" fill={C.slate} fillOpacity="0.2" stroke={C.ink} strokeWidth="2.2" />
      </g>

      {/* Same center house geometry from Scene 1 — now warmly lit */}
      <StreetHouse
        x={68}
        y={104}
        w={96}
        h={114}
        roofColor={C.indigo}
        wallColor={C.paper}
        windowLit={true}
        tilt={-1.2}
        filterId={fId}
        doorLight={true}
      />

      {/* Provider service van cutout outside */}
      <g transform="translate(232 184) rotate(1.5)" filter={`url(#${fId})`}>
        {/* Ladder on roof */}
        <line x1="-42" y1="-34" x2="22" y2="-34" stroke={C.ink} strokeWidth="2.8" strokeLinecap="round" />
        <line x1="-30" y1="-38" x2="-30" y2="-30" stroke={C.ink} strokeWidth="2" />
        <line x1="-10" y1="-38" x2="-10" y2="-30" stroke={C.ink} strokeWidth="2" />
        <line x1="10" y1="-38" x2="10" y2="-30" stroke={C.ink} strokeWidth="2" />
        {/* Van body */}
        <path
          d="M -52 24 L -52 -24 Q -52 -30 -46 -30 L 18 -30 L 38 -8 L 54 -4 Q 58 -2 58 6 L 58 24 Z"
          fill={C.indigoDeep}
          stroke={C.ink}
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        {/* Windshield */}
        <polygon points="16,-24 34,-8 16,-8" fill={C.paper} stroke={C.ink} strokeWidth="2" strokeLinejoin="round" />
        {/* Electrician bolt badge on van side */}
        <polygon points="-18,-18 -26,-2 -16,-2 -20,12 -8,-6 -18,-6" fill={C.amber} stroke={C.ink} strokeWidth="1.6" strokeLinejoin="round" />
        {/* Wheels */}
        <circle cx="-28" cy="24" r="11" fill={C.ink} />
        <circle cx="-28" cy="24" r="4.5" fill={C.paper} />
        <circle cx="34" cy="24" r="11" fill={C.ink} />
        <circle cx="34" cy="24" r="4.5" fill={C.paper} />
      </g>

      {/* Receipt with emerald tick cutout */}
      <g transform="translate(332 88) rotate(5)" filter={`url(#${fId})`}>
        <path
          d="M -46 -58 L -34 -50 L -22 -58 L -10 -50 L 2 -58 L 14 -50 L 26 -58 L 38 -50 L 46 -58 L 46 56 L 34 48 L 22 56 L 10 48 L -2 56 L -14 48 L -26 56 L -38 48 L -46 56 Z"
          fill={C.paper}
          stroke={C.ink}
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        <line x1="-30" y1="-32" x2="28" y2="-32" stroke={C.ink} strokeWidth="2.5" strokeLinecap="round" />
        <line x1="-30" y1="-18" x2="18" y2="-18" stroke={C.slate} strokeWidth="2.2" strokeLinecap="round" />
        <line x1="-30" y1="-4" x2="26" y2="-4" stroke={C.slate} strokeWidth="2.2" strokeLinecap="round" />
        {/* Emerald settled tick circle */}
        <circle cx="0" cy="24" r="18" fill={C.emerald} stroke={C.ink} strokeWidth="2.4" />
        <path d="M -8 24 L -2 30 L 10 18" fill="none" stroke={C.ink} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  )
}

/** Renders one of the six illustrated story scenes by key. */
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
