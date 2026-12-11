import { motion, useReducedMotion, useScroll, useTransform, type MotionValue } from 'framer-motion'
import { useRef } from 'react'

/**
 * Continuous diagonal background spine for desktop (`md+`) and left-edge route line on mobile.
 * Uses framer-motion scroll progress to move an ink marker down the route.
 */
export function JourneyRouteCanvas({ children }: { children: React.ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const reduceMotion = useReducedMotion()
  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start 75%', 'end 85%'],
  })

  return (
    <div ref={containerRef} className="relative">
      {/* Desktop diagonal crossing route spine */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1000 3200"
        preserveAspectRatio="none"
        className="hidden md:block pointer-events-none absolute inset-0 w-full h-full z-0"
      >
        <defs>
          <marker
            id="gigr-mono-arrow"
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 1 1 L 8 5 L 1 9 z" fill="#0A0A0A" />
          </marker>
        </defs>
        {/* Continuous top-left to bottom-right diagonal S-curve threading through all beats */}
        <path
          d="M 180 60 C 320 260, 740 340, 760 560 C 780 780, 220 880, 220 1120 C 220 1380, 760 1500, 760 1740 C 760 1980, 240 2120, 240 2360 C 240 2620, 760 2780, 820 3100"
          fill="none"
          stroke="#E5E5E5"
          strokeWidth="3"
          strokeDasharray="8 8"
        />
        <ScrollInkPath progress={scrollYProgress} reduceMotion={Boolean(reduceMotion)} />
      </svg>

      {/* Mobile left-edge vertical route snake (< md) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 28 1000"
        preserveAspectRatio="none"
        className="md:hidden pointer-events-none absolute left-2 top-4 bottom-4 w-5 h-[calc(100%-2rem)] z-0"
      >
        <path
          d="M 14 0 C 24 140, 4 280, 14 440 C 24 620, 4 780, 14 996"
          fill="none"
          stroke="#E5E5E5"
          strokeWidth="2.5"
          strokeDasharray="6 6"
        />
        <motion.path
          d="M 14 0 C 24 140, 4 280, 14 440 C 24 620, 4 780, 14 996"
          fill="none"
          stroke="#0A0A0A"
          strokeWidth="2"
          style={reduceMotion ? undefined : { pathLength: scrollYProgress }}
        />
      </svg>

      <div className="relative z-10">{children}</div>
    </div>
  )
}

function ScrollInkPath({
  progress,
  reduceMotion,
}: {
  progress: MotionValue<number>
  reduceMotion: boolean
}) {
  const pathLen = useTransform(progress, [0, 1], [0.06, 1])
  const dotCy = useTransform(progress, [0, 1], [70, 3090])
  const dotCx = useTransform(progress, [0, 0.2, 0.4, 0.6, 0.8, 1], [190, 750, 230, 750, 250, 815])

  return (
    <>
      <motion.path
        d="M 180 60 C 320 260, 740 340, 760 560 C 780 780, 220 880, 220 1120 C 220 1380, 760 1500, 760 1740 C 760 1980, 240 2120, 240 2360 C 240 2620, 760 2780, 820 3100"
        fill="none"
        stroke="#0A0A0A"
        strokeWidth="2.4"
        markerEnd="url(#gigr-mono-arrow)"
        style={reduceMotion ? undefined : { pathLength: pathLen }}
      />
      {!reduceMotion && (
        <motion.circle
          cx={dotCx}
          cy={dotCy}
          r="9"
          fill="#0A0A0A"
          stroke="#FFFFFF"
          strokeWidth="3"
        />
      )}
    </>
  )
}

/**
 * Explicit tilted ink arrow connector crossing between alternating left/right beats on desktop,
 * and curving down the left gutter on mobile.
 */
export function BeatConnector({ direction }: { direction: 'left-to-right' | 'right-to-left' }) {
  const reduceMotion = useReducedMotion()
  const isLtr = direction === 'left-to-right'
  const desktopPath = isLtr ? 'M 60 8 C 120 44, 240 44, 300 84' : 'M 300 8 C 240 44, 120 44, 60 84'

  return (
    <div className="relative py-2 sm:py-3 flex items-center justify-start md:justify-center">
      {/* Mobile curved left-edge arrow */}
      <svg
        aria-hidden="true"
        viewBox="0 0 40 44"
        className="md:hidden w-8 h-9 ml-0.5 text-[#0A0A0A]"
      >
        <defs>
          <marker id={`mob-arr-${direction}`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto">
            <path d="M 1 1 L 8 5 L 1 9 z" fill="#0A0A0A" />
          </marker>
        </defs>
        <motion.path
          d="M 14 2 C 26 16, 6 28, 14 40"
          fill="none"
          stroke="#0A0A0A"
          strokeWidth="2"
          markerEnd={`url(#mob-arr-${direction})`}
          initial={reduceMotion ? undefined : { pathLength: 0 }}
          whileInView={reduceMotion ? undefined : { pathLength: 1 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ duration: 0.45 }}
        />
      </svg>

      {/* Desktop diagonal crossing arrow */}
      <svg
        aria-hidden="true"
        viewBox="0 0 360 92"
        className="hidden md:block w-80 h-20 text-[#0A0A0A]"
      >
        <defs>
          <marker id={`desk-arr-${direction}`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 1 1 L 8 5 L 1 9 z" fill="#0A0A0A" />
          </marker>
        </defs>
        <motion.path
          d={desktopPath}
          fill="none"
          stroke="#0A0A0A"
          strokeWidth="2.2"
          strokeLinecap="round"
          markerEnd={`url(#desk-arr-${direction})`}
          initial={reduceMotion ? undefined : { pathLength: 0 }}
          whileInView={reduceMotion ? undefined : { pathLength: 1 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ duration: 0.5 }}
        />
      </svg>
    </div>
  )
}
