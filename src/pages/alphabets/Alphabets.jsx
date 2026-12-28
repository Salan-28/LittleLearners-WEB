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
// Each letter is a list of strokes on a grid 4 wide and 6 tall: "x,y x,y | x,y x,y"
const LETTERS = {
  A: '0,6 2,0 4,6 | .9,3.5 3.1,3.5',
  B: '0,0 0,6 | 0,0 2.6,0 3.5,.5 3.7,1.5 3.5,2.5 2.6,3 0,3 | 2.6,3 3.7,3.5 4,4.5 3.7,5.5 2.6,6 0,6',
  C: '4,1 3,.2 2,0 1,.3 .3,1.3 0,3 .3,4.7 1,5.7 2,6 3,5.8 4,5',
  D: '0,0 0,6 | 0,0 2,0 3.3,.8 4,2 4,4 3.3,5.2 2,6 0,6',
  E: '4,0 0,0 0,6 4,6 | 0,3 3,3',
  F: '4,0 0,0 0,6 | 0,3 3,3',
  G: '4,1 3,.2 2,0 1,.3 .3,1.3 0,3 .3,4.7 1,5.7 2,6 3,5.8 4,5 4,3.3 2.3,3.3',
  H: '0,0 0,6 | 4,0 4,6 | 0,3 4,3',
  I: '.8,0 3.2,0 | 2,0 2,6 | .8,6 3.2,6',
  J: '3.5,0 3.5,4.5 3,5.6 2,6 1,5.6 .5,4.5',
  K: '0,0 0,6 | 4,0 0,3.3 | 1.3,2.3 4,6',
  L: '0,0 0,6 4,6',
  M: '0,6 0,0 2,3.5 4,0 4,6',
  N: '0,6 0,0 4,6 4,0',
  O: '2,0 1,.3 .3,1.3 0,3 .3,4.7 1,5.7 2,6 3,5.7 3.7,4.7 4,3 3.7,1.3 3,.3 2,0',
  P: '0,6 0,0 2.8,0 3.7,.5 4,1.5 3.7,2.5 2.8,3 0,3',
  Q: '2,0 1,.3 .3,1.3 0,3 .3,4.7 1,5.7 2,6 3,5.7 3.7,4.7 4,3 3.7,1.3 3,.3 2,0 | 2.5,4.3 4,6',
  R: '0,6 0,0 2.8,0 3.7,.5 4,1.5 3.7,2.5 2.8,3 0,3 | 2,3 4,6',
  S: '3.8,.9 3,.2 2,0 1,.2 .3,.9 .3,2 1,2.7 2,3 3,3.3 3.7,4 3.7,5.1 3,5.8 2,6 1,5.8 .2,5.1',
  T: '0,0 4,0 | 2,0 2,6',
  U: '0,0 0,4 .3,5.2 1,5.8 2,6 3,5.8 3.7,5.2 4,4 4,0',
  V: '0,0 2,6 4,0',
  W: '0,0 1,6 2,2 3,6 4,0',
  X: '0,0 4,6 | 4,0 0,6',
  Y: '0,0 2,3 4,0 | 2,3 2,6',
  Z: '0,0 4,0 0,6 4,6',
}

const POINTS = 64

