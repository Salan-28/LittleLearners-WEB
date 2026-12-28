import { useState } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'

const API_URL = `${import.meta.env.VITE_API_URL || 'http://localhost:3000/api'}/user`

const inputClass =
  'w-full mt-1 px-4 py-3 rounded-[14px] border-2 border-[#e7dafa] bg-white text-[15px] text-[#373052] outline-none focus:border-[#7954db]'

const classOptions = ['Nursery', 'LKG', 'UKG', 'Kindergarten']

const emptyForm = {
  firstName: '',
  lastName: '',
  age: '',
  className: '',
  fatherName: '',
  motherName: '',
  fatherPhone: '',
  motherPhone: '',
  password: '',
  confirmPassword: '',
  username: '',
}

// Defined outside Signup so inputs keep focus while typing
function Field({ label, ...props }) {
  return (
    <label className="block text-[13px] font-bold text-[#373052]">
      {label}
      <input className={inputClass} required {...props} />
    </label>
  )
}

function Signup() {
  const [form, setForm] = useState(emptyForm)
  const [message, setMessage] = useState('')

  const navigate = useNavigate()
  const location = useLocation()

  // Shared props for every input
  const bind = (name) => ({
    name,
    value: form[name],
    onChange: (e) => {
      setForm({ ...form, [name]: e.target.value })
      setMessage('')
    },
  })

  const handleSubmit = async (e) => {
    e.preventDefault()

    if (form.password !== form.confirmPassword) {
      setMessage('Passwords do not match.')
      return
    }

    try {
      const res = await fetch(`${API_URL}/register`, {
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

  const phoneProps = {
    type: 'tel',
    pattern: '[0-9+ \\-]{7,15}',
    title: 'Enter a valid phone number',
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-8 bg-[linear-gradient(120deg,#f1eaff,#fff0e9)]">
      <div className="w-full max-w-[680px] bg-white rounded-[28px] p-6 sm:p-9 shadow-[0_15px_40px_rgba(110,80,180,0.12)]">
        <Link to="/" className="text-[13px] font-semibold text-[#7954db]">← Back to Home</Link>

        <div className="text-center my-5">
          <div className="text-[55px]">🎒</div>
          <h1 className="text-[28px] font-bold text-[#373052]">Create an Account</h1>
          <p className="text-[14px] text-[#777]">To be filled in by a parent or teacher</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <h2 className="mb-3 text-[17px] font-bold text-[#7954db]">Child details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="First Name" {...bind('firstName')} />
              <Field label="Last Name" {...bind('lastName')} />
              <Field label="Age" type="number" min="2" max="8" {...bind('age')} />

              <label className="block text-[13px] font-bold text-[#373052]">
                Class
                <select className={inputClass} required {...bind('className')}>
                  <option value="">Select a class</option>
                  {classOptions.map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div>
            <h2 className="mb-3 text-[17px] font-bold text-[#7954db]">Parent details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Father's Name" {...bind('fatherName')} />
              <Field label="Mother's Name" {...bind('motherName')} />
              <Field label="Father's Phone" {...phoneProps} {...bind('fatherPhone')} />
              <Field label="Mother's Phone" {...phoneProps} {...bind('motherPhone')} />
            </div>
          </div>

          <div>
            <h2 className="mb-3 text-[17px] font-bold text-[#7954db]">Password</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Username" minLength={3} autoComplete="username" {...bind('username')} />
              <Field label="Password" type="password" minLength={8} autoComplete="new-password" {...bind('password')} />
              <Field label="Confirm Password" type="password" minLength={8} autoComplete="new-password" {...bind('confirmPassword')} />
            </div>
          </div>

          <button type="submit" className="w-full py-3 rounded-[30px] bg-[#7954db] text-white font-bold cursor-pointer hover:bg-[#6240c1]">
            Sign Up
          </button>

          {message && <p role="status" className="text-center text-[13px] text-[#d84d76]">{message}</p>}
        </form>

        <p className="mt-5 text-center text-[14px] text-[#666]">
          Already have an account?{' '}
          <Link to="/login" state={location.state} className="font-bold text-[#7954db]">Log In</Link>
        </p>
      </div>
    </div>
  )
}

export default Signup
