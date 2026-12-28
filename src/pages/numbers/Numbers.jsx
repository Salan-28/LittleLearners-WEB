import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'

// ---------- Login check ----------
const API_URL = `${import.meta.env.VITE_API_URL || 'http://localhost:3000/api'}/user`

// True only if there is a token and it has not expired
const isLoggedIn = () => {
  try {
    const part = localStorage.getItem('token').split('.')[1]
    const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')))
    return payload.role === 'user' && payload.exp * 1000 > Date.now()
  } catch {
    return false
  }
}

const authHeaders = () => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${localStorage.getItem('token')}`,
})

const PASS_MARK = 50 // guests, Nursery and Kindergarten
const CLASS_PASS_MARKS = { LKG: 70, UKG: 80 }
const MAX_DISTANCE = 0.25 // $P distance that counts as 0% accurate
const TOLERANCE = 32 // how far (px) a child may stray from the guide

// ---------- $P Point-Cloud Recogniser (Vatavu, Anthony and Wobbrock, 2012) ----------
// Each number is a list of strokes on a grid 6 tall: "x,y x,y | x,y x,y"
const NUMBERS = {
  1: '1,1.2 2.2,0 2.2,6',
  2: '.3,1.4 .8,.4 2,0 3.2,.4 3.7,1.4 3.3,2.5 0,6 4,6',
  3: '.4,.8 1.3,.1 2.5,0 3.5,.7 3.5,2 2.7,2.8 1.5,3 2.7,3.2 3.7,4 3.7,5.2 2.7,5.9 1.4,6 .3,5.3',
  4: '3,6 3,0 0,4 4,4',
  5: '3.7,0 .6,0 .4,2.8 1.5,2.3 2.7,2.4 3.7,3.2 3.9,4.3 3.4,5.4 2.3,6 1.2,5.9 .3,5.2',
  6: '3.4,.3 2.2,0 1.1,.6 .4,1.8 .1,3.5 .4,5 1.2,5.8 2.2,6 3.3,5.6 3.8,4.6 3.5,3.4 2.5,2.8 1.3,2.9 .2,3.8',
  7: '0,0 4,0 1.3,6',
  8: '2,0 .8,.4 .5,1.4 .9,2.4 2,3 3.2,3.6 3.7,4.6 3.2,5.6 2,6 .8,5.6 .3,4.6 .8,3.6 2,3 3.1,2.4 3.5,1.4 3.2,.4 2,0',
  9: '3.7,1.2 3,.2 2,0 .9,.4 .3,1.5 .6,2.7 1.7,3.2 2.9,2.9 3.7,1.9 3.7,1.2 3.6,6',
  10: '-2,1.2 -.8,0 -.8,6 | 3.5,0 2.4,.5 1.8,1.8 1.7,3 1.8,4.2 2.4,5.5 3.5,6 4.6,5.5 5.2,4.2 5.3,3 5.2,1.8 4.6,.5 3.5,0',
}

const POINTS = 64

const numberStrokes = (number) =>
  NUMBERS[number].split('|').map((stroke) =>
    stroke.trim().split(' ').map((pair) => {
      const [x, y] = pair.split(',').map(Number)
      return { x: 150 + x * 50, y: 50 + y * 50 } // position on the 500 x 400 canvas
    })
  )

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

// Step 1: resample to evenly spaced points (gaps between strokes are not counted)
const resample = (strokes, n) => {
  const length = strokes.reduce(
    (sum, s) => sum + s.slice(1).reduce((t, p, i) => t + distance(s[i], p), 0), 0
  )
  if (!length) return null

  const step = length / (n - 1)
  const result = [strokes[0][0]]
  let travelled = 0

  strokes.forEach((stroke) => {
    let previous = stroke[0]
    for (let i = 1; i < stroke.length; i++) {
      const current = stroke[i]
      let d = distance(previous, current)
      while (travelled + d >= step && d > 0) {
        const t = (step - travelled) / d
        previous = {
          x: previous.x + t * (current.x - previous.x),
          y: previous.y + t * (current.y - previous.y),
        }
        result.push(previous)
        d = distance(previous, current)
        travelled = 0
      }
      travelled += d
      previous = current
    }
  })

  while (result.length < n) result.push(strokes.at(-1).at(-1))
  return result.slice(0, n)
}

// Steps 2 and 3: scale to a unit size, then move the centre to (0, 0)
const normalise = (strokes) => {
  const points = resample(strokes, POINTS)
  if (!points) return null

  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const size = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY)
  const scaled = points.map((p) => ({ x: (p.x - minX) / size, y: (p.y - minY) / size }))
  const cx = scaled.reduce((sum, p) => sum + p.x, 0) / POINTS
  const cy = scaled.reduce((sum, p) => sum + p.y, 0) / POINTS

  return scaled.map((p) => ({ x: p.x - cx, y: p.y - cy }))
}

// Step 4: greedy weighted matching of one point cloud to another
const cloudDistance = (a, b, start) => {
  const unmatched = [...b]
  let sum = 0

  for (let k = 0; k < POINTS; k++) {
    const point = a[(start + k) % POINTS]
    let best = 0
    for (let j = 1; j < unmatched.length; j++) {
      if (distance(point, unmatched[j]) < distance(point, unmatched[best])) best = j
    }
    sum += (1 - k / POINTS) * distance(point, unmatched[best])
    unmatched.splice(best, 1)
  }

  return sum / ((POINTS + 1) / 2) // weighted average distance
}

const greedyCloudMatch = (a, b) => {
  const step = Math.floor(Math.sqrt(POINTS))
  let min = Infinity

  for (let i = 0; i < POINTS; i += step) {
    min = Math.min(min, cloudDistance(a, b, i), cloudDistance(b, a, i))
  }
  return min
}

const TEMPLATES = Object.keys(NUMBERS).map((name) => ({ name, points: normalise(numberStrokes(name)) }))

// $P ignores position and size, so also check that the drawing follows the guide.
// Returns the share of points in "from" that are close to any point in "to".
const nearShare = (from, to) =>
  from.filter((a) => to.some((b) => distance(a, b) <= TOLERANCE)).length / from.length

const followsGuide = (number, strokes) => {
  const drawn = resample(strokes, 128)
  const guide = resample(numberStrokes(number), 128)
  const covered = Math.min(1, nearShare(guide, drawn) / 0.9)
  const neat = Math.min(1, nearShare(drawn, guide) / 0.9)
  // Every stroke of the number must be traced, such as the middle bar of A
  const complete = numberStrokes(number).every(
    (stroke) => nearShare(resample([stroke], 32), drawn) >= 0.75
  )
  const score = (covered * neat) ** 2
  return complete ? score : Math.min(score, 0.49)
}

// Returns { accuracy: 0-100, recognised: the closest number }
const recognise = (number, strokes) => {
  const points = normalise(strokes)
  if (!points) return { accuracy: 0, recognised: null }

  const matches = TEMPLATES.map((t) => ({
    name: t.name,
    score: Math.max(0, Math.round(100 * (1 - greedyCloudMatch(points, t.points) / MAX_DISTANCE))),
  })).sort((a, b) => b.score - a.score)

  const best = matches[0]
  let accuracy = matches.find((m) => m.name === number).score
  accuracy = Math.round(accuracy * followsGuide(number, strokes))
  // Clearly looks like a different number, so it cannot pass
  if (best.score - accuracy > 10) accuracy = Math.min(accuracy, PASS_MARK - 1)

  return { accuracy, recognised: best.name }
}

const drawStroke = (ctx, points, lineWidth, color) => {
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  points.forEach((p) => ctx.lineTo(p.x, p.y))
  ctx.stroke()
}

// The faint guide is drawn from the same strokes the recogniser compares against
const drawGuide = (ctx, number) =>
  numberStrokes(number).forEach((stroke) => drawStroke(ctx, stroke, 36, '#e8e8e8'))

// ---------- Tracing panel ----------
const button =
  'px-[22px] py-[12px] border-2 rounded-[15px] text-base font-black cursor-pointer disabled:opacity-50 disabled:cursor-default'

// Give this component key={number} so it starts fresh for each number
function TracingPanel({ number, passMark, onResult, onNext, onClose }) {
  const canvasRef = useRef(null)
  const strokesRef = useRef([])
  const drawingRef = useRef(false)
  const [hasDrawn, setHasDrawn] = useState(false)
  const [accuracy, setAccuracy] = useState(null)
  const [recognised, setRecognised] = useState(null)

  const passed = accuracy !== null && accuracy >= passMark

  const reset = () => {
    const ctx = canvasRef.current.getContext('2d')
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    drawGuide(ctx, number)
    strokesRef.current = []
    drawingRef.current = false
    setHasDrawn(false)
    setAccuracy(null)
  }

  useEffect(() => {
    drawGuide(canvasRef.current.getContext('2d'), number)
  }, [number])

  const position = (event) => {
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left - canvas.clientLeft) * (canvas.width / canvas.clientWidth),
      y: (event.clientY - rect.top - canvas.clientTop) * (canvas.height / canvas.clientHeight),
    }
  }

  const start = (event) => {
    canvasRef.current.setPointerCapture(event.pointerId)
    drawingRef.current = true
    strokesRef.current.push([position(event)])
    setHasDrawn(true)
    setAccuracy(null)
  }

  const move = (event) => {
    if (!drawingRef.current) return
    const stroke = strokesRef.current.at(-1)
    stroke.push(position(event))
    drawStroke(canvasRef.current.getContext('2d'), stroke.slice(-2), 14, '#7454d4')
  }

  const stop = () => {
    drawingRef.current = false
  }

  const check = () => {
    const result = recognise(number, strokesRef.current)
    setAccuracy(result.accuracy)
    setRecognised(result.recognised)
    onResult(number, result.accuracy)
  }

  return (
    <>
      <h2 className="m-0 mb-3 text-[#7653d6] text-[clamp(1.5rem,3vw,2rem)] font-black">✏️ Let's Trace {number}!</h2>
      <p className="m-0 mb-4 text-[#89819e]">Follow the faint number, then check your tracing. {passMark ? `Score ${passMark}% to pass.` : 'Loading your class…'}</p>

      <canvas
        ref={canvasRef}
        width={500}
        height={400}
        className="block w-full max-w-[500px] h-auto aspect-[5/4] mx-auto border-[3px] border-dashed border-[#c7b3f3] rounded-[22px] bg-white cursor-crosshair touch-none"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerCancel={stop}
      />

      <div role="status" className="min-h-[34px] mt-3 text-[1.1rem] font-black">
        {accuracy !== null && (
          <p className={passed ? 'text-[#249b54]' : 'text-[#d75b75]'}>
            {accuracy}% accurate. {passed ? '🎉 Great job!' : '😊 Try again!'}
            {!passed && recognised && recognised !== number && ` That looked like ${recognised}.`}
          </p>
        )}
      </div>

      <div className="flex flex-wrap justify-center gap-3 mt-2">
        {accuracy === null && (
          <button className={`${button} border-[#7956df] bg-[#7956df] text-white`} onClick={check} disabled={!hasDrawn || !passMark}>
            ✅ Check Tracing
          </button>
        )}
        <button className={`${button} border-[#ffb4c5] bg-[#fff0f4] text-[#d84d76]`} onClick={reset}>
          🔄 {accuracy !== null && !passed ? 'Try Again' : 'Clear'}
        </button>
        {passed && number !== '10' && (
          <button className={`${button} border-[#45b96b] bg-[#d9f9df] text-[#238443]`} onClick={onNext}>
            Next Number ➡️
          </button>
        )}
        <button className={`${button} border-[#d8caf8] bg-[#f4efff] text-[#7653d6]`} onClick={onClose}>
          ✖️ Close
        </button>
      </div>

      {passed && number === '10' && <p className="mt-3 font-black text-[#7653d6]">🏆 You reached 10!</p>}
    </>
  )
}

