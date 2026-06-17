import { useEffect, useRef, useState } from 'react'
import {
  Music,
  Heart,
  Play,
  Pause,
  Check,
  RotateCcw,
  Gauge as GaugeIcon,
  Timer,
  ChevronRight,
} from 'lucide-react'

/* ------------------------------------------------------------------ *
 * 러닝 뮤직박스 — 워치 러닝 타이머 프로토타입 (단일 컴포넌트)
 *
 * phase 흐름: windBPM → windTime → running ⇄ paused → done
 *  - 크라운 시뮬레이션: 휠 / 드래그 / 슬라이더로 "감기"(증가만, 비가역)
 *  - 2단계 감기: BPM(보라) → 시간(초록), 시간 상한은 BPM이 결정
 *  - running: 심박 슬라이더로 currentHR 조절, 존 안에서만 시간·음악 진행
 * ------------------------------------------------------------------ */

// ---- 상수 ----------------------------------------------------------
const BPM_MIN = 100
const BPM_MAX = 180
const HR_MIN = 80
const HR_MAX = 200
const MIN_MINUTES = 1
const ZONE = 8 // inZone 허용 오차
const PAUSE_OVER = 20 // 이만큼 벗어나면 일시정지

// 단계별 색상 / 라벨
const PHASES = {
  windBPM: { color: '#a855f7', soft: '#a855f733', label: 'BPM 감기' }, // 보라
  windTime: { color: '#22c55e', soft: '#22c55e33', label: '시간 감기' }, // 초록
  running: { color: '#38bdf8', soft: '#38bdf833', label: '러닝 중' }, // 하늘
  paused: { color: '#f59e0b', soft: '#f59e0b33', label: '일시정지' }, // 주황
  done: { color: '#34d399', soft: '#34d39933', label: '완료' }, // 민트
}

// ---- 유틸 ----------------------------------------------------------
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const maxMinutesFor = (bpm) => Math.round(clamp(60 - (bpm - 100) * 0.6, 8, 60))
const pad = (n) => String(n).padStart(2, '0')
const mmss = (sec) => `${pad(Math.floor(sec / 60))}:${pad(Math.floor(sec % 60))}`