const letterStrokes = (letter) =>
  LETTERS[letter].split('|').map((stroke) =>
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

const TEMPLATES = Object.keys(LETTERS).map((name) => ({ name, points: normalise(letterStrokes(name)) }))

// $P ignores position and size, so also check that the drawing follows the guide.
// Returns the share of points in "from" that are close to any point in "to".
const nearShare = (from, to) =>
  from.filter((a) => to.some((b) => distance(a, b) <= TOLERANCE)).length / from.length

const followsGuide = (letter, strokes) => {
  const drawn = resample(strokes, 128)
  const guide = resample(letterStrokes(letter), 128)
  const covered = Math.min(1, nearShare(guide, drawn) / 0.9)
  const neat = Math.min(1, nearShare(drawn, guide) / 0.9)
  // Every stroke of the letter must be traced, such as the middle bar of A
  const complete = letterStrokes(letter).every(
    (stroke) => nearShare(resample([stroke], 32), drawn) >= 0.75
  )
  const score = (covered * neat) ** 2
  return complete ? score : Math.min(score, 0.49)
}

// Returns { accuracy: 0-100, recognised: the closest letter }
const recognise = (letter, strokes) => {
  const points = normalise(strokes)
  if (!points) return { accuracy: 0, recognised: null }

  const matches = TEMPLATES.map((t) => ({
    name: t.name,
    score: Math.max(0, Math.round(100 * (1 - greedyCloudMatch(points, t.points) / MAX_DISTANCE))),
  })).sort((a, b) => b.score - a.score)

  const best = matches[0]
  let accuracy = matches.find((m) => m.name === letter).score
  accuracy = Math.round(accuracy * followsGuide(letter, strokes))
  // Clearly looks like a different letter, so it cannot pass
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
const drawGuide = (ctx, letter) =>
  letterStrokes(letter).forEach((stroke) => drawStroke(ctx, stroke, 36, '#e8e8e8'))

// ---------- Tracing panel ----------
const button =
  'px-[22px] py-[12px] border-2 rounded-[15px] text-base font-black cursor-pointer disabled:opacity-50 disabled:cursor-default'

// Give this component key={letter} so it starts fresh for each letter
function TracingPanel({ letter, passMark, onResult, onNext, onClose }) {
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
    drawGuide(ctx, letter)
    strokesRef.current = []
    drawingRef.current = false
    setHasDrawn(false)
    setAccuracy(null)
  }

  useEffect(() => {
    drawGuide(canvasRef.current.getContext('2d'), letter)
  }, [letter])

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
    const result = recognise(letter, strokesRef.current)
    setAccuracy(result.accuracy)
    setRecognised(result.recognised)
    onResult(letter, result.accuracy)
  }

  return (
    <>
      <h2 className="m-0 mb-3 text-[#7653d6] text-[clamp(1.5rem,3vw,2rem)] font-black">✏️ Let's Trace {letter}!</h2>
      <p className="m-0 mb-4 text-[#89819e]">Follow the faint letter, then check your tracing. {passMark ? `Score ${passMark}% to pass.` : 'Loading your class…'}</p>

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
            {!passed && recognised && recognised !== letter && ` That looked like ${recognised}.`}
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
        {passed && letter !== 'Z' && (
          <button className={`${button} border-[#45b96b] bg-[#d9f9df] text-[#238443]`} onClick={onNext}>
            Next Letter ➡️
          </button>
        )}
        <button className={`${button} border-[#d8caf8] bg-[#f4efff] text-[#7653d6]`} onClick={onClose}>
          ✖️ Close
        </button>
      </div>

      {passed && letter === 'Z' && <p className="mt-3 font-black text-[#7653d6]">🏆 You reached Z!</p>}
    </>
  )
}