// ---------- Sign-in popup ----------
function SignInPopup({ onClose }) {
  const state = { from: '/numbers' }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
      <div role="dialog" aria-modal="true" aria-labelledby="signin-title" className="w-full max-w-[380px] p-7 rounded-[24px] bg-white text-center">
        <div className="text-[55px]">🔒</div>
        <h2 id="signin-title" className="text-[1.5rem] font-black text-[#7653d6]">Sign in to keep tracing</h2>
        <p className="my-3 text-[#89819e]">You can trace 1 for free. Log in to trace the other numbers.</p>

        <Link to="/login" state={state} className="block py-3 rounded-[30px] bg-[#7956df] text-white font-bold">
          Go to Login
        </Link>
        <Link to="/signup" state={state} className="block mt-3 font-bold text-[#7956df]">
          Create an account
        </Link>
        <button autoFocus onClick={onClose} className="mt-4 text-[#89819e] cursor-pointer">
          Not now
        </button>
      </div>
    </div>
  )
}

// ---------- Numbers page ----------
const FREE_NUMBER = '1'

const numberData = [
  { number: '1', word: 'One', thing: 'apple', emoji: '🍎' },
  { number: '2', word: 'Two', thing: 'balls', emoji: '⚽' },
  { number: '3', word: 'Three', thing: 'stars', emoji: '⭐' },
  { number: '4', word: 'Four', thing: 'fish', emoji: '🐟' },
  { number: '5', word: 'Five', thing: 'flowers', emoji: '🌸' },
  { number: '6', word: 'Six', thing: 'ducks', emoji: '🦆' },
  { number: '7', word: 'Seven', thing: 'balloons', emoji: '🎈' },
  { number: '8', word: 'Eight', thing: 'cars', emoji: '🚗' },
  { number: '9', word: 'Nine', thing: 'strawberries', emoji: '🍓' },
  { number: '10', word: 'Ten', thing: 'butterflies', emoji: '🦋' },
]