export default function App() {
  // 내부 phase: 'windBPM' | 'windTime' | 'run' | 'done'
  // (running ⇄ paused 는 존 이탈 여부로 파생)
  const [phase, setPhase] = useState('windBPM')

  // 감긴 값들 (비가역: 증가만, 리셋으로만 0 복귀)
  const [bpm, setBpm] = useState(BPM_MIN)
  const [setMinutes, setSetMinutes] = useState(0)

  // 러닝 상태
  const [currentHR, setCurrentHR] = useState(BPM_MIN)
  const [elapsedInZone, setElapsedInZone] = useState(0)

  const targetHR = bpm // targetHR ≈ bpm 근사
  const maxMinutes = maxMinutesFor(bpm)
  const totalSec = setMinutes * 60

  const diff = currentHR - targetHR
  const absDiff = Math.abs(diff)
  const inZone = absDiff <= ZONE
  const clarity = clamp(1 - absDiff / 30, 0, 1)

  // 존을 크게 벗어나면 일시정지(파생). 복귀하면 자동으로 다시 running.
  const isPaused = phase === 'run' && absDiff > PAUSE_OVER
  // 화면 표시용 phase 키
  const viewPhase =
    phase === 'run' ? (isPaused ? 'paused' : 'running') : phase

  // 인터벌 콜백에서 최신값을 읽기 위한 ref (effect 에서만 동기화)
  const hrRef = useRef(currentHR)
  const elapsedRef = useRef(0)
  useEffect(() => {
    hrRef.current = currentHR
  }, [currentHR])
  useEffect(() => {
    elapsedRef.current = elapsedInZone
  }, [elapsedInZone])

  // 1초 틱: run + inZone 일 때만 시간 누적, 목표 도달 시 done -------
  useEffect(() => {
    if (phase !== 'run') return
    const id = setInterval(() => {
      // 존을 벗어났으면(=일시정지 포함) 음악·시간 모두 정지
      if (Math.abs(hrRef.current - targetHR) > ZONE) return
      const next = Math.min(elapsedRef.current + 1, totalSec || Infinity)
      elapsedRef.current = next
      setElapsedInZone(next)
      if (totalSec > 0 && next >= totalSec) setPhase('done')
    }, 1000)
    return () => clearInterval(id)
  }, [phase, targetHR, totalSec])

  // ---- 크라운 감기 (증가만) ---------------------------------------
  const windBpm = (deltaSteps) => {
    if (phase !== 'windBPM' || deltaSteps <= 0) return
    setBpm((v) => clamp(v + deltaSteps, BPM_MIN, BPM_MAX))
  }
  const windTime = (deltaSteps) => {
    if (phase !== 'windTime' || deltaSteps <= 0) return
    setSetMinutes((v) => clamp(v + deltaSteps, 0, maxMinutes))
  }

  // 휠: 위로 굴리면(deltaY<0) 감김
  const onWheel = (e) => {
    if (phase !== 'windBPM' && phase !== 'windTime') return
    const steps = e.deltaY < 0 ? 1 : 0 // 비가역: 감소 무시
    if (phase === 'windBPM') windBpm(steps)
    else windTime(steps)
  }

  // 크라운 드래그
  const dragRef = useRef(null)
  const onCrownPointerDown = (e) => {
    if (phase !== 'windBPM' && phase !== 'windTime') return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dragRef.current = { y: e.clientY, acc: 0 }
  }
  const onCrownPointerMove = (e) => {
    if (!dragRef.current) return
    const dy = dragRef.current.y - e.clientY // 위로 끌면 양수
    dragRef.current.y = e.clientY
    dragRef.current.acc += dy
    const STEP_PX = 5
    while (dragRef.current.acc >= STEP_PX) {
      dragRef.current.acc -= STEP_PX
      if (phase === 'windBPM') windBpm(1)
      else windTime(1)
    }
    if (dragRef.current.acc < 0) dragRef.current.acc = 0 // 아래로는 무시
  }
  const onCrownPointerUp = () => {
    dragRef.current = null
  }

  // ---- 리셋 / 진행 -------------------------------------------------
  const reset = () => {
    setPhase('windBPM')
    setBpm(BPM_MIN)
    setSetMinutes(0)
    setCurrentHR(BPM_MIN)
    setElapsedInZone(0)
    elapsedRef.current = 0
  }
  const goWindTime = () => setPhase('windTime')
  const startRun = () => {
    if (setMinutes < MIN_MINUTES) return
    setCurrentHR(targetHR) // 시작 시 목표심박에서 출발
    setElapsedInZone(0)
    elapsedRef.current = 0
    setPhase('run')
  }

  // ---- 게이지 진행률 ----------------------------------------------
  const rawProgress =
    phase === 'windBPM'
      ? (bpm - BPM_MIN) / (BPM_MAX - BPM_MIN)
      : phase === 'windTime'
        ? maxMinutes ? setMinutes / maxMinutes : 0
        : phase === 'run'
          ? totalSec ? elapsedInZone / totalSec : 0
          : 1
  const progress = clamp(rawProgress, 0, 1)

  const theme = PHASES[viewPhase]
  const remaining = Math.max(0, totalSec - elapsedInZone)

  // ================================================================
  return (
    <div style={S.page}>
      <h1 style={S.title}>
        <Music size={20} /> 러닝 뮤직박스
      </h1>
      <p style={S.subtitle}>심박이 목표 존에 들면 음악과 시간이 흐릅니다</p>

      {/* ---- 워치 (애플워치 프레임) ---- */}
      <div style={S.watchWrap}>
        <div style={S.watchBody} onWheel={onWheel}>
          {/* 디지털 크라운 */}
          <div
            title="드래그/휠로 감기"
            onPointerDown={onCrownPointerDown}
            onPointerMove={onCrownPointerMove}
            onPointerUp={onCrownPointerUp}
            onPointerCancel={onCrownPointerUp}
            style={{
              ...S.crown,
              cursor: phase === 'windBPM' || phase === 'windTime' ? 'ns-resize' : 'default',
              background:
                phase === 'windBPM' || phase === 'windTime'
                  ? `linear-gradient(180deg, #555, ${theme.color})`
                  : 'linear-gradient(180deg, #555, #2a2a2a)',
            }}
          />
          <div style={S.sideButton} />

          {/* 스크린 */}
          <div style={S.screen}>
            {/* 상단 상태 라벨 */}
            <div style={{ ...S.phaseTag, color: theme.color, background: theme.soft }}>
              <PhaseIcon phase={viewPhase} />
              {theme.label}
            </div>

            {/* 원형 게이지 */}
            <Dial progress={progress} color={theme.color}>
              <CenterContent
                phase={viewPhase}
                bpm={bpm}
                setMinutes={setMinutes}
                remaining={remaining}
                currentHR={currentHR}
                inZone={inZone}
                color={theme.color}
              />
            </Dial>

            {/* 음악 선명도 / 하단 정보 */}
            <BottomStrip
              phase={viewPhase}
              clarity={clarity}
              inZone={inZone}
              targetHR={targetHR}
              maxMinutes={maxMinutes}
              color={theme.color}
            />
          </div>
        </div>
      </div>

      {/* ---- 컨트롤 패널 (크라운/심박 시뮬레이션) ---- */}
      <div style={S.panel}>
        {phase === 'windBPM' && (
          <>
            <Label icon={<GaugeIcon size={15} />} text={`목표 BPM 감기 — ${bpm} BPM`} color={theme.color} />
            <WindSlider
              value={bpm}
              min={BPM_MIN}
              max={BPM_MAX}
              color={theme.color}
              onWind={(v) => setBpm((p) => Math.max(p, v))}
            />
            <small style={S.hint}>슬라이더·휠·크라운 드래그로 감을 수 있어요 (되돌리기 불가)</small>
            <button style={btn(theme.color)} onClick={goWindTime}>
              시간 감기로 <ChevronRight size={16} />
            </button>
          </>
        )}

        {phase === 'windTime' && (
          <>
            <Label
              icon={<Timer size={15} />}
              text={`러닝 시간 감기 — ${setMinutes}분 / 최대 ${maxMinutes}분`}
              color={theme.color}
            />
            <WindSlider
              value={setMinutes}
              min={0}
              max={maxMinutes}
              color={theme.color}
              onWind={(v) => setSetMinutes((p) => Math.min(maxMinutes, Math.max(p, v)))}
            />
            <small style={S.hint}>
              상한은 BPM이 결정합니다: max = clamp(60 − (bpm−100)×0.6, 8, 60)
            </small>
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={btnGhost} onClick={() => setPhase('windBPM')}>
                ← BPM
              </button>
              <button
                style={{ ...btn(theme.color), flex: 1, opacity: setMinutes < MIN_MINUTES ? 0.5 : 1 }}
                onClick={startRun}
                disabled={setMinutes < MIN_MINUTES}
              >
                <Play size={16} /> 러닝 시작
              </button>
            </div>
          </>
        )}

        {phase === 'run' && (
          <>
            <Label
              icon={<Heart size={15} />}
              text={`현재 심박 ${currentHR} · 목표 ${targetHR} (±${ZONE})`}
              color={theme.color}
            />
            <input
              type="range"
              min={HR_MIN}
              max={HR_MAX}
              value={currentHR}
              onChange={(e) => setCurrentHR(Number(e.target.value))}
              style={{ ...S.range, accentColor: inZone ? '#22c55e' : theme.color }}
            />
            <ZoneBar currentHR={currentHR} targetHR={targetHR} />
            <small style={S.hint}>
              {inZone
                ? '존 안 — 음악과 시간이 흐르는 중'
                : absDiff > PAUSE_OVER
                  ? '존을 크게 이탈 — 일시정지 (복귀하면 자동 재개)'
                  : '존 근처 — 음악이 흐릿해요. 더 맞춰보세요'}
            </small>
            <button style={btnGhost} onClick={reset}>
              <RotateCcw size={15} /> 리셋
            </button>
          </>
        )}

        {phase === 'done' && (
          <>
            <Label icon={<Check size={15} />} text="목표 달성! 음악 한 곡 완성 🎵" color={theme.color} />
            <div style={S.doneStats}>
              <span>BPM {bpm}</span>
              <span>·</span>
              <span>{setMinutes}분 완주</span>
            </div>
            <button style={btn(theme.color)} onClick={reset}>
              <RotateCcw size={15} /> 새로 감기
            </button>
          </>
        )}
      </div>
    </div>
  )
}

