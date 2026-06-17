import { useEffect, useRef, useState } from 'react'
import { Gauge as GaugeIcon, Timer, Play, Check, RotateCcw, ChevronsUp, ChevronsDown, Heart } from 'lucide-react'

/* ------------------------------------------------------------------ *
 * 러닝 뮤직박스 — 워치 러닝 타이머 프로토타입 (단일 컴포넌트)
 *
 * 비주얼: 레퍼런스(검정 타일 + 번트오렌지, 분절 링 게이지, 세로 바 미터,
 *        볼드 모노 숫자, 라이트그레이 알약 카드) 기반.
 *        강조색은 "선택한 BPM"으로 결정 — 느림=그린 → 빠름=번트오렌지.
 *
 * phase 흐름: windBPM → windTime → running ⇄ paused → done
 *  - 크라운 시뮬레이션: 휠 / 드래그 / 슬라이더로 "감기"(증가만, 비가역)
 *  - 2단계 감기: BPM → 시간(상한은 BPM이 결정)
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

// BPM별 음악 트랙 (public/music/ 에 파일을 넣으면 자동 재생)
// 선택한 목표 BPM과 가장 가까운 트랙을 사용.
// bpm 버킷은 100~180으로 균등 배치(선택 분포용). 괄호는 실측 템포(~)로,
// afconvert 디코드 + 자기상관 분석 결과. 느린 곡 → 빠른 곡 순서로 정렬.
const TRACKS = [
  { bpm: 100, title: 'Cooldown Gym Lo-Fi (~80)', src: '/music/cfl_turningpages-cooldown-gym-lofi-386748.mp3' },
  { bpm: 120, title: 'Slow Sport Beat (~96)', src: '/music/soundgallerybydmitrytaras-slow-sport-beat-426684.mp3' },
  { bpm: 140, title: 'Workout (~94)', src: '/music/prettyjohn1-workout-523744.mp3' },
  { bpm: 160, title: 'Upbeat Energetic Rock (~99/198)', src: '/music/soundgallerybydmitrytaras-upbeat-energetic-rock-250811.mp3' },
  { bpm: 180, title: 'Workout · Surfer (~121)', src: '/music/soundsurfer-workout-468928.mp3' },
]
const pickTrack = (bpm) =>
  TRACKS.reduce((a, b) => (Math.abs(b.bpm - bpm) < Math.abs(a.bpm - bpm) ? b : a))

// ---- 색: BPM → 색 (느림 그린 → 빠름 번트오렌지) -------------------
const BPM_STOPS = [
  [100, [56, 197, 110]], // 그린
  [120, [150, 193, 60]], // 라임
  [140, [228, 186, 58]], // 앰버
  [160, [226, 123, 47]], // 오렌지
  [180, [210, 78, 42]], // 번트오렌지
]
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
function bpmRgb(bpm) {
  const v = clamp(bpm, BPM_MIN, BPM_MAX)
  let a = BPM_STOPS[0]
  let b = BPM_STOPS[BPM_STOPS.length - 1]
  for (let i = 0; i < BPM_STOPS.length - 1; i++) {
    if (v >= BPM_STOPS[i][0] && v <= BPM_STOPS[i + 1][0]) {
      a = BPM_STOPS[i]
      b = BPM_STOPS[i + 1]
      break
    }
  }
  const t = (v - a[0]) / (b[0] - a[0] || 1)
  return a[1].map((c, i) => Math.round(c + (b[1][i] - c) * t))
}
const rgb = (c, alpha = 1) =>
  alpha >= 1 ? `rgb(${c[0]},${c[1]},${c[2]})` : `rgba(${c[0]},${c[1]},${c[2]},${alpha})`
const BPM_GRADIENT = `linear-gradient(90deg, ${BPM_STOPS.map((s) => rgb(s[1])).join(',')})`

// 화면 표시용 라벨
const LABELS = {
  windBPM: 'SET · BPM',
  windTime: 'SET · TIME',
  running: 'RUNNING',
  paused: 'PAUSED',
  done: 'DONE',
}

// ---- 유틸 ----------------------------------------------------------
const maxMinutesFor = (bpm) => Math.round(clamp(60 - (bpm - 100) * 0.6, 8, 60))
const pad = (n) => String(n).padStart(2, '0')
const mmss = (sec) => `${pad(Math.floor(sec / 60))}:${pad(Math.floor(sec % 60))}`

const MONO = "ui-monospace, 'SF Mono', 'Roboto Mono', Menlo, 'Cascadia Mono', monospace"

const KEYFRAMES = `
@keyframes wb-pop { from { transform: scale(0.88); opacity: 0 } to { transform: scale(1); opacity: 1 } }
@keyframes wb-pulse { 0%,100% { transform: scale(1) } 50% { transform: scale(1.14) } }
@keyframes wb-rise { from { transform: translateY(7px); opacity: 0 } to { transform: translateY(0); opacity: 1 } }
`

export default function App() {
  // 내부 phase: 'windBPM' | 'windTime' | 'run' | 'done'
  // (running ⇄ paused 는 존 이탈 여부로 파생)
  const [phase, setPhase] = useState('windBPM')

  // 설정값 (양방향 조절 가능, 리셋으로 초기화)
  const [bpm, setBpm] = useState(BPM_MIN)
  const [setMinutes, setSetMinutes] = useState(0)

  // 러닝 상태
  const [currentHR, setCurrentHR] = useState(BPM_MIN)
  const [elapsedInZone, setElapsedInZone] = useState(0)
  const [avgHR, setAvgHR] = useState(0) // 완주 후 평균 심박

  const targetHR = bpm // targetHR ≈ bpm 근사
  const maxMinutes = maxMinutesFor(bpm)
  const totalSec = setMinutes * 60

  const diff = currentHR - targetHR
  const absDiff = Math.abs(diff)
  const inZone = absDiff <= ZONE
  const clarity = clamp(1 - absDiff / 30, 0, 1)
  // 목표 심박 존 범위(±ZONE)
  const zoneLo = targetHR - ZONE
  const zoneHi = targetHR + ZONE

  // 존을 크게 벗어나면 일시정지(파생). 복귀하면 자동으로 다시 running.
  const isPaused = phase === 'run' && absDiff > PAUSE_OVER
  const viewPhase = phase === 'run' ? (isPaused ? 'paused' : 'running') : phase
  // 일시정지 방향: 심박이 목표보다 낮으면 더 빠르게(run faster), 높으면 천천히(slow down)
  const tooSlow = diff < 0

  // 일시정지(존 크게 이탈)에 진입하면 알림: 진동(모바일) + "딩" 사운드
  const dingRef = useRef(null)
  useEffect(() => {
    if (!isPaused) return
    navigator.vibrate?.([40, 30, 60])
    const ding = dingRef.current
    if (ding) {
      ding.currentTime = 0
      ding.play().catch(() => {}) // 자동재생 차단 시 조용히 무시
    }
  }, [isPaused])

  // 강조색 = BPM 색. 존 상태는 hue가 아니라 "강도(intensity)"로 표현.
  const accent = rgb(bpmRgb(bpm))
  const intensity =
    phase === 'run' ? (isPaused ? 0.16 : inZone ? 1 : 0.4) : 1
  // 현재 심박 상태색: 존 안=초록, 이탈=경고색(BPM색), 일시정지=회색
  const ZONE_GREEN = '#34c759'
  const statusColor = isPaused ? '#7a7a7a' : inZone ? ZONE_GREEN : accent

  // 인터벌 콜백에서 최신값을 읽기 위한 ref
  const hrRef = useRef(currentHR)
  const elapsedRef = useRef(0)
  const hrSumRef = useRef(0) // 평균 심박 누적용
  const hrCntRef = useRef(0)
  useEffect(() => {
    hrRef.current = currentHR
  }, [currentHR])
  useEffect(() => {
    elapsedRef.current = elapsedInZone
  }, [elapsedInZone])

  // ---- plop: 다이얼 한 칸 돌릴 때마다 나는 UI 햅틱 사운드 ----------
  const plopRef = useRef(null)
  const playPlop = () => {
    const a = plopRef.current
    if (!a) return
    a.volume = 0.6
    a.currentTime = 0
    a.play().catch(() => {})
  }
  const prevBpmRef = useRef(bpm)
  const prevMinRef = useRef(setMinutes)
  useEffect(() => {
    const d = bpm - prevBpmRef.current
    if (phase === 'windBPM' && d !== 0 && Math.abs(d) <= 12) playPlop() // 양방향, 리셋 점프 제외
    prevBpmRef.current = bpm
  }, [bpm, phase])
  useEffect(() => {
    const d = setMinutes - prevMinRef.current
    if (phase === 'windTime' && d !== 0 && Math.abs(d) <= 12) playPlop()
    prevMinRef.current = setMinutes
  }, [setMinutes, phase])

  // ---- 오디오 (Web Audio: clarity → 볼륨 + 로우패스 필터) ----------
  const audioRef = useRef(null)
  const audioCtxRef = useRef(null)
  const gainRef = useRef(null)
  const filterRef = useRef(null)
  const trackSrcRef = useRef(null)

  const ensureAudioGraph = () => {
    if (audioCtxRef.current || !audioRef.current) return
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const srcNode = ctx.createMediaElementSource(audioRef.current)
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 20000
    const gain = ctx.createGain()
    gain.gain.value = 0
    srcNode.connect(filter)
    filter.connect(gain)
    gain.connect(ctx.destination)
    audioCtxRef.current = ctx
    filterRef.current = filter
    gainRef.current = gain
  }

  // 1초 틱: run + inZone 일 때만 시간 누적, 목표 도달 시 done
  useEffect(() => {
    if (phase !== 'run') return
    const id = setInterval(() => {
      if (Math.abs(hrRef.current - targetHR) > ZONE) return
      // 존 안에서 달린 심박을 평균에 누적
      hrSumRef.current += hrRef.current
      hrCntRef.current += 1
      const next = Math.min(elapsedRef.current + 1, totalSec || Infinity)
      elapsedRef.current = next
      setElapsedInZone(next)
      if (totalSec > 0 && next >= totalSec) {
        setAvgHR(Math.round(hrSumRef.current / Math.max(1, hrCntRef.current)))
        setPhase('done')
      }
    }, 1000)
    return () => clearInterval(id)
  }, [phase, targetHR, totalSec])

  // 오디오 동적 제어: clarity → 볼륨 / 로우패스(흐릿함)
  useEffect(() => {
    const ctx = audioCtxRef.current
    const gain = gainRef.current
    const filter = filterRef.current
    const el = audioRef.current
    if (!ctx || !gain || !filter || !el) return
    const t = ctx.currentTime
    if (phase === 'run' && !isPaused) {
      if (el.paused) el.play().catch(() => {})
      gain.gain.setTargetAtTime(0.15 + clarity * 0.85, t, 0.12)
      filter.frequency.setTargetAtTime(500 + clarity * clarity * 19500, t, 0.12)
    } else {
      gain.gain.setTargetAtTime(0, t, 0.12)
      el.pause()
    }
  }, [phase, isPaused, clarity])

  useEffect(() => () => audioCtxRef.current?.close(), [])

  // ---- 크라운 조절 (양방향) ---------------------------------------
  const windBpm = (deltaSteps) => {
    if (phase !== 'windBPM' || deltaSteps === 0) return
    setBpm((v) => clamp(v + deltaSteps, BPM_MIN, BPM_MAX))
  }
  const windTime = (deltaSteps) => {
    if (phase !== 'windTime' || deltaSteps === 0) return
    setSetMinutes((v) => clamp(v + deltaSteps, 0, maxMinutes))
  }

  const onWheel = (e) => {
    if (phase !== 'windBPM' && phase !== 'windTime') return
    const steps = e.deltaY < 0 ? 1 : -1 // 위로=증가, 아래로=감소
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
    while (dragRef.current.acc <= -STEP_PX) {
      dragRef.current.acc += STEP_PX
      if (phase === 'windBPM') windBpm(-1)
      else windTime(-1)
    }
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
    hrSumRef.current = 0
    hrCntRef.current = 0
    setAvgHR(0)
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.currentTime = 0
    }
  }
  const goWindTime = () => setPhase('windTime')
  const startRun = () => {
    if (setMinutes < MIN_MINUTES) return
    setCurrentHR(targetHR)
    setElapsedInZone(0)
    elapsedRef.current = 0
    hrSumRef.current = 0
    hrCntRef.current = 0
    setAvgHR(0)
    setPhase('run')

    const el = audioRef.current
    if (el) {
      const track = pickTrack(bpm)
      if (trackSrcRef.current !== track.src) {
        el.src = track.src
        trackSrcRef.current = track.src
      }
      el.loop = true
      ensureAudioGraph()
      audioCtxRef.current?.resume()
      el.play().catch(() => {})
    }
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
  const remaining = Math.max(0, totalSec - elapsedInZone)
  const winding = phase === 'windBPM' || phase === 'windTime'
  // 현재 감고 있는 값 (크라운 결 스크롤에 사용)
  const windValue = phase === 'windBPM' ? bpm : phase === 'windTime' ? setMinutes : 0

  // ================================================================
  return (
    <div style={S.page}>
      <style>{KEYFRAMES}</style>
      <audio ref={audioRef} preload="auto" />
      <audio ref={plopRef} src="/music/plop.mp3" preload="auto" />
      {/* 존 이탈(일시정지) 알림용 효과음 */}
      <audio ref={dingRef} src="/music/lesiakower-ding-sound-246413.mp3" preload="auto" />

      <div style={S.header}>
        <h1 style={S.title}>RUNNING MUSICBOX</h1>
        <p style={S.subtitle}>심박이 목표 zone에 들어야 음악과 시간이 흐릅니다</p>
        <p style={S.soundHint}>🔊 사운드를 켜고 봐주세요 — 음악과 알림음이 재생됩니다</p>
      </div>

      {/* ---- 워치 (애플워치 프레임) ---- */}
      <div style={S.watchBody} onWheel={onWheel}>
        {/* 디지털 크라운 (결이 감을수록 스크롤되어 도는 느낌) */}
        <div
          title="위로 드래그 / 휠로 조절"
          onPointerDown={onCrownPointerDown}
          onPointerMove={onCrownPointerMove}
          onPointerUp={onCrownPointerUp}
          onPointerCancel={onCrownPointerUp}
          style={{
            ...S.crown,
            cursor: winding ? 'ns-resize' : 'default',
            backgroundPosition: `0px ${-windValue * 2}px`,
            boxShadow: winding
              ? `inset 0 0 2px #000, -3px 0 9px ${rgb(bpmRgb(bpm), 0.7)}`
              : 'inset 0 0 2px #000',
          }}
        />
        <div style={S.sideButton} />

        {/* 스크린 */}
        <div style={S.screen}>
          {/* 상단 라벨 */}
          <div style={S.topRow}>
            <span style={{ ...S.phaseLabel, color: rgb(bpmRgb(bpm), intensity) }}>
              {LABELS[viewPhase]}
            </span>
            <span style={S.bpmTag}>{bpm}<span style={S.bpmTagUnit}> BPM</span></span>
          </div>

          {/* 분절 링 게이지 + 중앙 숫자 */}
          <SegDial progress={progress} accent={accent} intensity={intensity}>
            <CenterContent
              phase={viewPhase}
              bpm={bpm}
              setMinutes={setMinutes}
              remaining={remaining}
              currentHR={currentHR}
              accent={accent}
              intensity={intensity}
              inZone={inZone}
            />
          </SegDial>

          {/* 하단: 음악 레벨 미터 / 정보 */}
          <BottomStrip
            phase={viewPhase}
            clarity={clarity}
            accent={accent}
            intensity={intensity}
            targetHR={targetHR}
            maxMinutes={maxMinutes}
            setMinutes={setMinutes}
            avgHR={avgHR}
          />

          {/* 일시정지 알림 오버레이 */}
          {viewPhase === 'paused' && (
            <div style={{ ...S.pauseOverlay, animation: 'wb-pop 0.22s ease-out' }}>
              <div style={{ color: accent, animation: 'wb-pulse 0.9s ease-in-out infinite' }}>
                {tooSlow ? <ChevronsUp size={36} strokeWidth={2.5} /> : <ChevronsDown size={36} strokeWidth={2.5} />}
              </div>
              <div style={{ ...S.pauseTitle, color: accent }}>PAUSED</div>
              <div style={S.pauseComment}>{tooSlow ? 'run faster' : 'slow down'}</div>
            </div>
          )}
        </div>
      </div>

      {/* ---- 컨트롤 카드 (라이트그레이 알약) ---- */}
      <div style={S.card}>
        {phase === 'windBPM' && (
          <>
            <div style={S.cardLabel}>
              <span style={{ color: accent, display: 'flex' }}><GaugeIcon size={16} /></span>
              목표 BPM 설정
            </div>
            <RotaryKnob
              value={bpm}
              min={BPM_MIN}
              max={BPM_MAX}
              unit="BPM"
              accent={accent}
              onWind={(v) => setBpm(clamp(v, BPM_MIN, BPM_MAX))}
            />
            <div style={S.legendWrap}>
              <span style={S.legendCap}>느림</span>
              <span style={{ ...S.legendBar, background: BPM_GRADIENT }} />
              <span style={S.legendCap}>빠름</span>
            </div>
            <p style={S.hint}>노브를 돌려서 설정 — 양방향 모두 가능. 워치 크라운·휠도 동일하게 작동, 색은 BPM이 결정합니다.</p>
            <button style={btnPrimary} onClick={goWindTime}>
              시간 설정으로 →
            </button>
          </>
        )}

        {phase === 'windTime' && (
          <>
            <div style={S.cardLabel}>
              <span style={{ color: accent, display: 'flex' }}><Timer size={16} /></span>
              러닝 시간 설정 · 최대 {maxMinutes}분
            </div>
            <RotaryKnob
              value={setMinutes}
              min={0}
              max={maxMinutes}
              unit="MIN"
              accent={accent}
              onWind={(v) => setSetMinutes((p) => clamp(Math.max(p, v), 0, maxMinutes))}
            />
            <p style={S.hint}>노브/크라운을 돌려 설정 — 양방향 가능. 상한은 BPM이 결정 — max = clamp(60 − (bpm−100)×0.6, 8, 60)</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={btnGhost} onClick={() => setPhase('windBPM')}>← BPM</button>
              <button
                style={{ ...btnPrimary, flex: 1, opacity: setMinutes < MIN_MINUTES ? 0.45 : 1 }}
                onClick={startRun}
                disabled={setMinutes < MIN_MINUTES}
              >
                <Play size={15} fill="#0a0a0a" /> 러닝 시작
              </button>
            </div>
          </>
        )}

        {phase === 'run' && (
          <>
            <div style={S.chipRow}>
              <span style={{ ...S.chip, color: statusColor, borderColor: statusColor }}>
                <Heart size={12} fill={inZone ? ZONE_GREEN : 'none'} strokeWidth={2.5} />
                현재 {currentHR}
                {inZone && <Check size={13} strokeWidth={3.5} />}
              </span>
              <span style={{ ...S.chip, ...S.chipMuted }}>
                목표 {targetHR} · zone {zoneLo}–{zoneHi}
              </span>
            </div>
            <div style={S.cardValue}>
              {mmss(remaining)}
              <span style={S.cardUnit}>LEFT</span>
            </div>
            <div style={S.sliderCap}>
              <Heart size={13} color={statusColor} fill={inZone ? ZONE_GREEN : 'none'} strokeWidth={2.5} />
              슬라이더로 심박수를 임의로 조절해보세요 — 초록 구간이 목표 zone
            </div>
            <HRSlider
              value={currentHR}
              min={HR_MIN}
              max={HR_MAX}
              zoneLo={zoneLo}
              zoneHi={zoneHi}
              color={statusColor}
              onChange={setCurrentHR}
            />
            <p style={S.hint}>
              {inZone
                ? `목표 zone 안 (${zoneLo}–${zoneHi} BPM) — 음악·시간 진행 중`
                : isPaused
                  ? `목표 zone을 크게 벗어남 — 일시정지 (${zoneLo}–${zoneHi} 복귀 시 자동 재개)`
                  : `zone 가장자리 — 음악이 흐릿해요. ${zoneLo}–${zoneHi} BPM 안으로`}
            </p>
            <button style={btnGhost} onClick={reset}><RotateCcw size={15} /> 리셋</button>
          </>
        )}

        {phase === 'done' && (
          <>
            <CardHead icon={<Check size={16} />} label="목표 달성 — 음악 한 곡 완성" value={`${setMinutes}`} unit="MIN" accent={accent} />
            <p style={S.hint}>BPM {bpm} · {setMinutes}분 완주 🎵</p>
            <button style={btnPrimary} onClick={reset}><RotateCcw size={15} /> 처음부터</button>
          </>
        )}
      </div>
    </div>
  )
}