const cardPalette = [
  'bg-[#eee7ff] text-[#7653d6] shadow-[0_5px_0_#d8caf8]',
  'bg-[#ffe8ef] text-[#e65b8c] shadow-[0_5px_0_#ffcbd9]',
  'bg-[#e4f6ff] text-[#389acb] shadow-[0_5px_0_#c1e8fa]',
  'bg-[#e6f8e9] text-[#48a96a] shadow-[0_5px_0_#c6ebce]',
]

const quizOptionPalette = [
  'bg-[#f4efff] text-[#7956df] border-[#e7dcff] shadow-[0_5px_0_#dfd1fa]',
  'bg-[#fff0f5] text-[#e65b8c] border-[#ffd8e5] shadow-[0_5px_0_#ffcbd9]',
  'bg-[#eaf8ff] text-[#389acb] border-[#d0efff] shadow-[0_5px_0_#c1e8fa]',
  'bg-[#edfaef] text-[#48a96a] border-[#d4f1d9] shadow-[0_5px_0_#c6ebce]',
]

function Numbers() {
  const [selectedNumber, setSelectedNumber] = useState(null)

  // Quiz states
  const [quizQuestions, setQuizQuestions] = useState([])
  const [quizIndex, setQuizIndex] = useState(0)
  const [quizScore, setQuizScore] = useState(0)
  const [quizAnswer, setQuizAnswer] = useState(null)
  const [quizStarted, setQuizStarted] = useState(false)
  const [quizFinished, setQuizFinished] = useState(false)

  const [loggedIn, setLoggedIn] = useState(isLoggedIn)
  const [showPopup, setShowPopup] = useState(false)
  const [completed, setCompleted] = useState([])
  // null until the logged-in child's class is known
  const [passMark, setPassMark] = useState(() => (isLoggedIn() ? null : PASS_MARK))
  const [loadError, setLoadError] = useState(false)

  // A number opens only after the one before it has been passed
  const isUnlocked = (number) => {
    const index = numberData.findIndex((a) => a.number === number)
    return index === 0 || completed.includes(number) || completed.includes(numberData[index - 1].number)
  }

  // The first number still to be traced
  const currentNumber = numberData.find((a) => !completed.includes(a.number))

  const needsLogin = !loggedIn && selectedNumber?.number !== FREE_NUMBER
  const canTrace = !needsLogin && !!selectedNumber && isUnlocked(selectedNumber.number)

  // Load the numbers this child has already passed
  useEffect(() => {
    if (!isLoggedIn()) return

    const loadProgress = async () => {
      try {
        // Find the child's class first, because it decides the pass mark
        const profile = await fetch(`${API_URL}/profile`, { headers: authHeaders() })
        if (!profile.ok) throw new Error('Profile not loaded')
        const { className } = await profile.json()
        setPassMark(CLASS_PASS_MARKS[className] || PASS_MARK)

        // Save the free-trial result for A, if it was traced before logging in
        const trial = Number(localStorage.getItem('trialOne'))
        if (trial >= PASS_MARK) {
          const saved = await fetch(`${API_URL}/numbers`, {
            method: 'PUT',
            headers: authHeaders(),
            body: JSON.stringify({ number: Number(FREE_NUMBER), accuracy: trial }),
          })
          if (saved.ok) localStorage.removeItem('trialOne')
        }

        const res = await fetch(`${API_URL}/numbers`, { headers: authHeaders() })
        if (!res.ok) return

        const rows = await res.json()
        const passed = rows.filter((r) => r.passed).map((r) => String(r.number))
        setCompleted((list) => [...new Set([...list, ...passed])])
      } catch {
        setLoadError(true)
      }
    }

    loadProgress()
  }, [])

  const selectNumber = (item) => {
    const stillLoggedIn = isLoggedIn()
    setLoggedIn(stillLoggedIn)
    setSelectedNumber(item)
    if (!stillLoggedIn && item.number !== FREE_NUMBER) setShowPopup(true)
  }

  const nextNumber = () => {
    const index = numberData.findIndex((a) => a.number === selectedNumber.number)
    if (numberData[index + 1]) selectNumber(numberData[index + 1])
  }

  const saveResult = async (number, accuracy) => {
    if (accuracy >= passMark) setCompleted((list) => [...new Set([...list, number])])
    if (!isLoggedIn()) {
      if (number === FREE_NUMBER && accuracy >= PASS_MARK) localStorage.setItem('trialOne', accuracy)
      return
    }

    try {
      await fetch(`${API_URL}/numbers`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ number: Number(number), accuracy }),
      })
    } catch {
      console.warn('Could not save the tracing result')
    }
  }

  // Speak numbers and words
  const speak = (text) => {
    if (!('speechSynthesis' in window)) {
      alert('Sorry, speech is not supported in this browser.')
      return
    }

    window.speechSynthesis.cancel()

    const speech = new SpeechSynthesisUtterance(text)
    speech.rate = 0.85
    speech.pitch = 1.1

    window.speechSynthesis.speak(speech)
  }

  // Shuffle array
  const shuffleArray = (array) => {
    const shuffled = [...array]

    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }

    return shuffled
  }

  // Start quiz
  const startQuiz = () => {
    const shuffledNumbers = shuffleArray(numberData)

    const questions = shuffledNumbers.slice(0, 5).map((item) => {
      const wrongAnswers = shuffleArray(
        numberData.filter((number) => number.number !== item.number)
      ).slice(0, 3)

      const choices = shuffleArray([...wrongAnswers, item])

      return { question: item, choices }
    })

    setQuizQuestions(questions)
    setQuizIndex(0)
    setQuizScore(0)
    setQuizAnswer(null)
    setQuizStarted(true)
    setQuizFinished(false)
  }

  // Check answer
  const checkAnswer = (answer) => {
    if (quizAnswer !== null) return

    setQuizAnswer(answer)

    if (answer.number === quizQuestions[quizIndex].question.number) {
      setQuizScore((score) => score + 1)
    }
  }

  // Next question
  const nextQuestion = () => {
    if (quizIndex === quizQuestions.length - 1) {
      setQuizFinished(true)
    } else {
      setQuizIndex((index) => index + 1)
      setQuizAnswer(null)
    }
  }

  return (
    <div className="min-h-screen px-[10px] pt-[15px] pb-[35px] sm:px-5 sm:pt-[30px] sm:pb-[60px] bg-[linear-gradient(135deg,#f5f0ff,#fff5fa,#eef8ff)] font-['Nunito','Arial',sans-serif] text-[#42365f] [&_button:focus-visible]:outline-[3px] [&_button:focus-visible]:outline-[#ffab46] [&_button:focus-visible]:outline-offset-4">

      <header className="max-w-[1200px] mx-auto mb-5 sm:mb-[35px] px-[15px] py-7 sm:px-5 sm:py-8 lg:px-[25px] lg:py-[38px] text-center bg-[linear-gradient(135deg,#7956df,#a47cf0)] rounded-[20px] sm:rounded-[28px] text-white shadow-[0_10px_25px_rgba(111,75,190,0.2)]">
        <h1 className="m-0 mb-3 text-[1.55rem] min-[361px]:text-[1.8rem] sm:text-[clamp(2rem,5vw,3rem)] font-black tracking-[-1px]">🔢 Welcome to Number World!</h1>
        <p className="m-0 text-[clamp(1rem,2vw,1.2rem)] text-[#f4edff]">Let's have fun learning numbers together!</p>
      </header>

      <section className="w-full max-w-[1200px] mx-auto px-3 py-[18px] sm:p-[25px] lg:p-[30px] rounded-[20px] sm:rounded-[28px] bg-white/92 shadow-[0_10px_35px_rgba(83,65,125,0.08)]">

        {loadError && (
          <p role="alert" className="mb-4 text-center font-bold text-[#d75b75]">
            Could not load your class or progress. Check the server, then refresh.
          </p>
        )}

        {/* Split screen: one column until a number is chosen, then two */}
        <div className={selectedNumber ? 'grid grid-cols-1 md:grid-cols-2 gap-6 items-start' : ''}>

          {/* LEFT: numbers */}
          <div className="min-w-0 md:col-start-1 md:row-start-1">
            <h2 className="m-0 mb-[10px] text-[#7653d6] text-center text-[clamp(1.6rem,4vw,2.2rem)] font-black">Let's Learn Numbers! 🌈</h2>

            <p className="m-0 mb-5 text-center text-[#89819e] text-base">
              Click on any number to count and trace it!
            </p>

            <div className={`grid grid-cols-3 sm:grid-cols-5 gap-[10px] sm:gap-3 ${
              selectedNumber ? 'md:grid-cols-3 lg:grid-cols-5' : 'lg:gap-[14px]'
            }`}>
              {numberData.map((item, index) => {
                const isSelected = selectedNumber?.number === item.number
                return (
                  <button
                    className={`min-w-0 aspect-square border-2 rounded-[14px] sm:rounded-[18px] text-[1.7rem] sm:text-[clamp(1.5rem,3vw,2rem)] font-black cursor-pointer transition duration-200 ease-in-out motion-reduce:transition-none hover:-translate-y-[5px] hover:brightness-[1.03] active:translate-y-[2px] active:shadow-none ${
                      isSelected
                        ? 'bg-[linear-gradient(135deg,#7956df,#a47cf0)] text-white border-[#6743c5] shadow-[0_5px_0_#6241bd,0_8px_18px_rgba(100,65,189,0.2)] -translate-y-[3px]'
                        : `border-transparent ${cardPalette[index % 4]}`
                    }`}
                    key={item.number}
                    onClick={() => selectNumber(item)}
                  >
                    {item.number}
                    <span className="block text-[0.7rem] leading-none">
                      {completed.includes(item.number) ? '⭐' : !isUnlocked(item.number) && '🔒'}
                    </span>
                  </button>
                )
              })}
            </div>

            {!selectedNumber && (
              <p className="my-[30px] mx-auto p-[25px] border-2 border-dashed border-[#d8c7fa] rounded-[20px] bg-[#faf7ff] text-[#7956df] text-center text-[1.1rem] font-extrabold">
                Choose a number to start learning! 🌟
              </p>
            )}
          </div>

          {selectedNumber && (
            <>
              {/* RIGHT: tracing (stays in view while the left side scrolls) */}
              <div className="min-w-0 md:col-start-2 md:row-start-1 md:row-span-2 md:self-start md:sticky md:top-4 px-3 py-[22px] sm:p-5 border-2 border-[#e9ddff] rounded-[20px] sm:rounded-[28px] bg-[linear-gradient(145deg,#ffffff,#f8f3ff)] text-center shadow-[0_10px_30px_rgba(100,75,150,0.09)]">

                {canTrace ? (
                  <TracingPanel
                    key={selectedNumber.number}
                    number={selectedNumber.number}
                    passMark={passMark}
                    onResult={saveResult}
                    onNext={nextNumber}
                    onClose={() => setSelectedNumber(null)}
                  />
                ) : (
                  <div className="py-10">
                    <div className="text-[55px]">🔒</div>
                    <p className="my-4 font-black text-[#7653d6]">
                      {needsLogin
                        ? `Sign in to trace ${selectedNumber.number}`
                        : `Finish tracing ${currentNumber.number} to unlock ${selectedNumber.number}`}
                    </p>
                    <button
                      className="px-6 py-3 rounded-[30px] bg-[#7956df] text-white font-bold cursor-pointer"
                      onClick={() => (needsLogin ? setShowPopup(true) : selectNumber(currentNumber))}
                    >
                      {needsLogin ? 'Sign In' : `Go to ${currentNumber.number}`}
                    </button>
                    <button className="block mx-auto mt-4 text-[#89819e] cursor-pointer" onClick={() => setSelectedNumber(null)}>
                      Close
                    </button>
                  </div>
                )}
              </div>

              {/* LEFT: selected number card, under the numbers */}
              <div className="min-w-0 md:col-start-1 md:row-start-2 relative overflow-hidden px-[15px] py-[30px] border-2 border-[#eee4ff] rounded-[20px] sm:rounded-[28px] bg-[linear-gradient(145deg,#faf7ff,#fff1f7)] text-center shadow-[0_8px_25px_rgba(100,75,150,0.08)] before:content-['✨'] before:absolute before:top-[15px] before:left-5 before:text-[1.4rem] sm:before:text-[2rem] after:content-['🌈'] after:absolute after:right-5 after:bottom-[15px] after:text-[1.4rem] sm:after:text-[2rem]">

                <div className="text-[#7956df] text-[clamp(4rem,8vw,6rem)] font-black leading-[1.1]">
                  {selectedNumber.number}
                </div>

                <div className="my-[15px] flex flex-wrap justify-center gap-2 text-[2.5rem]">
                  {Array.from({ length: Number(selectedNumber.number) }, (_, i) => (
                    <span key={i}>{selectedNumber.emoji}</span>
                  ))}
                </div>

                <h2 className="my-3 text-[#7653d6] text-[clamp(1.5rem,3vw,2rem)] font-black">
                  {selectedNumber.word} {selectedNumber.thing}!
                </h2>

                <button
                  className="inline-flex items-center justify-center gap-[10px] w-full max-w-[250px] sm:w-auto sm:min-w-[180px] px-[30px] py-[15px] border-none rounded-2xl bg-[linear-gradient(135deg,#7956df,#a47cf0)] text-white text-[1.1rem] font-black cursor-pointer shadow-[0_6px_0_#6241bd] transition duration-200 ease-in-out motion-reduce:transition-none hover:-translate-y-[3px] hover:shadow-[0_9px_0_#6241bd] active:translate-y-[3px] active:shadow-[0_2px_0_#6241bd]"
                  onClick={() =>
                    speak(
                      `${selectedNumber.number}. ${selectedNumber.word} ${selectedNumber.thing}.`
                    )
                  }
                >
                  🔊 Listen
                </button>
              </div>
            </>
          )}
        </div>

        {/* Counting Quiz */}
        <div className="mt-[30px] sm:mt-[45px] mb-[10px] mx-auto px-3 py-[25px] sm:px-[25px] sm:py-[35px] border-2 border-[#e9ddff] rounded-[20px] sm:rounded-[28px] bg-[linear-gradient(145deg,#f8f4ff,#fff3f8)] text-center">

          <h2 className="m-0 mb-[10px] text-[#7653d6] text-[clamp(1.6rem,4vw,2.2rem)] font-black">🎮 Counting Challenge</h2>

          <p className="mt-[10px] mb-[25px] text-[#89819e] text-base">
            Let's see how well you can count!
          </p>

          {/* Start Screen */}
          {!quizStarted && !quizFinished && (
            <button
              className="px-[35px] py-[15px] border-none rounded-2xl bg-[linear-gradient(135deg,#ff9c55,#ffbf67)] text-white text-[1.1rem] font-black cursor-pointer shadow-[0_6px_0_#df813c] transition duration-200 ease-in-out motion-reduce:transition-none hover:-translate-y-[3px] hover:shadow-[0_9px_0_#df813c] active:translate-y-[3px] active:shadow-[0_2px_0_#df813c]"
              onClick={startQuiz}
            >
              🚀 Start Quiz
            </button>
          )}

          {/* Quiz Questions */}
          {quizStarted && !quizFinished && quizQuestions.length > 0 && (
            <div className="max-w-[650px] mt-[25px] mx-auto px-3 py-[22px] sm:p-[30px] rounded-[24px] bg-white shadow-[0_8px_25px_rgba(100,75,150,0.08)]">

              <p className="inline-block px-5 py-[9px] rounded-[30px] bg-[#eee7ff] text-[#7956df] text-[0.95rem] font-black">
                Question {quizIndex + 1} of {quizQuestions.length}
              </p>

              <div className="my-[15px] flex flex-wrap justify-center gap-2 text-[2.8rem]">
                {Array.from({ length: Number(quizQuestions[quizIndex].question.number) }, (_, i) => (
                  <span key={i}>{quizQuestions[quizIndex].question.emoji}</span>
                ))}
              </div>

              <h3 className="mt-[15px] mb-[25px] text-[#51436f] text-[clamp(1.2rem,3vw,1.6rem)] font-black">
                How many can you count?
              </h3>

              <div className="grid grid-cols-4 gap-2 min-[361px]:gap-[10px] sm:gap-[15px] max-w-[450px] mx-auto">
                {quizQuestions[quizIndex].choices.map((choice, index) => {
                  const isChosen = quizAnswer?.number === choice.number
                  const isCorrect =
                    choice.number === quizQuestions[quizIndex].question.number

                  const stateClasses = isChosen
                    ? isCorrect
                      ? 'bg-[#d9f9df] border-[3px] border-[#45b96b] text-[#238443] shadow-[0_5px_0_#a4e4b3] opacity-100'
                      : 'bg-[#ffe0e5] border-[3px] border-[#ed7185] text-[#cf405b] shadow-[0_5px_0_#f6b6c1] opacity-100'
                    : `${quizOptionPalette[index % 4]} disabled:opacity-80`

                  return (
                    <button
                      key={choice.number}
                      className={`aspect-square border-2 rounded-[13px] sm:rounded-[18px] text-[1.4rem] min-[361px]:text-[1.6rem] sm:text-[2rem] font-black cursor-pointer transition duration-200 ease-in-out motion-reduce:transition-none enabled:hover:-translate-y-1 disabled:cursor-default ${stateClasses}`}
                      onClick={() => checkAnswer(choice)}
                      disabled={quizAnswer !== null}
                    >
                      {choice.number}
                    </button>
                  )
                })}
              </div>

              {/* Answer Feedback */}
              {quizAnswer !== null && (
                <div className="mt-[25px] p-5 rounded-[18px] bg-[#faf7ff]">

                  {quizAnswer.number ===
                  quizQuestions[quizIndex].question.number ? (
                    <p className="text-[#249b54] text-[1.2rem] font-black">
                      🎉 Correct! Great job!
                    </p>
                  ) : (
                    <p className="text-[#d75b75] text-[1.1rem] font-extrabold">
                      😊 Good try! The correct answer is{' '}
                      {quizQuestions[quizIndex].question.number}.
                    </p>
                  )}

                  <button
                    className="px-[25px] py-[13px] mt-[10px] border-none rounded-[14px] bg-[#7956df] text-white text-base font-black cursor-pointer shadow-[0_5px_0_#6241bd] transition duration-200 ease-in-out motion-reduce:transition-none hover:-translate-y-[3px]"
                    onClick={nextQuestion}
                  >
                    {quizIndex === quizQuestions.length - 1
                      ? 'See Results 🏆'
                      : 'Next Question ➡️'}
                  </button>

                </div>
              )}

            </div>
          )}

          {/* Quiz Results */}
          {quizFinished && (
            <div className="max-w-[600px] mt-[25px] mx-auto px-[15px] py-[25px] sm:px-[25px] sm:py-[35px] border-2 border-[#f4dfaa] rounded-[25px] bg-[linear-gradient(145deg,#fffdf1,#fff4f8)] shadow-[0_10px_25px_rgba(160,125,50,0.08)]">

              <div className="mb-[15px] text-[5rem] animate-alphabet-bounce motion-reduce:animate-none">
                {quizScore === 5 ? '🏆' : quizScore >= 3 ? '🌟' : '💪'}
              </div>

              <h2 className="my-[10px] text-[#7653d6] text-[1.6rem] sm:text-[2rem] font-black">Quiz Completed!</h2>

              <p className="my-[15px] text-[#e58b42] text-[1.6rem] font-black">
                You scored {quizScore} out of 5!
              </p>

              <div className="my-[15px] text-[2rem] tracking-[5px]">
                {'⭐'.repeat(quizScore)}
              </div>

              <p className="mt-[15px] mb-[25px] text-[#82758f] text-[1.05rem] leading-[1.6]">
                {quizScore === 5
                  ? 'Amazing! You are a counting superstar! 🎉'
                  : quizScore >= 3
                  ? 'Well done! Keep practicing! 😊'
                  : 'Great effort! Try again and learn more! 💪'}
              </p>

              <button
                className="px-[35px] py-[15px] border-none rounded-2xl bg-[linear-gradient(135deg,#ff9c55,#ffbf67)] text-white text-[1.1rem] font-black cursor-pointer shadow-[0_6px_0_#df813c] transition duration-200 ease-in-out motion-reduce:transition-none hover:-translate-y-[3px] hover:shadow-[0_9px_0_#df813c] active:translate-y-[3px] active:shadow-[0_2px_0_#df813c]"
                onClick={startQuiz}
              >
                🔄 Play Again
              </button>

            </div>
          )}

        </div>

      </section>

      {showPopup && <SignInPopup onClose={() => setShowPopup(false)} />}
    </div>
  )
}

export default Numbers