/* ---------------- 하위 프레젠테이션 컴포넌트 ---------------- */

function PhaseIcon({ phase }) {
  const p = { size: 13, strokeWidth: 2.5 }
  if (phase === 'windBPM') return <GaugeIcon {...p} />
  if (phase === 'windTime') return <Timer {...p} />
  if (phase === 'running') return <Play {...p} />
  if (phase === 'paused') return <Pause {...p} />
  return <Check {...p} />
}

// 원형 게이지 (SVG stroke-dasharray)
function Dial({ progress, color, children }) {
  const size = 132
  const stroke = 9
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#ffffff14" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - progress)}
          style={{ transition: 'stroke-dashoffset 0.35s ease, stroke 0.3s ease', filter: `drop-shadow(0 0 6px ${color}aa)` }}
        />
      </svg>
      <div style={S.dialCenter}>{children}</div>
    </div>
  )
}

function CenterContent({ phase, bpm, setMinutes, remaining, currentHR, inZone, color }) {
  if (phase === 'windBPM')
    return (
      <>
        <div style={{ ...S.bigNum, color }}>{bpm}</div>
        <div style={S.unit}>BPM</div>
      </>
    )
  if (phase === 'windTime')
    return (
      <>
        <div style={{ ...S.bigNum, color }}>{setMinutes}</div>
        <div style={S.unit}>분</div>
      </>
    )
  if (phase === 'done')
    return (
      <>
        <Check size={34} color={color} />
        <div style={{ ...S.unit, marginTop: 2 }}>완료</div>
      </>
    )
  // running / paused
  return (
    <>
      <div style={{ ...S.bigNum, fontSize: 30, color: inZone ? '#22c55e' : color }}>{mmss(remaining)}</div>
      <div style={{ ...S.unit, display: 'flex', alignItems: 'center', gap: 3 }}>
        <Heart size={11} fill={inZone ? '#22c55e' : 'none'} color={inZone ? '#22c55e' : '#888'} />
        {currentHR}
      </div>
    </>
  )
}