/* ---------------- 하위 프레젠테이션 컴포넌트 ---------------- */

// 분절 링 게이지 (SVG, 레퍼런스의 dash 카운트다운 링)
function SegDial({ progress, accent, intensity, children }) {
  const size = 120
  const cx = size / 2
  const cy = size / 2
  const rOuter = size / 2 - 3
  const rInner = rOuter - 13
  const TICKS = 48
  const filled = Math.round(progress * TICKS)
  const ticks = Array.from({ length: TICKS }, (_, i) => {
    const ang = (-90 + (i / TICKS) * 360) * (Math.PI / 180)
    const x1 = cx + rInner * Math.cos(ang)
    const y1 = cy + rInner * Math.sin(ang)
    const x2 = cx + rOuter * Math.cos(ang)
    const y2 = cy + rOuter * Math.sin(ang)
    const on = i < filled
    const lead = i === filled - 1
    return (
      <line
        key={i}
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke={on ? accent : 'rgba(255,255,255,0.10)'}
        strokeWidth={3}
        strokeLinecap="round"
        style={{
          opacity: on ? 0.45 + intensity * 0.55 : 1,
          filter: lead ? `drop-shadow(0 0 5px ${accent})` : 'none',
          transition: 'stroke 0.25s ease, opacity 0.25s ease',
        }}
      />
    )
  })
  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      <svg width={size} height={size}>{ticks}</svg>
      <div style={S.dialCenter}>{children}</div>
    </div>
  )
}

