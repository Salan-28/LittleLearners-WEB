import { useState } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'

const API_URL = `${import.meta.env.VITE_API_URL || 'http://localhost:3000/api'}/user`

const inputClass =
  'w-full mt-1 px-4 py-3 rounded-[14px] border-2 border-[#e7dafa] bg-white text-[15px] text-[#373052] outline-none focus:border-[#7954db]'

function Login() {
  const [form, setForm] = useState({ username: '', password: '' })
  const [showPassword, setShowPassword] = useState(false)
  const [message, setMessage] = useState('')

  const navigate = useNavigate()
  const location = useLocation()

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value })
    setMessage('')
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    try {
      const res = await fetch(`${API_URL}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await res.json()
      if (!res.ok) return setMessage(data.message)

      localStorage.setItem('token', data.token)
      navigate(location.state?.from || '/')
    } catch {
      setMessage('Cannot reach the server. Is the backend running?')
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-8 bg-[linear-gradient(120deg,#f1eaff,#fff0e9)]">
      <div className="w-full max-w-[420px] bg-white rounded-[28px] p-6 sm:p-9 shadow-[0_15px_40px_rgba(110,80,180,0.12)]">
        <Link to="/" className="text-[13px] font-semibold text-[#7954db]">← Back to Home</Link>

        <div className="text-center my-5">
          <div className="text-[55px]">📚</div>
          <h1 className="text-[28px] font-bold text-[#373052]">Welcome Back!</h1>
          <p className="text-[14px] text-[#777]">Parent / Teacher Login</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block text-[13px] font-bold text-[#373052]">
            Username
            <input className={inputClass} name="username" value={form.username} onChange={handleChange} autoComplete="username" required />
          </label>

          <label className="block text-[13px] font-bold text-[#373052]">
            Password
            <input className={inputClass} type={showPassword ? 'text' : 'password'} name="password" value={form.password} onChange={handleChange} autoComplete="current-password" required />
          </label>

          <label className="flex items-center gap-2 text-[13px] text-[#666]">
            <input type="checkbox" checked={showPassword} onChange={() => setShowPassword(!showPassword)} />
            Show password
          </label>

          <button type="submit" className="w-full py-3 rounded-[30px] bg-[#7954db] text-white font-bold cursor-pointer hover:bg-[#6240c1]">
            Log In
          </button>

          {message && <p role="status" className="text-center text-[13px] text-[#d84d76]">{message}</p>}
        </form>

        <p className="mt-5 text-center text-[14px] text-[#666]">
          Don't have an account?{' '}
          <Link to="/signup" state={location.state} className="font-bold text-[#7954db]">Sign Up</Link>
        </p>
      </div>
    </div>
  )
}

export default Login