// 음악 선명도 이퀄라이저 + 상태 줄
function BottomStrip({ phase, clarity, inZone, targetHR, maxMinutes, color }) {
  if (phase === 'windBPM')
    return <div style={S.bottomInfo}>목표심박 ≈ {targetHR}</div>
  if (phase === 'windTime')
    return <div style={S.bottomInfo}>최대 {maxMinutes}분까지 감기</div>
  if (phase === 'done')
    return (
      <div style={{ ...S.eq }}>
        {[10, 16, 12, 18, 13].map((h, i) => (
          <span key={i} style={{ width: 4, height: h, borderRadius: 2, background: color }} />
        ))}
      </div>
    )
  // running / paused — 선명도(clarity)를 막대 높이/투명도로 표현
  const bars = [0.5, 0.85, 1, 0.7, 0.9, 0.6]
  return (
    <div style={{ ...S.eq, opacity: phase === 'paused' ? 0.25 : 1 }}>
      <Music size={13} color={inZone ? '#22c55e' : '#999'} style={{ marginRight: 4 }} />
      {bars.map((b, i) => (
        <span
          key={i}
          style={{
            width: 4,
            height: 4 + b * 18 * clarity,
            borderRadius: 2,
            background: inZone ? '#22c55e' : color,
            opacity: 0.25 + clarity * 0.75,
            transition: 'height 0.25s ease, opacity 0.25s ease',
          }}
        />
      ))}
    </div>
  )
}

// 목표 존 시각화 막대
function ZoneBar({ currentHR, targetHR }) {
  const lo = HR_MIN
  const hi = HR_MAX
  const pct = (v) => ((clamp(v, lo, hi) - lo) / (hi - lo)) * 100
  const zoneLeft = pct(targetHR - ZONE)
  const zoneRight = pct(targetHR + ZONE)
  return (
    <div style={S.zoneTrack}>
      <div
        style={{
          position: 'absolute',
          left: `${zoneLeft}%`,
          width: `${zoneRight - zoneLeft}%`,
          top: 0,
          bottom: 0,
          background: '#22c55e44',
          border: '1px solid #22c55e',
          borderRadius: 4,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: `calc(${pct(currentHR)}% - 5px)`,
          top: -3,
          width: 10,
          height: 16,
          borderRadius: 5,
          background: '#fff',
          boxShadow: '0 0 6px #000',
        }}
      />
    </div>
  )
}

