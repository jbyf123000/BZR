import { useSyncExternalStore } from "react";

export type ColorTheme = "light" | "dark";

const THEME_KEY = "bzr.theme";
const listeners = new Set<() => void>();

function readStoredTheme(): ColorTheme {
  try {
    return window.localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function applyColorTheme(theme: ColorTheme): void {
  const root = document.documentElement;
  if (theme === "dark") root.dataset.theme = "dark";
  else delete root.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme === "dark" ? "#12181e" : "#1298db");
  }
}

export function getColorTheme(): ColorTheme {
  return readStoredTheme();
}

export function setColorTheme(theme: ColorTheme): void {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* session still uses the in-memory theme */
  }
  applyColorTheme(theme);
  for (const listener of listeners) listener();
}

function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useColorTheme(): [ColorTheme, (theme: ColorTheme) => void] {
  const theme = useSyncExternalStore(
    subscribeTheme,
    readStoredTheme,
    (): ColorTheme => "light",
  );
  return [theme, setColorTheme];
}

if (typeof document !== "undefined") {
  applyColorTheme(readStoredTheme());
}
