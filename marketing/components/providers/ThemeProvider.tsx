'use client';

import { createContext, useContext, useEffect, useState, ReactNode } from 'react';

type Theme = 'light' | 'dark';

interface ThemeContextType {
  theme: Theme;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: 'light',
  toggleTheme: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

// Storage key is namespaced: 'theme' is a name the host app may well want later,
// and this preference only governs /marketing.
const STORAGE_KEY = 'marketing-theme';

/**
 * Owns the `.emp-root` wrapper that every rule in app/marketing/marketing.css is
 * scoped to, and carries the theme on that wrapper.
 *
 * Upstream this wrote `data-theme` onto `document.documentElement`. That has to
 * change: <html> belongs to the host app, and an attribute set there survives a
 * soft navigation out of /marketing — so toggling marketing into dark mode would
 * leave `data-theme="dark"` on the PM tool for the rest of the session. Scoping
 * the attribute to the wrapper means it disappears with the section.
 */
export default function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>('light');

  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY) as Theme | null;
    if (saved === 'light' || saved === 'dark') {
      setTheme(saved);
    } else if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
      setTheme('dark');
    }
  }, []);

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    localStorage.setItem(STORAGE_KEY, next);
  };

  // The wrapper renders on the server too (unlike upstream, which withheld it
  // until mount) so that the scoped stylesheet applies to the first paint.
  // `data-theme` starts at 'light' on both server and client, then the effect
  // above corrects it — same attribute, no hydration mismatch.
  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      <div className="emp-root" data-theme={theme}>
        {children}
      </div>
    </ThemeContext.Provider>
  );
}