function CenterContent({ phase, bpm, setMinutes, remaining, currentHR, accent, intensity, inZone }) {
  const tint = rgb([255, 255, 255], 1) // 기본 흰색 숫자(레퍼런스), 강조는 accent
  if (phase === 'windBPM')
    return (
      <>
        <div style={{ ...S.bigNum, color: accent }}>{bpm}</div>
        <div style={S.unitSmall}>BPM</div>
      </>
    )
  if (phase === 'windTime')
    return (
      <>
        <div style={{ ...S.bigNum, color: accent }}>{setMinutes}</div>
        <div style={S.unitSmall}>MIN</div>
      </>
    )
  if (phase === 'done')
    return (
      <>
        <Check size={38} color={accent} strokeWidth={2.5} />
        <div style={{ ...S.unitSmall, marginTop: 4 }}>DONE</div>
      </>
    )
  // running / paused
  return (
    <>
      <div style={{ ...S.timeNum, color: inZone ? accent : tint, opacity: intensity }}>{mmss(remaining)}</div>
      <div style={S.hrLine}>
        <span style={{ width: 6, height: 6, borderRadius: 6, background: accent, opacity: intensity }} />
        {currentHR} BPM
      </div>
    </>
  )
}

// 하단 음악 레벨 미터 (레퍼런스의 세로 바 미터) / 완주 메시지
function BottomStrip({ phase, clarity, accent, intensity, targetHR, maxMinutes, setMinutes, avgHR }) {
  if (phase === 'windBPM') return <div style={S.bottomInfo}>TARGET ≈ {targetHR}</div>
  if (phase === 'windTime') return <div style={S.bottomInfo}>MAX {maxMinutes} MIN</div>
  if (phase === 'done')
    return (
      <div style={S.doneMsg}>
        {setMinutes}분 동안<br />
        평균 <b style={{ color: accent }}>{avgHR || targetHR}</b> BPM으로 달렸어!
      </div>
    )
  return <BarMeter value={clarity} accent={accent} intensity={intensity} />
}