// "감기" 전용 슬라이더 — 현재값 아래로는 못 내림(비가역)
function WindSlider({ value, min, max, color, onWind }) {
  return (
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onWind(Number(e.target.value))}
      style={{ ...S.range, accentColor: color }}
    />
  )
}

function Label({ icon, text, color }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, color, fontWeight: 600, fontSize: 14 }}>
      {icon}
      <span style={{ color: '#e5e7eb' }}>{text}</span>
    </div>
  )
}

/* ---------------- 스타일 ---------------- */
const btn = (color) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  width: '100%',
  padding: '10px 14px',
  borderRadius: 10,
  border: 'none',
  background: color,
  color: '#0b0b0c',
  fontWeight: 700,
  fontSize: 14,
  cursor: 'pointer',
})
const btnGhost = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '10px 14px',
  borderRadius: 10,
  border: '1px solid #3a3a3e',
  background: 'transparent',
  color: '#cbd5e1',
  fontWeight: 600,
  fontSize: 14,
  cursor: 'pointer',
}

const S = {
  page: {
    minHeight: '100vh',
    width: '100%',
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 14,
    padding: '32px 16px 48px',
    background: 'radial-gradient(120% 120% at 50% 0%, #1b1c22 0%, #0b0b0c 60%)',
    color: '#e5e7eb',
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  },
  title: { display: 'flex', alignItems: 'center', gap: 8, margin: 0, fontSize: 20, fontWeight: 800 },
  subtitle: { margin: 0, fontSize: 13, color: '#8b8f99' },

  watchWrap: { padding: 6 },
  watchBody: {
    position: 'relative',
    width: 196,
    height: 232,
    borderRadius: 46,
    background: 'linear-gradient(160deg, #2a2b30, #0f0f12)',
    boxShadow: '0 18px 50px rgba(0,0,0,0.6), inset 0 0 0 2px #38383c',
    padding: 13,
    boxSizing: 'border-box',
  },
  crown: {
    position: 'absolute',
    right: -7,
    top: 78,
    width: 9,
    height: 34,
    borderRadius: 4,
    boxShadow: 'inset 0 0 2px #000',
    touchAction: 'none',
  },
  sideButton: {
    position: 'absolute',
    right: -5,
    top: 128,
    width: 6,
    height: 46,
    borderRadius: 4,
    background: 'linear-gradient(180deg, #444, #1a1a1a)',
  },
  screen: {
    width: '100%',
    height: '100%',
    borderRadius: 34,
    background: '#000',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 10px 14px',
    boxSizing: 'border-box',
    overflow: 'hidden',
  },
  phaseTag: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 11,
    fontWeight: 700,
    padding: '3px 9px',
    borderRadius: 999,
  },
  dialCenter: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bigNum: { fontSize: 38, fontWeight: 800, lineHeight: 1, fontVariantNumeric: 'tabular-nums' },
  unit: { fontSize: 12, color: '#9aa0aa', marginTop: 3, fontWeight: 600 },
  bottomInfo: { fontSize: 11, color: '#7c828d', height: 22, display: 'flex', alignItems: 'center' },
  eq: { display: 'flex', alignItems: 'flex-end', gap: 3, height: 24 },

  panel: {
    width: 'min(340px, 92vw)',
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    padding: 16,
    borderRadius: 16,
    background: '#15161b',
    border: '1px solid #26272e',
  },
  hint: { fontSize: 11, color: '#7c828d', lineHeight: 1.4 },
  range: { width: '100%', cursor: 'pointer' },
  zoneTrack: {
    position: 'relative',
    width: '100%',
    height: 10,
    borderRadius: 5,
    background: '#26272e',
    marginTop: 2,
  },
  doneStats: { display: 'flex', gap: 8, fontSize: 14, color: '#cbd5e1', justifyContent: 'center' },
}
