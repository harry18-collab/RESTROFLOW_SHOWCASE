import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'

export type Theme = 'dark' | 'light'
const STORAGE_KEY = 'restroflow-theme'

export function getTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme
  try { localStorage.setItem(STORAGE_KEY, theme) } catch { /* storage disabled */ }
  window.dispatchEvent(new CustomEvent('restroflow:theme', { detail: theme }))
}

/** Sun/moon button that switches between the dark and light themes (remembered per device). */
export function ThemeToggle({ className = 'nf-bell-btn' }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>(() => getTheme())
  useEffect(() => {
    const sync = (e: Event) => setTheme((e as CustomEvent<Theme>).detail)
    window.addEventListener('restroflow:theme', sync)
    return () => window.removeEventListener('restroflow:theme', sync)
  }, [])
  const next: Theme = theme === 'light' ? 'dark' : 'light'
  return (
    <button
      type="button"
      className={className}
      onClick={() => applyTheme(next)}
      aria-label={next === 'light' ? 'Switch to light theme' : 'Switch to dark theme'}
      title={next === 'light' ? 'Light theme' : 'Dark theme'}
    >
      {theme === 'light' ? <Moon size={16}/> : <Sun size={16}/>}
    </button>
  )
}