function BarMeter({ value, accent, intensity, count = 18 }) {
  const filled = Math.round(clamp(value, 0, 1) * count)
  return (
    <div style={S.meter}>
      {Array.from({ length: count }, (_, i) => {
        const on = i < filled
        return (
          <span
            key={i}
            style={{
              width: 3,
              height: 18,
              borderRadius: 1.5,
              background: on ? accent : 'rgba(255,255,255,0.12)',
              opacity: on ? 0.5 + intensity * 0.5 : 1,
              transition: 'background 0.2s ease, opacity 0.2s ease',
            }}
          />
        )
      })}
    </div>
  )
}

// 심박 슬라이더 = 트랙에 허용 zone(초록 구간)을 직접 표시하는 단일 컨트롤
function HRSlider({ value, min, max, zoneLo, zoneHi, color, onChange }) {
  const ref = useRef(null)
  const dragging = useRef(false)
  const pct = (v) => ((clamp(v, min, max) - min) / (max - min)) * 100
  const fromX = (clientX) => {
    const r = ref.current.getBoundingClientRect()
    const t = clamp((clientX - r.left) / r.width, 0, 1)
    onChange(Math.round(min + t * (max - min)))
  }
  const down = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dragging.current = true
    fromX(e.clientX)
  }
  const move = (e) => dragging.current && fromX(e.clientX)
  const up = (e) => {
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    dragging.current = false
  }
  const zL = pct(zoneLo)
  const zH = pct(zoneHi)
  return (
    <div
      style={S.hrWrap}
      role="slider"
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <div ref={ref} style={S.hrInner}>
        <div style={S.hrTrack} />
        <div style={{ ...S.hrZone, left: `${zL}%`, width: `${zH - zL}%` }} />
        <div style={{ ...S.hrThumb, left: `${pct(value)}%`, background: color }} />
      </div>
    </div>
  )
}