// ---------- Sign-in popup ----------
function SignInPopup({ onClose }) {
  const state = { from: '/alphabets' }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
      <div role="dialog" aria-modal="true" aria-labelledby="signin-title" className="w-full max-w-[380px] p-7 rounded-[24px] bg-white text-center">
        <div className="text-[55px]">🔒</div>
        <h2 id="signin-title" className="text-[1.5rem] font-black text-[#7653d6]">Sign in to keep tracing</h2>
        <p className="my-3 text-[#89819e]">You can trace A for free. Log in to trace the other letters.</p>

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

// ---------- Alphabet page ----------
const FREE_LETTER = 'A'

const alphabetData = [
  { letter: 'A', word: 'Apple', emoji: '🍎' },
  { letter: 'B', word: 'Ball', emoji: '⚽' },
  { letter: 'C', word: 'Cat', emoji: '🐱' },
  { letter: 'D', word: 'Dog', emoji: '🐶' },
  { letter: 'E', word: 'Elephant', emoji: '🐘' },
  { letter: 'F', word: 'Fish', emoji: '🐟' },
  { letter: 'G', word: 'Grapes', emoji: '🍇' },
  { letter: 'H', word: 'Hat', emoji: '🎩' },
  { letter: 'I', word: 'Ice Cream', emoji: '🍦' },
  { letter: 'J', word: 'Juice', emoji: '🧃' },
  { letter: 'K', word: 'Kite', emoji: '🪁' },
  { letter: 'L', word: 'Lion', emoji: '🦁' },
  { letter: 'M', word: 'Monkey', emoji: '🐵' },
  { letter: 'N', word: 'Nest', emoji: '🪺' },
  { letter: 'O', word: 'Orange', emoji: '🍊' },
  { letter: 'P', word: 'Penguin', emoji: '🐧' },
  { letter: 'Q', word: 'Queen', emoji: '👑' },
  { letter: 'R', word: 'Rabbit', emoji: '🐰' },
  { letter: 'S', word: 'Sun', emoji: '☀️' },
  { letter: 'T', word: 'Tiger', emoji: '🐯' },
  { letter: 'U', word: 'Umbrella', emoji: '☂️' },
  { letter: 'V', word: 'Van', emoji: '🚐' },
  { letter: 'W', word: 'Whale', emoji: '🐳' },
  { letter: 'X', word: 'Xylophone', emoji: '🎼' },
  { letter: 'Y', word: 'Yo-yo', emoji: '🪀' },
  { letter: 'Z', word: 'Zebra', emoji: '🦓' },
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

function Alphabet() {
  const [selectedLetter, setSelectedLetter] = useState(null)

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

  // A letter opens only after the one before it has been passed
  const isUnlocked = (letter) => {
    const index = alphabetData.findIndex((a) => a.letter === letter)
    return index === 0 || completed.includes(letter) || completed.includes(alphabetData[index - 1].letter)
  }

  // The first letter still to be traced
  const currentLetter = alphabetData.find((a) => !completed.includes(a.letter))

  const needsLogin = !loggedIn && selectedLetter?.letter !== FREE_LETTER
  const canTrace = !needsLogin && !!selectedLetter && isUnlocked(selectedLetter.letter)

  // Load the letters this child has already passed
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
        const trial = Number(localStorage.getItem('trialA'))
        if (trial >= PASS_MARK) {
          const saved = await fetch(`${API_URL}/tracing`, {
            method: 'PUT',
            headers: authHeaders(),
            body: JSON.stringify({ letter: FREE_LETTER, accuracy: trial }),
          })
          if (saved.ok) localStorage.removeItem('trialA')
        }

        const res = await fetch(`${API_URL}/tracing`, { headers: authHeaders() })
        if (!res.ok) return

        const rows = await res.json()
        const passed = rows.filter((r) => r.passed).map((r) => r.letter)
        setCompleted((list) => [...new Set([...list, ...passed])])
      } catch {
        setLoadError(true)
      }
    }

    loadProgress()
  }, [])

  const selectLetter = (item) => {
    const stillLoggedIn = isLoggedIn()
    setLoggedIn(stillLoggedIn)
    setSelectedLetter(item)
    if (!stillLoggedIn && item.letter !== FREE_LETTER) setShowPopup(true)
  }

  const nextLetter = () => {
    const index = alphabetData.findIndex((a) => a.letter === selectedLetter.letter)
    if (alphabetData[index + 1]) selectLetter(alphabetData[index + 1])
  }

  const saveResult = async (letter, accuracy) => {
    if (accuracy >= passMark) setCompleted((list) => [...new Set([...list, letter])])
    if (!isLoggedIn()) {
      if (letter === FREE_LETTER && accuracy >= PASS_MARK) localStorage.setItem('trialA', accuracy)
      return
    }

    try {
      await fetch(`${API_URL}/tracing`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ letter, accuracy }),
      })
    } catch {
      console.warn('Could not save the tracing result')
    }
  }

  // Speak letters and words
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
    const shuffledLetters = shuffleArray(alphabetData)

    const questions = shuffledLetters.slice(0, 5).map((item) => {
      const wrongAnswers = shuffleArray(
        alphabetData.filter((letter) => letter.letter !== item.letter)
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

    if (answer.letter === quizQuestions[quizIndex].question.letter) {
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
        <h1 className="m-0 mb-3 text-[1.55rem] min-[361px]:text-[1.8rem] sm:text-[clamp(2rem,5vw,3rem)] font-black tracking-[-1px]">🔤 Alphabet Learning</h1>
        <p className="m-0 text-[clamp(1rem,2vw,1.2rem)] text-[#f4edff]">Let's explore the wonderful world of letters!</p>
      </header>

      <section className="w-full max-w-[1200px] mx-auto px-3 py-[18px] sm:p-[25px] lg:p-[30px] rounded-[20px] sm:rounded-[28px] bg-white/92 shadow-[0_10px_35px_rgba(83,65,125,0.08)]">

        {loadError && (
          <p role="alert" className="mb-4 text-center font-bold text-[#d75b75]">
            Could not load your class or progress. Check the server, then refresh.
          </p>
        )}

        {/* Split screen: one column until a letter is chosen, then two */}
        <div className={selectedLetter ? 'grid grid-cols-1 md:grid-cols-2 gap-6 items-start' : ''}>

          {/* LEFT: letters */}
          <div className="min-w-0 md:col-start-1 md:row-start-1">
            <h2 className="m-0 mb-[10px] text-[#7653d6] text-center text-[clamp(1.6rem,4vw,2.2rem)] font-black">Learn Your ABCs! 🌈</h2>

            <p className="m-0 mb-5 text-center text-[#89819e] text-base">
              Click on any letter to learn a new word!
            </p>

            <div className={`grid grid-cols-3 min-[361px]:grid-cols-4 sm:grid-cols-6 gap-[10px] sm:gap-3 ${
              selectedLetter ? 'md:grid-cols-4 lg:grid-cols-5' : 'lg:grid-cols-7 lg:gap-[14px]'
            }`}>
              {alphabetData.map((item, index) => {
                const isSelected = selectedLetter?.letter === item.letter
                return (
                  <button
                    className={`min-w-0 aspect-square border-2 rounded-[14px] sm:rounded-[18px] text-[1.7rem] sm:text-[clamp(1.5rem,3vw,2rem)] font-black cursor-pointer transition duration-200 ease-in-out motion-reduce:transition-none hover:-translate-y-[5px] hover:brightness-[1.03] active:translate-y-[2px] active:shadow-none ${
                      isSelected
                        ? 'bg-[linear-gradient(135deg,#7956df,#a47cf0)] text-white border-[#6743c5] shadow-[0_5px_0_#6241bd,0_8px_18px_rgba(100,65,189,0.2)] -translate-y-[3px]'
                        : `border-transparent ${cardPalette[index % 4]}`
                    }`}
                    key={item.letter}
                    onClick={() => selectLetter(item)}
                  >
                    {item.letter}
                    <span className="block text-[0.7rem] leading-none">
                      {completed.includes(item.letter) ? '⭐' : !isUnlocked(item.letter) && '🔒'}
                    </span>
                  </button>
                )
              })}
            </div>

            {!selectedLetter && (
              <p className="my-[30px] mx-auto p-[25px] border-2 border-dashed border-[#d8c7fa] rounded-[20px] bg-[#faf7ff] text-[#7956df] text-center text-[1.1rem] font-extrabold">
                Choose a letter to start learning! 🌟
              </p>
            )}
          </div>

          {selectedLetter && (
            <>
              {/* RIGHT: tracing (stays in view while the left side scrolls) */}
              <div className="min-w-0 md:col-start-2 md:row-start-1 md:row-span-2 md:self-start md:sticky md:top-4 px-3 py-[22px] sm:p-5 border-2 border-[#e9ddff] rounded-[20px] sm:rounded-[28px] bg-[linear-gradient(145deg,#ffffff,#f8f3ff)] text-center shadow-[0_10px_30px_rgba(100,75,150,0.09)]">

                {canTrace ? (
                  <TracingPanel
                    key={selectedLetter.letter}
                    letter={selectedLetter.letter}
                    passMark={passMark}
                    onResult={saveResult}
                    onNext={nextLetter}
                    onClose={() => setSelectedLetter(null)}
                  />
                ) : (
                  <div className="py-10">
                    <div className="text-[55px]">🔒</div>
                    <p className="my-4 font-black text-[#7653d6]">
                      {needsLogin
                        ? `Sign in to trace ${selectedLetter.letter}`
                        : `Finish tracing ${currentLetter.letter} to unlock ${selectedLetter.letter}`}
                    </p>
                    <button
                      className="px-6 py-3 rounded-[30px] bg-[#7956df] text-white font-bold cursor-pointer"
                      onClick={() => (needsLogin ? setShowPopup(true) : selectLetter(currentLetter))}
                    >
                      {needsLogin ? 'Sign In' : `Go to ${currentLetter.letter}`}
                    </button>
                    <button className="block mx-auto mt-4 text-[#89819e] cursor-pointer" onClick={() => setSelectedLetter(null)}>
                      Close
                    </button>
                  </div>
                )}
              </div>

              {/* LEFT: selected letter card, under the letters */}
              <div className="min-w-0 md:col-start-1 md:row-start-2 relative overflow-hidden px-[15px] py-[30px] border-2 border-[#eee4ff] rounded-[20px] sm:rounded-[28px] bg-[linear-gradient(145deg,#faf7ff,#fff1f7)] text-center shadow-[0_8px_25px_rgba(100,75,150,0.08)] before:content-['✨'] before:absolute before:top-[15px] before:left-5 before:text-[1.4rem] sm:before:text-[2rem] after:content-['🌈'] after:absolute after:right-5 after:bottom-[15px] after:text-[1.4rem] sm:after:text-[2rem]">

                <div className="flex justify-center items-center gap-3 sm:gap-[18px] text-[#7956df] text-[clamp(4rem,8vw,6rem)] font-black leading-[1.1]">
                  {selectedLetter.letter}
                  <span className="text-[#e77ba7]">
                    {selectedLetter.letter.toLowerCase()}
                  </span>
                </div>

                <div className="my-[15px] text-[clamp(4rem,7vw,5rem)] animate-alphabet-bounce motion-reduce:animate-none">
                  {selectedLetter.emoji}
                </div>

                <h2 className="my-3 text-[#7653d6] text-[clamp(1.5rem,3vw,2rem)] font-black">
                  {selectedLetter.letter} for {selectedLetter.word}!
                </h2>

                <p className="mt-[10px] mb-5 text-[#89819e] text-[1.1rem]">
                  {selectedLetter.letter} is for {selectedLetter.word}
                </p>

                <button
                  className="inline-flex items-center justify-center gap-[10px] w-full max-w-[250px] sm:w-auto sm:min-w-[180px] px-[30px] py-[15px] border-none rounded-2xl bg-[linear-gradient(135deg,#7956df,#a47cf0)] text-white text-[1.1rem] font-black cursor-pointer shadow-[0_6px_0_#6241bd] transition duration-200 ease-in-out motion-reduce:transition-none hover:-translate-y-[3px] hover:shadow-[0_9px_0_#6241bd] active:translate-y-[3px] active:shadow-[0_2px_0_#6241bd]"
                  onClick={() =>
                    speak(
                      `${selectedLetter.letter}. ${selectedLetter.word}. ${selectedLetter.letter} for ${selectedLetter.word}.`
                    )
                  }
                >
                  🔊 Listen
                </button>
              </div>
            </>
          )}
        </div>

        {/* Alphabet Quiz */}
        <div className="mt-[30px] sm:mt-[45px] mb-[10px] mx-auto px-3 py-[25px] sm:px-[25px] sm:py-[35px] border-2 border-[#e9ddff] rounded-[20px] sm:rounded-[28px] bg-[linear-gradient(145deg,#f8f4ff,#fff3f8)] text-center">

          <h2 className="m-0 mb-[10px] text-[#7653d6] text-[clamp(1.6rem,4vw,2.2rem)] font-black">🎮 Alphabet Challenge</h2>

          <p className="mt-[10px] mb-[25px] text-[#89819e] text-base">
            Let's see how many letters you know!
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

              <div className="my-[15px] text-[clamp(4rem,9vw,5.5rem)]">
                {quizQuestions[quizIndex].question.emoji}
              </div>

              <h3 className="mt-[15px] mb-[25px] text-[#51436f] text-[clamp(1.2rem,3vw,1.6rem)] font-black leading-[1.5]">
                Which letter does{' '}
                {quizQuestions[quizIndex].question.word}{' '}
                start with?
              </h3>

              <div className="grid grid-cols-4 gap-2 min-[361px]:gap-[10px] sm:gap-[15px] max-w-[450px] mx-auto">
                {quizQuestions[quizIndex].choices.map((choice, index) => {
                  const isChosen = quizAnswer?.letter === choice.letter
                  const isCorrect =
                    choice.letter === quizQuestions[quizIndex].question.letter

                  const stateClasses = isChosen
                    ? isCorrect
                      ? 'bg-[#d9f9df] border-[3px] border-[#45b96b] text-[#238443] shadow-[0_5px_0_#a4e4b3] opacity-100'
                      : 'bg-[#ffe0e5] border-[3px] border-[#ed7185] text-[#cf405b] shadow-[0_5px_0_#f6b6c1] opacity-100'
                    : `${quizOptionPalette[index % 4]} disabled:opacity-80`

                  return (
                    <button
                      key={choice.letter}
                      className={`aspect-square border-2 rounded-[13px] sm:rounded-[18px] text-[1.4rem] min-[361px]:text-[1.6rem] sm:text-[2rem] font-black cursor-pointer transition duration-200 ease-in-out motion-reduce:transition-none enabled:hover:-translate-y-1 disabled:cursor-default ${stateClasses}`}
                      onClick={() => checkAnswer(choice)}
                      disabled={quizAnswer !== null}
                    >
                      {choice.letter}
                    </button>
                  )
                })}
              </div>

              {/* Answer Feedback */}
              {quizAnswer !== null && (
                <div className="mt-[25px] p-5 rounded-[18px] bg-[#faf7ff]">

                  {quizAnswer.letter ===
                  quizQuestions[quizIndex].question.letter ? (
                    <p className="text-[#249b54] text-[1.2rem] font-black">
                      🎉 Correct! Great job!
                    </p>
                  ) : (
                    <p className="text-[#d75b75] text-[1.1rem] font-extrabold">
                      😊 Good try! The correct answer is{' '}
                      {quizQuestions[quizIndex].question.letter}.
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
                  ? 'Amazing! You are an alphabet superstar! 🎉'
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

export default Alphabet