// 돌리는 크라운 노브 (레퍼런스의 검정/오렌지 로터리). 시계방향=감기, 비가역 래칫.
function RotaryKnob({ value, min, max, unit, accent, onWind }) {
  const ref = useRef(null)
  const st = useRef(null)
  const span = max - min || 1
  const SWEEP = 270 // 노브 가동 범위(°): 7시 → 위 → 5시
  const degPerUnit = SWEEP / span
  const pointerAngle = -135 + (clamp(value, min, max) - min) * degPerUnit

  const angleAt = (e) => {
    const r = ref.current.getBoundingClientRect()
    const cx = r.left + r.width / 2
    const cy = r.top + r.height / 2
    return (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI
  }
  const norm = (d) => ((d + 540) % 360) - 180 // -180..180

  const down = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    st.current = { prev: angleAt(e), acc: 0 }
  }
  const move = (e) => {
    if (!st.current) return
    const a = angleAt(e)
    st.current.acc += norm(a - st.current.prev)
    st.current.prev = a
    const steps = Math.trunc(st.current.acc / degPerUnit) // 양방향
    if (steps !== 0) {
      st.current.acc -= steps * degPerUnit
      onWind(value + steps)
    }
  }
  const up = (e) => {
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    st.current = null
  }

  return (
    <div style={S.knobWrap}>
      <div
        ref={ref}
        role="slider"
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        title="돌려서 설정 (양방향)"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onWheel={(e) => onWind(value + (e.deltaY < 0 ? 1 : -1))}
        style={S.knob}
      >
        {/* 결(knurling) 링 — 값에 따라 회전 */}
        <div style={{ ...S.knobRidge, transform: `rotate(${pointerAngle}deg)` }} />
        <div style={S.knobFace} />
        {/* 포인터 */}
        <div style={{ ...S.knobPointerWrap, transform: `rotate(${pointerAngle}deg)` }}>
          <span style={{ ...S.knobPointer, background: accent, boxShadow: `0 0 7px ${accent}` }} />
        </div>
        {/* 중앙 값 */}
        <div style={S.knobCenter}>
          <span style={{ ...S.knobValue, color: accent }}>{value}</span>
          <span style={S.knobUnit}>{unit}</span>
        </div>
      </div>
      <span style={S.knobHint}>⟳ 돌려서 설정</span>
    </div>
  )
}

function CardHead({ icon, label, value, unit, accent }) {
  return (
    <div style={S.cardHead}>
      <div style={S.cardLabel}>
        <span style={{ color: accent, display: 'flex' }}>{icon}</span>
        {label}
      </div>
      <div style={S.cardValue}>
        {value}
        <span style={S.cardUnit}>{unit}</span>
      </div>
    </div>
  )
}

/* ---------------- 스타일 ---------------- */
const btnPrimary = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  width: '100%',
  padding: '11px 14px',
  borderRadius: 999,
  border: 'none',
  background: '#e8e6e0', // 뉴트럴
  color: '#16140f',
  fontWeight: 800,
  fontSize: 14,
  letterSpacing: '0.01em',
  cursor: 'pointer',
}
const btnGhost = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '11px 16px',
  borderRadius: 999,
  border: '1.5px solid rgba(255,255,255,0.22)',
  background: 'transparent',
  color: '#e8e6e0',
  fontWeight: 700,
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
    gap: 22,
    padding: '40px 16px 56px',
    background: '#070707',
    color: '#f2f0ea',
    fontFamily: "'Helvetica Neue', Helvetica, Arial, system-ui, sans-serif",
  },
  header: { textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 6 },
  title: { margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '0.14em' },
  subtitle: { margin: 0, fontSize: 12.5, color: '#7d7a72', letterSpacing: '0.01em' },
  soundHint: { margin: 0, fontSize: 11.5, color: '#e27b2f', fontWeight: 600, letterSpacing: '0.01em' },

  // 워치
  watchBody: {
    position: 'relative',
    width: 198,
    height: 236,
    borderRadius: 50,
    background: 'linear-gradient(155deg, #34353a, #121214)',
    boxShadow: '0 22px 60px rgba(0,0,0,0.65), inset 0 0 0 2px #3c3c40',
    padding: 12,
    boxSizing: 'border-box',
  },
  crown: {
    position: 'absolute',
    right: -8,
    top: 76,
    width: 11,
    height: 44,
    borderRadius: 4,
    // 가로 결(knurling) — backgroundPosition 을 움직여 도는 느낌
    background:
      'repeating-linear-gradient(0deg, #7a7a7a 0px, #7a7a7a 1px, #303030 1px, #303030 3.5px)',
    backgroundSize: '100% 7px',
    boxShadow: 'inset 0 0 2px #000',
    touchAction: 'none',
    transition: 'background-position 0.05s linear',
  },

  // 로터리 노브
  knobWrap: { alignSelf: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '2px 0' },
  knob: {
    position: 'relative',
    width: 122,
    height: 122,
    borderRadius: 999,
    background: 'radial-gradient(circle at 50% 36%, #262626, #050505 72%)',
    boxShadow: '0 7px 18px rgba(0,0,0,0.5), inset 0 1px 1px rgba(255,255,255,0.08)',
    cursor: 'grab',
    touchAction: 'none',
    userSelect: 'none',
  },
  knobRidge: {
    position: 'absolute',
    inset: 4,
    borderRadius: 999,
    background:
      'repeating-conic-gradient(rgba(255,255,255,0.18) 0deg 2deg, rgba(0,0,0,0) 2deg 6deg)',
    transition: 'transform 0.07s linear',
  },
  knobFace: {
    position: 'absolute',
    inset: 22,
    borderRadius: 999,
    background: 'radial-gradient(circle at 50% 40%, #1d1d1d, #090909)',
    boxShadow: 'inset 0 2px 4px rgba(0,0,0,0.8), 0 1px 0 rgba(255,255,255,0.05)',
  },
  knobPointerWrap: { position: 'absolute', inset: 0, borderRadius: 999, transition: 'transform 0.07s linear' },
  knobPointer: { position: 'absolute', top: 8, left: 'calc(50% - 3px)', width: 6, height: 15, borderRadius: 3 },
  knobCenter: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
  knobValue: { fontFamily: MONO, fontSize: 30, fontWeight: 800, lineHeight: 1, letterSpacing: '-0.02em' },
  knobUnit: { fontFamily: MONO, fontSize: 9, fontWeight: 700, color: '#6f6f6f', letterSpacing: '0.16em', marginTop: 3 },
  knobHint: { fontSize: 11, fontWeight: 700, color: '#6f6c63', letterSpacing: '0.02em' },
  sideButton: {
    position: 'absolute',
    right: -5,
    top: 132,
    width: 6,
    height: 48,
    borderRadius: 4,
    background: 'linear-gradient(180deg, #4a4a4e, #1a1a1c)',
  },
  screen: {
    position: 'relative',
    width: '100%',
    height: '100%',
    borderRadius: 40,
    background: '#000',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '14px 14px 20px',
    boxSizing: 'border-box',
    overflow: 'hidden',
  },
  pauseOverlay: {
    position: 'absolute',
    inset: 0,
    borderRadius: 40,
    background: 'rgba(0,0,0,0.9)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    padding: 16,
    textAlign: 'center',
  },
  pauseTitle: { fontFamily: MONO, fontSize: 22, fontWeight: 800, letterSpacing: '0.22em', marginLeft: '0.22em' },
  pauseComment: { fontFamily: MONO, fontSize: 12.5, fontWeight: 600, color: '#c7c4bc', letterSpacing: '0.04em', marginTop: 2 },
  topRow: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  phaseLabel: { fontFamily: MONO, fontSize: 10, fontWeight: 700, letterSpacing: '0.12em' },
  bpmTag: { fontFamily: MONO, fontSize: 11, fontWeight: 700, color: '#7a7a7a' },
  bpmTagUnit: { fontSize: 9, color: '#555' },

  dialCenter: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bigNum: { fontFamily: MONO, fontSize: 32, fontWeight: 800, lineHeight: 1, letterSpacing: '-0.02em' },
  timeNum: { fontFamily: MONO, fontSize: 24, fontWeight: 800, lineHeight: 1, fontVariantNumeric: 'tabular-nums' },
  unitSmall: { fontFamily: MONO, fontSize: 11, color: '#6f6f6f', marginTop: 4, fontWeight: 700, letterSpacing: '0.14em' },
  hrLine: { fontFamily: MONO, fontSize: 11, color: '#9a9a9a', marginTop: 5, display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 },
  bottomInfo: { fontFamily: MONO, fontSize: 10, color: '#6f6f6f', height: 18, display: 'flex', alignItems: 'center', letterSpacing: '0.1em' },
  meter: { display: 'flex', alignItems: 'center', gap: 3, height: 18 },
  doneMsg: { fontSize: 11.5, fontWeight: 600, color: '#cfccc4', textAlign: 'center', lineHeight: 1.55, padding: '0 6px', animation: 'wb-rise 0.4s ease-out both' },

  // 컨트롤 카드 (다크 모드)
  card: {
    width: 'min(340px, 92vw)',
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
    padding: 20,
    borderRadius: 26,
    background: '#141518',
    color: '#e8e6e0',
    border: '1px solid #26272b',
  },
  cardHead: { display: 'flex', flexDirection: 'column', gap: 6 },
  cardLabel: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 600, color: '#a3a097' },
  cardValue: { fontFamily: MONO, fontSize: 38, fontWeight: 800, lineHeight: 1, letterSpacing: '-0.02em', display: 'flex', alignItems: 'baseline', gap: 6, color: '#f2f0ea' },
  cardUnit: { fontSize: 12, fontWeight: 700, color: '#76746c', letterSpacing: '0.08em' },

  chipRow: { display: 'flex', gap: 8, flexWrap: 'nowrap', alignItems: 'center' },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    flex: '0 0 auto',
    whiteSpace: 'nowrap',
    fontFamily: MONO,
    fontSize: 12.5,
    fontWeight: 700,
    padding: '6px 11px',
    borderRadius: 999,
    border: '1.5px solid',
    background: 'rgba(255,255,255,0.04)',
    lineHeight: 1,
  },
  chipMuted: { color: '#9a978f', borderColor: '#34353b', background: 'transparent' },
  sliderCap: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 600, color: '#9a978f', marginBottom: -4 },

  hint: { margin: 0, fontSize: 11.5, color: '#85827a', lineHeight: 1.45 },
  range: { width: '100%', cursor: 'pointer' },

  legendWrap: { display: 'flex', alignItems: 'center', gap: 8, marginTop: -4 },
  legendCap: { fontSize: 10, fontWeight: 700, color: '#8a877d', letterSpacing: '0.04em' },
  legendBar: { flex: 1, height: 6, borderRadius: 3 },

  hrWrap: { position: 'relative', width: '100%', height: 26, padding: '0 10px', boxSizing: 'border-box', touchAction: 'none', cursor: 'pointer' },
  hrInner: { position: 'absolute', left: 10, right: 10, top: 0, bottom: 0 },
  hrTrack: { position: 'absolute', top: '50%', left: 0, right: 0, transform: 'translateY(-50%)', height: 8, borderRadius: 4, background: 'rgba(255,255,255,0.08)' },
  hrZone: {
    position: 'absolute',
    top: '50%',
    transform: 'translateY(-50%)',
    height: 8,
    borderRadius: 4,
    boxSizing: 'border-box',
    background: 'rgba(52,199,89,0.28)',
    border: '1.5px solid #34c759',
  },
  hrThumb: {
    position: 'absolute',
    top: '50%',
    transform: 'translate(-50%, -50%)',
    width: 18,
    height: 18,
    borderRadius: '50%',
    border: '2px solid #0c0d10',
    boxShadow: '0 0 0 1px rgba(255,255,255,0.15), 0 1px 3px rgba(0,0,0,0.5)',
    transition: 'background 0.2s ease',
  },
}
